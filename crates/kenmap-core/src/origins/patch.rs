//! Read one parent-to-child diff. Git emits a NUL-delimited raw file table,
//! then an ordinary patch in the same order. Only the range headers are
//! retained. Source lines can contain arbitrary bytes.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, BufWriter, Write};
use std::ops::Range;
use std::process::{Child, Stdio};
use std::sync::Mutex;
use std::thread;

use super::Error;
use super::handover::{Handover, Room, Stopped};
use crate::git;
use crate::history::MOST_JOBS;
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

/// How many runs there are for each worker, unless that makes them too long.
/// With only one each, all would wait for the worker with the largest commits.
const RUNS_PER_JOB: usize = 8;
/// A run is never longer than this many pairs. With long runs the workers
/// start far apart and fill all the room with edges that are not needed for
/// a long time. Much shorter ones would start git very often.
const LONGEST_RUN: usize = 100;

/// The most that may wait for the walk, in bytes. Files count as in
/// [`cost_of_file`] and hunks with their size. The real use of memory is two
/// to three times as much, because lists and maps keep spare space.
const MOST_HELD: usize = 32 * 1024 * 1024;

/// One git process is started after another, in the whole program. A start
/// needs extra open files for a moment, and macOS allows only 256. It also
/// keeps a process from inheriting the input pipe of another one, which
/// would then never see the end of its input.
static STARTING: Mutex<()> = Mutex::new(());

type Exchange = Handover<Edge, Error>;

/// Gives the walk what each `(child, parent)` pair changed, in order.
pub(super) struct Edges<'a>(&'a Exchange);

impl Edges<'_> {
    pub(super) fn next(&mut self) -> Result<Edge, Error> {
        self.0.take().unwrap_or(Err(STOPPED))
    }
}

/// Only seen when something else has failed already, so no user reads it.
const STOPPED: Error = Error::Invalid("line tracing stopped early");

/// Reads what each `(child, parent)` pair changed with up to `jobs` git
/// processes, while `walk` takes the answers in the order of the pairs.
///
/// The pairs are cut into runs of neighbours, which git reads fastest. A
/// worker that is done takes the next run. A worker that gets too far ahead
/// of the walk stops reading, and then git waits too, because its pipe is
/// full. `handover.rs` explains why this cannot lock up.
pub(super) fn read_edges(
    repo: &Repository,
    pairs: &[(&str, &str)],
    jobs: usize,
    walk: impl FnOnce(&mut Edges) -> Result<(), Error>,
) -> Result<(), Error> {
    read_edges_within(MOST_HELD, repo, pairs, jobs, walk).map(|_| ())
}

/// The same with another limit. Returns the most that waited at any time.
fn read_edges_within(
    limit: usize,
    repo: &Repository,
    pairs: &[(&str, &str)],
    jobs: usize,
    walk: impl FnOnce(&mut Edges) -> Result<(), Error>,
) -> Result<usize, Error> {
    let jobs = jobs.clamp(1, MOST_JOBS);
    let length = if jobs == 1 {
        // One process reads everything in order.
        pairs.len()
    } else {
        pairs.len().div_ceil(jobs * RUNS_PER_JOB).min(LONGEST_RUN)
    };
    let length = length.max(1);
    let runs = Mutex::new(pairs.chunks(length).enumerate());
    let exchange = Exchange::new(limit);
    thread::scope(|scope| {
        for _ in 0..jobs.min(pairs.len().div_ceil(length)) {
            scope.spawn(|| {
                let _stop = exchange.stop_after_panic();
                loop {
                    let run = runs.lock().expect("no worker panics with it").next();
                    let Some((run, pairs)) = run else {
                        break;
                    };
                    if !read_run(repo, pairs, run * length, &exchange) {
                        break;
                    }
                }
            });
        }
        let _stop = exchange.stop_at_end();
        walk(&mut Edges(&exchange))
    })?;
    Ok(exchange.most_held())
}

fn start(repo: &Repository) -> Result<Child, Error> {
    let _one_at_a_time = STARTING.lock().expect("no thread panics with the lock");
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

/// Reads one run with a git process of its own and hands over its edges,
/// which have the numbers from `first` on. The first error takes the place
/// of its edge, so the walk meets the same error however many workers there
/// are. False when the worker has to end, after an error or a stop.
fn read_run(repo: &Repository, pairs: &[(&str, &str)], first: usize, exchange: &Exchange) -> bool {
    let mut git = match start(repo) {
        Ok(git) => git,
        Err(err) => {
            exchange.room_for(first).hand_over(Err(err));
            return false;
        }
    };
    let stdin = git.stdin.take().expect("piped git stdin");
    let mut reader = BufReader::new(git.stdout.take().expect("piped git stdout"));
    let done = thread::scope(|scope| {
        // Git can fill stdout before it reads all of stdin, so a second
        // thread does the writing. It drops stdin at the end, which tells
        // git that the list is complete.
        let feeder = scope.spawn(move || {
            let mut stdin = BufWriter::new(stdin);
            for (child, parent) in pairs {
                write!(stdin, "{child} {parent}\nEND\n")?;
            }
            stdin.flush()
        });
        for (index, (child, parent)) in pairs.iter().enumerate() {
            let mut room = exchange.room_for(first + index);
            let mut edge = read_edge(&mut reader, child, parent, &mut room);
            if index + 1 == pairs.len() && edge.is_ok() {
                // Before the last edge goes out, git has to end well too.
                if let Err(err) = finish(&mut git, &mut reader) {
                    edge = Err(err);
                }
            }
            let failed = edge.is_err();
            room.hand_over(edge);
            if failed {
                // Closing the pipes ends the feeder as well.
                let _ = git.kill();
                return false;
            }
        }
        // Git has answered every pair and ended well, so it has read all of
        // its input and this result has nothing to add.
        let _ = feeder.join().expect("git input writer panicked");
        true
    });
    if !done {
        let _ = git.wait();
    }
    done
}

/// Checks that git has nothing more to say and no error to report.
fn finish(git: &mut Child, reader: &mut impl BufRead) -> Result<(), Error> {
    if !reader.fill_buf()?.is_empty() {
        return Err(Error::Invalid("extra parent diff"));
    }
    let status = git.wait()?;
    if !status.success() {
        return Err(Error::Git(git::Error::Failed {
            stderr: format!("diff-tree exited with {status}"),
        }));
    }
    Ok(())
}

/// What a changed file takes in memory, apart from its hunks.
fn cost_of_file(path: &[u8], from: Option<&[u8]>) -> usize {
    size_of::<(Vec<u8>, Delta)>() + path.len() + from.map_or(0, <[u8]>::len)
}

fn field(reader: &mut impl BufRead) -> Result<Vec<u8>, Error> {
    let mut bytes = Vec::new();
    reader.read_until(0, &mut bytes)?;
    if bytes.pop() != Some(0) || bytes.is_empty() {
        return Err(Error::Invalid("truncated raw diff"));
    }
    Ok(bytes)
}

/// Reads one edge, and asks for room before it stores anything of it.
fn read_edge(
    reader: &mut impl BufRead,
    child: &str,
    parent: &str,
    room: &mut Room<Edge, Error>,
) -> Result<Edge, Error> {
    let mut add = |size| room.add(size).map_err(|Stopped| STOPPED);
    add(size_of::<Edge>())?;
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
        add(cost_of_file(&path, from.as_deref()))?;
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
                        add(size_of::<Hunk>())?;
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::repo;
    use kenmap_testkit::{Fixture, Identity, RepoBuilder};
    use std::fmt::Write as _;
    use std::sync::mpsc;
    use std::time::Duration;

    const WHO: Identity = Identity {
        name: "Fixture",
        email: "fixture@example.invalid",
    };
    /// Room for about a thousand hunks. Each of the large commits below
    /// needs more than that alone.
    const LITTLE: usize = 32 * 1024;

    /// Commits that change every second line of a file, and commits that add
    /// many files. Both make large edges out of a small repository.
    fn large_edges() -> Fixture {
        let b = RepoBuilder::new().unwrap();
        let text = |mark: &str| {
            (0..4_000).fold(String::new(), |mut text, line| {
                let mark = if line % 2 == 0 { mark } else { "" };
                writeln!(text, "{mark}{line}").unwrap();
                text
            })
        };
        for number in 0..24 {
            b.write("flips", &text(if number % 2 == 0 { "a" } else { "b" }))
                .unwrap();
            if number % 8 == 1 {
                for file in 0..300 {
                    b.write(&format!("many/{number}/{file}"), "x\n").unwrap();
                }
            }
            b.commit(WHO, 1_700_000_000 + number, "Change").unwrap();
        }
        b.finish().unwrap()
    }

    /// The commits with their parents, from the newest to the oldest.
    fn pairs_of(fixture: &Fixture) -> Vec<(String, String)> {
        let log = fixture.git(["rev-list", "--parents", "HEAD"]).unwrap();
        log.lines()
            .filter_map(|line| line.split_once(' '))
            .map(|(child, parent)| (child.to_owned(), parent.to_owned()))
            .collect()
    }

    /// What an edge holds, in a form that can be compared.
    fn plain(edge: &Edge) -> Vec<String> {
        let mut rows: Vec<String> = edge
            .iter()
            .map(|(path, delta)| {
                let hunks: Vec<_> = delta.hunks.iter().map(|h| (&h.old, &h.new)).collect();
                format!("{path:?} {} {hunks:?}", delta.created)
            })
            .collect();
        rows.sort();
        rows
    }

    /// Runs `work` and fails the test when it does not end.
    fn ends<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> T {
        let (send, receive) = mpsc::channel();
        thread::spawn(move || send.send(work()));
        receive
            .recv_timeout(Duration::from_secs(120))
            .expect("the work ends without hanging")
    }

    #[test]
    fn what_waits_for_the_walk_stays_under_the_limit() {
        let fixture = large_edges();
        let repo = repo::discover(&fixture.path()).unwrap();
        let ids = pairs_of(&fixture);
        let (answers, most) = ends(move || {
            let pairs: Vec<_> = ids.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
            let read = |limit, jobs, ahead| {
                let mut edges = Vec::new();
                let most = read_edges_within(limit, &repo, &pairs, jobs, |answers| {
                    // Lets the workers get that far ahead of the walk.
                    while answers.0.most_held() <= ahead {
                        thread::sleep(Duration::from_millis(1));
                    }
                    for _ in &pairs {
                        edges.push(plain(&answers.next()?));
                    }
                    Ok(())
                })
                .unwrap();
                (edges, most)
            };
            let little: Vec<_> = [1, 2, 8].map(|jobs| read(LITTLE, jobs, LITTLE / 2)).into();
            // Without the limit much more waits.
            let (expected, _) = read(usize::MAX, 8, 10 * LITTLE);
            for (edges, _) in &little {
                assert!(*edges == expected, "the limit changed an answer");
            }
            (expected, little.into_iter().map(|(_, most)| most).max())
        });
        assert_eq!(answers.len(), 23);
        assert!(most.unwrap() <= LITTLE, "{most:?}");
    }

    #[test]
    fn an_error_in_one_run_ends_everything() {
        let fixture = large_edges();
        let repo = repo::discover(&fixture.path()).unwrap();
        let mut ids = pairs_of(&fixture);
        // No object has this id, so git gives no answer for this pair.
        ids[9].1 = "1".repeat(ids[9].1.len());
        ends(move || {
            let pairs: Vec<_> = ids.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
            for jobs in [1, 2, 8] {
                for limit in [LITTLE, usize::MAX] {
                    let mut good = 0;
                    let result = read_edges_within(limit, &repo, &pairs, jobs, |edges| {
                        for _ in &pairs {
                            edges.next()?;
                            good += 1;
                        }
                        Ok(())
                    });
                    // The walk got every edge before the error, and then the
                    // error itself, however many workers there are.
                    assert_eq!(good, 9, "{jobs} jobs");
                    let error = result.unwrap_err().to_string();
                    assert_ne!(error, STOPPED.to_string());
                }
            }
        });
    }

    #[test]
    fn an_error_in_the_walk_ends_everything() {
        let fixture = large_edges();
        let repo = repo::discover(&fixture.path()).unwrap();
        let ids = pairs_of(&fixture);
        ends(move || {
            let pairs: Vec<_> = ids.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
            for jobs in [1, 8] {
                let result = read_edges_within(LITTLE, &repo, &pairs, jobs, |edges| {
                    edges.next()?;
                    Err(Error::Invalid("the walk fails"))
                });
                let error = result.unwrap_err().to_string();
                assert!(error.contains("the walk fails"), "{error}");
            }
        });
    }
}
