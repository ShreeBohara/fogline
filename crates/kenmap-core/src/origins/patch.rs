//! Read one parent-to-child diff. Git emits a NUL-delimited raw file table,
//! then an ordinary patch in the same order. Only the range headers are
//! retained. Source lines can contain arbitrary bytes.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::ops::Range;
use std::panic;
use std::process::{Child, Stdio};
use std::sync::Mutex;
use std::thread;

use super::Error;
use crate::git;
use crate::history::{self, MOST_JOBS};
use crate::repo::Repository;

const ARGS: &[&str] = &[
    // Git 2.25 predates diff.relative and rejects --no-relative.
    "-c",
    "diff.relative=false",
    "diff-tree",
    "--stdin",
    "--always",
    "--no-show-signature",
    "--format=tformat:%H %P",
    "-r",
    "--raw",
    "--no-abbrev",
    "--output-indicator-new=+",
    "--output-indicator-old=-",
    "--output-indicator-context= ",
    "--patch",
    "-z",
    "--diff-filter=AMRT",
    "-M50%",
    "-l0",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "--text",
    "--submodule=short",
    "--ignore-submodules=none",
    "--diff-algorithm=myers",
    "--indent-heuristic",
    "--inter-hunk-context=0",
    "-U0",
];

pub(super) type Edge = HashMap<Vec<u8>, Delta>;

pub(super) struct Delta {
    pub from: Option<Vec<u8>>,
    pub created: bool,
    pub identical: bool,
    pub hunks: Vec<Hunk>,
}

pub(super) struct Hunk {
    pub old: Range<usize>,
    pub new: Range<usize>,
}

/// How many runs there are for each worker. Measured on Django with 11
/// workers: 8.3 s with 4 runs each and 13.5 s with one, on a busy Mac.
const RUNS_PER_JOB: usize = 4;

/// What each `(child, parent)` pair changed, in the order of the pairs.
///
/// The pairs are cut into runs of neighbours, which git reads fastest. There
/// are more runs than workers, and a worker that is done takes the next one:
/// a few commits that rewrite huge files would otherwise all land on one
/// worker while the others wait for it.
pub(super) fn read_edges(
    repo: &Repository,
    pairs: &[(&str, &str)],
    jobs: usize,
) -> Result<Vec<Edge>, Error> {
    let jobs = jobs.clamp(1, MOST_JOBS);
    let runs = history::cut(pairs, if jobs == 1 { 1 } else { jobs * RUNS_PER_JOB });
    let queue = Mutex::new(runs.iter().enumerate());
    let mut answers: Vec<(usize, Result<Vec<Edge>, Error>)> = thread::scope(|scope| {
        let workers: Vec<_> = (0..jobs.min(runs.len()))
            .map(|_| {
                scope.spawn(|| {
                    let mut done = Vec::new();
                    loop {
                        // Starting git inside the lock keeps the starts one
                        // after another: a start needs extra open files for
                        // a moment, and macOS allows only 256.
                        let (index, run, git) = {
                            let mut queue = queue.lock().expect("no worker panics with the lock");
                            let Some((index, run)) = queue.next() else {
                                return done;
                            };
                            (index, run, start(repo))
                        };
                        done.push((index, git.and_then(|git| read_run(git, run))));
                    }
                })
            })
            .collect();
        workers
            .into_iter()
            .flat_map(|worker| {
                worker
                    .join()
                    .unwrap_or_else(|payload| panic::resume_unwind(payload))
            })
            .collect()
    });
    // Whichever worker read a run, the answer has the order of the pairs.
    answers.sort_unstable_by_key(|(index, _)| *index);
    let mut edges = Vec::with_capacity(pairs.len());
    for (_, answer) in answers {
        edges.extend(answer?);
    }
    Ok(edges)
}

fn start(repo: &Repository) -> Result<Child, Error> {
    Ok(git::command()
        .current_dir(&repo.root)
        // GIT_DIFF_OPTS can override even an explicit -U0, turning
        // unchanged context lines into apparent replacements.
        .env_remove("GIT_DIFF_OPTS")
        .env("GIT_ATTR_SOURCE", &repo.head)
        .args(ARGS)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|err| git::could_not_start(err, &repo.root))?)
}

/// Feeds one git process its run of pairs and reads all of its answers.
fn read_run(mut git: Child, pairs: &[(&str, &str)]) -> Result<Vec<Edge>, Error> {
    let mut stdin = git.stdin.take().expect("piped git stdin");
    let mut reader = BufReader::new(git.stdout.take().expect("piped git stdout"));
    let input: String = pairs
        .iter()
        .map(|(child, parent)| format!("{child} {parent}\nEND\n"))
        .collect();
    thread::scope(|scope| {
        // Git can fill stdout before it reads all of stdin, so a second
        // thread does the writing. It drops stdin at the end, which tells
        // git that the list is complete.
        let feeder = scope.spawn(move || stdin.write_all(input.as_bytes()));
        let result = (|| {
            let edges = pairs
                .iter()
                .map(|(child, parent)| read_edge(&mut reader, child, parent))
                .collect::<Result<Vec<_>, _>>()?;
            if !reader.fill_buf()?.is_empty() {
                return Err(Error::Invalid("extra parent diff"));
            }
            Ok(edges)
        })();
        if result.is_err() {
            let _ = git.kill();
        }
        drop(reader);
        let status = git.wait()?;
        let written = feeder.join().expect("git input writer panicked");
        let edges = result?;
        if !status.success() {
            return Err(Error::Git(git::Error::Failed {
                stderr: format!("diff-tree exited with {status}"),
            }));
        }
        written?;
        Ok(edges)
    })
}

fn field(reader: &mut impl BufRead) -> Result<Vec<u8>, Error> {
    let mut bytes = Vec::new();
    reader.read_until(0, &mut bytes)?;
    if bytes.pop() != Some(0) || bytes.is_empty() {
        return Err(Error::Invalid("truncated raw diff"));
    }
    Ok(bytes)
}

fn read_edge(reader: &mut impl BufRead, child: &str, parent: &str) -> Result<Edge, Error> {
    // diff-tree --stdin can silently skip an unknown object. Insist on
    // the requested pair even for an empty diff, when there are no paths.
    let header = field(reader)?;
    let mut ids = header.split(|&b| b == b' ');
    if ids.next() != Some(child.as_bytes())
        || ids.next() != Some(parent.as_bytes())
        || ids.next().is_some()
    {
        return Err(Error::Invalid(
            "parent diff did not match requested commits",
        ));
    }
    if reader.fill_buf()?.first() == Some(&b'\n') {
        reader.consume(1);
    }
    let mut records = Vec::new();
    let mut sections = Vec::new();
    while reader.fill_buf()?.first() == Some(&b':') {
        let header = field(reader)?;
        let fields = header.split(|&b| b == b' ').collect::<Vec<_>>();
        let [_, _, old, new, status] = fields.as_slice() else {
            return Err(Error::Invalid("raw diff header"));
        };
        let status = status.first().ok_or(Error::Invalid("empty file status"))?;
        let first = field(reader)?;
        let (path, from) = if *status == b'R' {
            (field(reader)?, Some(first))
        } else {
            (first, None)
        };
        sections.push(records.len());
        if *status == b'T' {
            // A type change appears once in the raw table, then as a
            // deletion and an addition in the patch. It breaks lineage.
            sections.push(records.len());
        }
        records.push((
            path,
            Delta {
                from,
                created: matches!(status, b'A' | b'T'),
                identical: old == new && *status != b'T',
                hunks: Vec::new(),
            },
        ));
    }
    if !records.is_empty() {
        if reader.fill_buf()?.first() != Some(&0) {
            return Err(Error::Invalid("missing raw/patch separator"));
        }
        reader.consume(1);
    }

    let mut sections = sections.into_iter();
    let mut current = None;
    let mut line = Vec::new();
    loop {
        match reader.fill_buf()?.first() {
            None => return Err(Error::Invalid("missing end of parent diff")),
            Some(b'E' | b'd' | b'@') => {
                line.clear();
                reader.read_until(b'\n', &mut line)?;
                if line == b"END\n" {
                    break;
                }
                if line.starts_with(b"diff --git ") {
                    current = Some(
                        sections
                            .next()
                            .ok_or(Error::Invalid("extra patch section"))?,
                    );
                } else if line.starts_with(b"@@ ") {
                    let record = current.ok_or(Error::Invalid("hunk without file"))?;
                    let delta = &mut records[record].1;
                    if !delta.created {
                        let hunk = read_hunk(&line).ok_or(Error::Invalid("hunk coordinates"))?;
                        delta.hunks.push(hunk);
                    }
                }
            }
            _ => {
                // In particular, skip the +/- source records without ever
                // allocating memory for a long generated or binary line.
                reader.skip_until(b'\n')?;
            }
        }
    }
    if sections.next().is_some() {
        return Err(Error::Invalid("missing patch section"));
    }
    Ok(records.into_iter().collect())
}

fn read_hunk(line: &[u8]) -> Option<Hunk> {
    let mut fields = line.strip_prefix(b"@@ ")?.split(|&b| b == b' ');
    let old = range(fields.next()?.strip_prefix(b"-")?)?;
    let new = range(fields.next()?.strip_prefix(b"+")?)?;
    fields
        .next()?
        .starts_with(b"@@")
        .then_some(Hunk { old, new })
}

/// For a zero-length side Git prints the preceding line's number.
/// Otherwise it prints the first line, counting from one.
fn range(field: &[u8]) -> Option<Range<usize>> {
    let field = std::str::from_utf8(field).ok()?;
    let (start, len) = field.split_once(',').unwrap_or((field, "1"));
    let start: usize = start.parse().ok()?;
    let len: usize = len.parse().ok()?;
    let start = start.checked_sub(usize::from(len > 0))?;
    Some(start..start.checked_add(len)?)
}
