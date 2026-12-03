//! Follow surviving HEAD lines through one child-before-parent walk.
//! A pending span remembers where its lines ended up at HEAD as well as
//! where to look for them in the current commit. Unchanged parts pass to a
//! parent. Parts that match no parent belong to the current commit.

mod blame;
mod patch;
pub use blame::blame_file;

use std::collections::HashMap;
use std::io::{self, BufRead, BufReader, BufWriter, Write};
use std::ops::Range;
use std::process::Stdio;
use std::sync::Arc;
use std::thread;

use crate::files::FileEntry;
use crate::git;
use crate::repo::{self, Reach, Repository};
use patch::{Delta, Edge, Hunk};

/// Each entry in `lines` corresponds to the same input file. Each line
/// holds an index into `commits`, whose entries are full commit IDs.
pub struct LineOrigins {
    pub commits: Vec<String>,
    pub lines: Vec<Vec<u32>>,
}

/// Coordinates for a contiguous run from a single origin commit. The
/// historical line at HEAD offset `i` is `start + (i - head.start)`.
pub struct OriginSpan {
    pub head: Range<usize>,
    /// Raw path in the origin commit. It may have changed since then.
    pub path: Arc<[u8]>,
    /// Zero-based historical offset of the first line in this span.
    pub start: usize,
}

pub struct FileOrigins {
    pub origins: LineOrigins,
    /// Sorted, disjoint spans covering the file. For each span the origin
    /// commit index is `origins.lines[0][span.head.start]`.
    pub positions: Vec<OriginSpan>,
}

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("{missing} of the objects line tracing needs are not in the repository")]
    MissingObjects { missing: u64 },
    #[error(transparent)]
    Git(#[from] git::Error),
    #[error("could not read Git line history: {0}")]
    Io(#[from] io::Error),
    #[error("inconsistent Git line history: {0}")]
    Invalid(&'static str),
}

/// A contiguous group of still-unassigned lines. These coordinates start
/// at zero. Multiple HEAD files can meet at the same historical path.
#[derive(Clone, Copy)]
struct Span {
    file: usize,
    head: usize,
    here: usize,
    len: usize,
}

type Pending = HashMap<Vec<u8>, Vec<Span>>;

/// Trace all lines of the supplied HEAD files. Passing a subset uses the
/// same traversal as a full scan. Binary files, links and empty files have
/// no text lines in the inventory.
pub fn replay(repo: &Repository, files: &[FileEntry]) -> Result<LineOrigins, Error> {
    replay_inner(repo, files, None)
}

/// In addition to commit IDs, remember where each line was in that
/// commit's tree. This is needed to look up a record written against the
/// old file. The ordinary map does not allocate these extra spans.
pub fn replay_file_positions(repo: &Repository, file: &FileEntry) -> Result<FileOrigins, Error> {
    let mut positions = Vec::new();
    let origins = replay_inner(repo, std::slice::from_ref(file), Some(&mut positions))?;
    positions.sort_unstable_by_key(|span| span.head.start);
    let mut next = 0;
    for span in &positions {
        if next != span.head.start {
            return Err(Error::Invalid("incomplete or overlapping origin positions"));
        }
        next = span.head.end;
    }
    if next != origins.lines[0].len() {
        return Err(Error::Invalid("missing final origin positions"));
    }
    Ok(FileOrigins { origins, positions })
}

fn replay_inner(
    repo: &Repository,
    files: &[FileEntry],
    positions: Option<&mut Vec<OriginSpan>>,
) -> Result<LineOrigins, Error> {
    if repo.partial_clone {
        let missing = repo.missing_objects(Reach::History)?;
        if missing > 0 {
            return Err(Error::MissingObjects { missing });
        }
    }
    let (commits, parents) = graph(repo)?;
    let mut pending = vec![Pending::new(); commits.len()];
    let mut lines = Vec::with_capacity(files.len());
    for (file, entry) in files.iter().enumerate() {
        let len =
            usize::try_from(entry.lines.max(0)).map_err(|_| Error::Invalid("file too large"))?;
        lines.push(vec![u32::MAX; len]);
        if len > 0 {
            pending[0]
                .entry(entry.git_path().to_vec())
                .or_default()
                .push(Span {
                    file,
                    head: 0,
                    here: 0,
                    len,
                });
        }
    }

    let mut assigned = Assignments {
        lines: &mut lines,
        positions,
    };
    if !pending[0].is_empty() {
        walk_patches(repo, &commits, &parents, &mut pending, &mut assigned)?;
    }
    if lines.iter().any(|file| file.contains(&u32::MAX)) {
        return Err(Error::Invalid("lines left without an origin"));
    }
    Ok(LineOrigins { commits, lines })
}

type Graph = (Vec<String>, Vec<Vec<usize>>);

fn graph(repo: &Repository) -> Result<Graph, Error> {
    let args = ["rev-list", "--topo-order", "--parents", &repo.head];
    let output = git::succeeded(&args, git::output_in(&repo.root, &args)?)?;
    let graph = std::str::from_utf8(&output.stdout).map_err(|_| Error::Invalid("commit graph"))?;
    let mut commits = Vec::new();
    let mut parent_ids = Vec::new();
    for row in graph.lines() {
        let mut fields = row.split_ascii_whitespace();
        let id = fields.next().ok_or(Error::Invalid("empty commit row"))?;
        if !repo::is_object_id(id.as_bytes(), repo.object_format) {
            return Err(Error::Invalid("commit ID"));
        }
        commits.push(id.to_owned());
        parent_ids.push(fields);
    }
    if commits.first() != Some(&repo.head) || commits.len() >= u32::MAX as usize {
        return Err(Error::Invalid("commit graph root or size"));
    }
    let index: HashMap<_, _> = commits
        .iter()
        .enumerate()
        .map(|(i, id)| (id.as_str(), i))
        .collect();
    let mut parents = Vec::with_capacity(commits.len());
    for (i, ids) in parent_ids.into_iter().enumerate() {
        let mut row = Vec::new();
        for id in ids {
            let &parent = index.get(id).ok_or(Error::Invalid("unknown parent"))?;
            if parent <= i {
                return Err(Error::Invalid("graph is not topologically ordered"));
            }
            row.push(parent);
        }
        parents.push(row);
    }
    Ok((commits, parents))
}

fn walk_patches(
    repo: &Repository,
    commits: &[String],
    parents: &[Vec<usize>],
    pending: &mut [Pending],
    assigned: &mut Assignments,
) -> Result<(), Error> {
    let mut git = git::command()
        .current_dir(&repo.root)
        // GIT_DIFF_OPTS can override even an explicit -U0, turning
        // unchanged context lines into apparent replacements.
        .env_remove("GIT_DIFF_OPTS")
        .env("GIT_ATTR_SOURCE", &repo.head)
        .args(patch::ARGS)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| git::could_not_start(e, &repo.root))?;
    let stdin = git.stdin.take().expect("piped git stdin");
    let mut reader = BufReader::new(git.stdout.take().expect("piped git stdout"));
    thread::scope(|scope| {
        // Git can fill stdout before it reads all of stdin.
        let feeder = scope.spawn(move || -> io::Result<()> {
            let mut input = BufWriter::new(stdin);
            for (child, row) in parents.iter().enumerate() {
                for &parent in row {
                    writeln!(input, "{} {}\nEND", commits[child], commits[parent])?;
                }
            }
            input.flush()
        });
        let result = (|| {
            for (child, row) in parents.iter().enumerate() {
                let edges = row
                    .iter()
                    .map(|&parent| patch::read_edge(&mut reader, &commits[child], &commits[parent]))
                    .collect::<Result<Vec<_>, _>>()?;
                distribute(child, row, &edges, pending, assigned)?;
            }
            if !reader.fill_buf()?.is_empty() {
                return Err(Error::Invalid("extra parent diff"));
            }
            Ok(())
        })();
        if result.is_err() {
            let _ = git.kill();
        }
        drop(reader);
        let status = git.wait()?;
        let written = feeder.join().expect("git input writer panicked");
        result?;
        if !status.success() {
            return Err(Error::Git(git::Error::Failed {
                stderr: format!("diff-tree exited with {status}"),
            }));
        }
        written?;
        Ok(())
    })
}

fn distribute(
    child: usize,
    parents: &[usize],
    edges: &[Edge],
    pending: &mut [Pending],
    assigned: &mut Assignments,
) -> Result<(), Error> {
    let mut here = std::mem::take(&mut pending[child]);
    let Some(first) = edges.first() else {
        for (path, spans) in here {
            assigned.record(&spans, child, &path);
        }
        return Ok(());
    };

    // All paths absent from the first parent's diff can move there as
    // one map. Thus a one-file edit costs work on just that file, even
    // with many thousand live paths.
    for path in first.keys() {
        let Some(mut spans) = here.remove(path) else {
            continue;
        };
        // Git blame passes a whole matching blob first, trying unchanged
        // names across all parents before renamed files.
        let exact = edges
            .iter()
            .enumerate()
            .filter_map(|(i, edge)| match edge.get(path) {
                None => Some((false, i)),
                Some(delta) if delta.identical => Some((delta.from.is_some(), i)),
                _ => None,
            })
            .min();
        if let Some((_, i)) = exact {
            let older = edges[i]
                .get(path)
                .and_then(|delta| delta.from.as_ref())
                .unwrap_or(path);
            pending[parents[i]]
                .entry(older.clone())
                .or_default()
                .append(&mut spans);
            continue;
        }

        for (&parent, edge) in parents.iter().zip(edges) {
            let delta = &edge[path];
            if delta.created {
                continue;
            }
            let (inherited, unmatched) = through(&spans, delta)?;
            spans = unmatched;
            if !inherited.is_empty() {
                let older = delta.from.as_ref().unwrap_or(path);
                pending[parent]
                    .entry(older.clone())
                    .or_default()
                    .extend(inherited);
            }
            if spans.is_empty() {
                break;
            }
        }
        assigned.record(&spans, child, path);
    }

    let destination = &mut pending[parents[0]];
    if destination.len() < here.len() {
        std::mem::swap(destination, &mut here);
    }
    for (path, spans) in here {
        destination.entry(path).or_default().extend(spans);
    }
    Ok(())
}

struct Assignments<'a> {
    lines: &'a mut [Vec<u32>],
    positions: Option<&'a mut Vec<OriginSpan>>,
}

impl Assignments<'_> {
    fn record(&mut self, spans: &[Span], commit: usize, path: &[u8]) {
        for span in spans {
            self.lines[span.file][span.head..span.head + span.len].fill(commit as u32);
        }
        if let Some(positions) = &mut self.positions
            && !spans.is_empty()
        {
            let path: Arc<[u8]> = Arc::from(path);
            positions.extend(spans.iter().map(|span| OriginSpan {
                head: span.head..span.head + span.len,
                path: Arc::clone(&path),
                start: span.here,
            }));
        }
    }
}

/// Split each span at hunk boundaries. Equal gaps translate by the
/// difference between the old and new coordinates after the last hunk.
/// Insertions and replacements stay in the child's coordinates so the
/// next parent can try them.
fn through(spans: &[Span], delta: &Delta) -> Result<(Vec<Span>, Vec<Span>), Error> {
    let mut inherited = Vec::new();
    let mut unmatched = Vec::new();
    for &span in spans {
        let mut pos = span.here;
        let end = pos
            .checked_add(span.len)
            .ok_or(Error::Invalid("line range overflow"))?;
        while pos < end {
            let i = delta.hunks.partition_point(|h| h.new.end <= pos);
            let next = delta.hunks.get(i);
            let head = span.head + (pos - span.here);
            let len = if let Some(hunk) = next.filter(|h| h.new.start <= pos) {
                let len = end.min(hunk.new.end) - pos;
                unmatched.push(Span {
                    head,
                    here: pos,
                    len,
                    ..span
                });
                len
            } else {
                let len = next.map_or(end, |h| end.min(h.new.start)) - pos;
                let prev = i.checked_sub(1).map(|j| &delta.hunks[j]);
                let here = match prev {
                    Some(Hunk { old, new }) => old
                        .end
                        .checked_add(pos - new.end)
                        .ok_or(Error::Invalid("line range overflow"))?,
                    None => pos,
                };
                inherited.push(Span {
                    head,
                    here,
                    len,
                    ..span
                });
                len
            };
            pos += len;
        }
    }
    Ok((inherited, unmatched))
}
