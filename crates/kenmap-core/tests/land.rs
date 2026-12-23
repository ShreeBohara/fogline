//! `land.json` for small repositories whose lines have known commits, and,
//! when asked for, for the benchmark repositories against `git blame`.

use std::collections::BTreeMap;
use std::path::Path;
use std::thread;

use kenmap_core::files::Files;
use kenmap_core::history::{self, History};
use kenmap_core::land::{self, BEFORE, Land};
use kenmap_core::repo::{self, Repository};
use kenmap_core::{attribution, files, git, surviving};
use kenmap_testkit::{Fixture, Identity, RepoBuilder};

const PERSON: Identity = Identity {
    name: "Fixture",
    email: "fixture@example.invalid",
};
const BOT: Identity = Identity {
    name: "dependabot[bot]",
    email: "49699333+dependabot[bot]@users.noreply.github.com",
};
const AGENT: &str = "Change\n\nCo-authored-by: Codex <codex@openai.com>";
const DAY: i64 = 24 * 60 * 60;
/// Days, as land.json gives them. The commits are made at some time of them.
const OLD: i64 = BEFORE - 10 * DAY;
const NEW: i64 = BEFORE + 10 * DAY;

struct Mapped {
    repo: Repository,
    files: Files,
    history: History,
    land: Land,
}

fn mapped(path: &Path) -> Mapped {
    let repo = repo::discover(path).expect("a repository");
    let files = files::list(&repo).expect("a listing");
    let history = history::read(&repo, 4).expect("a history");
    let index = surviving::commit_index(&history);
    let mut land = land::trace(&repo, &files, &index, 4).expect("a trace");
    land.add_shapes(&repo, &files).expect("shapes");
    Mapped {
        repo,
        files,
        history,
        land,
    }
}

fn map(fixture: &Fixture) -> Mapped {
    let before = fixture.snapshot().expect("a snapshot");
    let mapped = mapped(&fixture.path());
    fixture.assert_unchanged(&before);
    mapped
}

impl Mapped {
    fn index(&self, path: &str) -> usize {
        let found = self.files.entries.iter().position(|f| f.path == path);
        found.expect("the file is in the listing")
    }

    /// The class and the date of every line.
    fn lines(&self, file: usize) -> Vec<(u8, i64)> {
        let commits = &self.land.commits;
        let spans = self.land.files[file].as_ref().map_or(&[][..], |f| &f.spans);
        spans
            .chunks(2)
            .flat_map(|pair| {
                let commit = pair[1] as usize;
                let facts = (commits.class[commit], commits.at[commit]);
                vec![facts; pair[0] as usize]
            })
            .collect()
    }

    fn shape(&self, path: &str) -> Option<&str> {
        self.land.files[self.index(path)]
            .as_ref()
            .and_then(|file| file.shape.as_deref())
    }
}

#[test]
fn every_line_has_the_class_and_the_day_of_its_commit() {
    let b = RepoBuilder::new().unwrap();
    b.write("old name.txt", "1\n2\n3\n4\n5\n6\n7\n").unwrap();
    b.commit(PERSON, OLD, "Start").unwrap();
    b.rename("old name.txt", "name.txt").unwrap();
    b.commit(PERSON, OLD + 1, "Rename").unwrap();
    b.write("name.txt", "1\nagent\n3\n4\n5\n6\n7\n").unwrap();
    b.commit(PERSON, NEW, AGENT).unwrap();
    b.write("name.txt", "1\nagent\n3\n4\nbot\n6\n7\n").unwrap();
    b.commit(BOT, NEW + 1, "Bump").unwrap();
    b.write("empty.txt", "").unwrap();
    b.write_bytes("picture.png", b"\x89PNG\0\0").unwrap();
    b.commit(PERSON, NEW + 2, "Files without lines").unwrap();
    let map = map(&b.finish().unwrap());

    assert_eq!(
        map.lines(map.index("name.txt")),
        [
            (0, OLD),
            (2, NEW),
            (0, OLD),
            (0, OLD),
            (1, NEW),
            (0, OLD),
            (0, OLD),
        ]
    );
    // Oldest first, and only commits that still own a line.
    assert_eq!(map.land.commits.at, [OLD, NEW, NEW]);
    assert_eq!(map.land.commits.class, [0, 1, 2]);
    assert_eq!(map.land.files[map.index("empty.txt")], None);
    assert_eq!(map.land.files[map.index("picture.png")], None);
    let counts = map.land.counts();
    assert_eq!(counts.surviving_agent[map.index("name.txt")], 1);
    assert_eq!(counts.surviving_automation[map.index("name.txt")], 1);
}

#[test]
fn commits_of_one_class_on_one_day_share_an_entry() {
    let b = RepoBuilder::new().unwrap();
    let mut text = String::new();
    for (who, at, message) in [
        (PERSON, NEW, "First second of the day"),
        (PERSON, NEW + DAY - 1, "Last second of the day"),
        (PERSON, NEW + 5, AGENT),
        (PERSON, NEW + DAY, "The next day"),
        // A clock that was wrong: the child is older than its parents.
        (PERSON, OLD + 7, "Older"),
    ] {
        text.push_str("line\n");
        b.write("a", &text).unwrap();
        b.commit(who, at, message).unwrap();
    }
    let map = map(&b.finish().unwrap());
    assert_eq!(map.land.commits.at, [OLD, NEW, NEW, NEW + DAY]);
    assert_eq!(map.land.commits.class, [0, 0, 2, 0]);
    // The first two lines are from two commits and make one span.
    let spans = &map.land.files[0].as_ref().unwrap().spans;
    assert_eq!(*spans, [2, 1, 1, 2, 1, 3, 1, 0]);
}

/// The viewer shows a line with the date 0 as "nobody can tell", so an
/// unreadable date must arrive as exactly 0 and not as some other old date.
#[test]
fn a_commit_date_that_git_cannot_read_is_0() {
    let b = RepoBuilder::new().unwrap();
    b.write("a", "1\n").unwrap();
    let start = b.commit(PERSON, NEW, "Start").unwrap();
    b.write("a", "1\n2\n").unwrap();
    b.commit(PERSON, NEW + 1, "Second").unwrap();
    let fixture = b.finish().unwrap();

    // No git command writes such a commit, so its text is stored by hand,
    // with the files of the second commit. The author's date is readable,
    // which shows that it does not stand in for the committer's.
    let tree = fixture.git(["rev-parse", "HEAD^{tree}"]).unwrap();
    let text = tempfile::NamedTempFile::new().unwrap();
    std::fs::write(
        text.path(),
        format!(
            "tree {tree}\nparent {start}\n\
             author Fixture <fixture@example.invalid> {NEW} +0000\n\
             committer Fixture <fixture@example.invalid> noon +0000\n\nOdd\n"
        ),
    )
    .unwrap();
    let path = text.path().to_str().unwrap();
    let odd = fixture
        .git(["hash-object", "-t", "commit", "-w", "--literally", path])
        .unwrap();
    // A scan refuses a HEAD without a readable date, so a normal commit with
    // the same files goes on top.
    let top = fixture
        .git([
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.invalid",
            "commit-tree",
            &tree,
            "-p",
            &odd,
            "-m",
            "Top",
        ])
        .unwrap();
    fixture.git(["update-ref", "HEAD", &top]).unwrap();

    let map = map(&fixture);
    assert_eq!(map.lines(0), [(0, NEW), (0, 0)]);
    assert_eq!(map.land.commits.at, [0, NEW]);
}

#[test]
fn a_repository_without_commits_before_the_date_has_none_in_its_land() {
    let b = RepoBuilder::new().unwrap();
    b.write("a", "1\n2\n").unwrap();
    b.commit(PERSON, NEW, "Start").unwrap();
    let map = map(&b.finish().unwrap());
    assert_eq!(map.land.before, 1_624_924_800);
    assert!(map.land.commits.at.iter().all(|&at| at >= map.land.before));
    assert_eq!(map.lines(0), [(0, NEW); 2]);
}

#[test]
fn a_shallow_clone_says_that_the_lines_behind_its_edge_are_unknown() {
    let b = RepoBuilder::new().unwrap();
    b.write("a", "1\n2\n").unwrap();
    b.commit(PERSON, OLD, "Start").unwrap();
    b.write("a", "1\n2\n3\n").unwrap();
    // The commit at the edge has a mark, but not all of these lines are its
    // own, so it must not pass that mark on.
    b.commit(PERSON, NEW, AGENT).unwrap();
    b.write("a", "1\n2\n3\n4\n").unwrap();
    b.commit(PERSON, NEW + 1, AGENT).unwrap();
    let full = b.finish().unwrap();
    let clone = full.git_clone(&["--depth", "2", "--no-local"]).unwrap();
    let map = map(&clone);
    assert!(map.repo.shallow);
    assert_eq!(map.lines(0), [(3, NEW), (3, NEW), (3, NEW), (2, NEW)]);
}

#[test]
fn shapes_cover_line_ends_tabs_long_lines_and_text_that_is_not_utf8() {
    let b = RepoBuilder::new().unwrap();
    b.write("crlf", "a\r\n\r\n  b\r\n").unwrap();
    b.write("tabs", "\tif\n\t\tx").unwrap();
    // The short lines keep the file from looking minified, which would make
    // it a generated file.
    let long = "x".repeat(300_000);
    b.write("long", &format!("  {long}\n{}", "x\n".repeat(10_000)))
        .unwrap();
    b.write_bytes("latin1", b" caf\xe9\n").unwrap();
    b.write("package-lock.json", "{}\n").unwrap();
    b.write("vendor/lib.js", "x\n").unwrap();
    b.write("most", &"x\n".repeat(20_000)).unwrap();
    b.write("too-many", &"x\n".repeat(20_001)).unwrap();
    b.commit(PERSON, NEW, "Start").unwrap();
    let map = map(&b.finish().unwrap());
    // 0,1  0,0  2,3
    assert_eq!(map.shape("crlf"), Some("AAEAAAID"));
    // 4,6  8,9
    assert_eq!(map.shape("tabs"), Some("BAYICQ=="));
    // 2,255  0,1  0,1
    assert!(map.shape("long").unwrap().starts_with("Av8AAQAB"));
    // 1,5
    assert_eq!(map.shape("latin1"), Some("AQU="));
    // Two bytes for each of the 20,000 lines, in base64.
    assert_eq!(map.shape("most").unwrap().len(), 53_336);
    for path in ["package-lock.json", "vendor/lib.js", "too-many"] {
        assert_eq!(map.shape(path), None, "{path}");
        assert!(!map.lines(map.index(path)).is_empty(), "{path}");
    }
}

#[test]
fn a_result_for_other_files_does_not_fit() {
    let b = RepoBuilder::new().unwrap();
    b.write("a", "1\n2\n").unwrap();
    b.commit(PERSON, NEW, "Start").unwrap();
    let Mapped { files, land, .. } = map(&b.finish().unwrap());
    assert!(land.fits(&files));
    let changed = |change: fn(&mut Land)| {
        let mut land = land.clone();
        change(&mut land);
        land.fits(&files)
    };
    assert!(!changed(|land| land.schema.push('1')));
    assert!(!changed(|land| land.before += 1));
    assert!(!changed(|land| land.commits.class[0] = 4));
    assert!(!changed(|land| land.commits.at.push(0)));
    // An exact time, as an early version kept it on disk.
    assert!(!changed(|land| land.commits.at[0] += 1));
    assert!(!changed(|land| land.files[0] = None));
    assert!(!changed(|land| land.files.push(None)));
    for wrong in [&[1, 0][..], &[3, 0], &[2, 1], &[2, 0, 1], &[2], &[]] {
        let mut land = land.clone();
        land.files[0].as_mut().unwrap().spans = wrong.to_vec();
        assert!(!land.fits(&files), "{wrong:?}");
    }
}

/// `git blame` for one file: the commit and the committer's date of every
/// line.
fn blame(repo: &Repository, path: &str, lines: usize) -> Vec<(String, i64)> {
    // The same settings as the engine: `git::command` leaves out the
    // configuration of the user, and the attributes come from the commit.
    let args = [
        "-c",
        "blame.ignoreRevsFile=",
        "blame",
        "--incremental",
        "--no-textconv",
        repo.head.as_str(),
        "--",
        path,
    ];
    let env = [("GIT_ATTR_SOURCE", repo.head.as_str())];
    let output = git::output_in_with(&repo.root, &env, &args).expect("git runs");
    let output = git::succeeded(&args, output).expect("blame works").stdout;
    let mut dates = BTreeMap::new();
    let mut owners = vec![None; lines];
    let mut commit = String::new();
    // A block for each run of lines: "<id> <old line> <new line> <lines>",
    // then details, which git prints for the first run of a commit only.
    for line in output.split(|&byte| byte == b'\n') {
        let line = String::from_utf8_lossy(line);
        let words: Vec<&str> = line.split(' ').collect();
        if let ["committer-time", at] = words[..] {
            dates.insert(commit.clone(), at.parse::<i64>().expect("a date"));
        } else if let [id, _, first, count] = words[..]
            && id.len() == repo.head.len()
            && id.bytes().all(|byte| byte.is_ascii_hexdigit())
            && let (Ok(first), Ok(count)) = (first.parse::<usize>(), count.parse::<usize>())
        {
            commit = id.to_owned();
            owners[first - 1..first - 1 + count].fill(Some(commit.clone()));
        }
    }
    let owners = owners
        .into_iter()
        .map(|id| id.expect("every line has a commit"));
    owners
        .map(|id| {
            let at = dates[&id];
            (id, at)
        })
        .collect()
}

/// Compares the class and the day of lines with `git blame`, and the counts
/// per class with what `surviving.json` holds. Names are never printed.
///
/// ```sh
/// KENMAP_LAND_CORPUS=/path/to/bench/repos cargo test --release \
///     -p kenmap-core --test land -- --ignored --nocapture
/// ```
#[test]
#[ignore = "set KENMAP_LAND_CORPUS to the folder with the benchmark repositories"]
fn the_benchmark_repositories_agree_with_git_blame() {
    let corpus = std::env::var_os("KENMAP_LAND_CORPUS").expect("KENMAP_LAND_CORPUS is a folder");
    let mut wrong = 0;
    for name in ["codebaseqa", "codegraph", "graphify", "django"] {
        let map = mapped(&Path::new(&corpus).join(name));
        assert!(map.land.fits(&map.files), "{name}: lines do not add up");
        // What surviving.json holds comes from these counts, except in a
        // repository where all commits have one class: there it takes a
        // shortcut, which must give the same answer.
        let counts = map.land.counts();
        let index = surviving::commit_index(&map.history);
        if let Some(shortcut) = surviving::without_tracing(&map.files, &index) {
            assert_eq!(counts.surviving_agent, shortcut.surviving_agent, "{name}");
            assert_eq!(
                counts.surviving_automation, shortcut.surviving_automation,
                "{name}"
            );
        }

        // Files spread evenly over the listing. git blame needs a second or
        // more for some of them, so eight run at a time.
        let entries = &map.files.entries;
        let text: Vec<usize> = (0..entries.len())
            .filter(|&i| entries[i].lines > 0 && !entries[i].path.contains('\u{fffd}'))
            .collect();
        let sample: Vec<usize> = text
            .iter()
            .copied()
            .step_by(text.len().div_ceil(100))
            .collect();
        let classes: BTreeMap<&str, u8> = map
            .history
            .commits
            .iter()
            .map(|commit| {
                let class = match attribution::of(commit).class {
                    attribution::Class::Unsigned => 0,
                    attribution::Class::Automation => 1,
                    attribution::Class::AgentAttributed => 2,
                };
                (commit.id.as_str(), class)
            })
            .collect();
        let differ: usize = thread::scope(|scope| {
            let workers: Vec<_> = (0..8)
                .map(|worker| {
                    let (map, sample, classes, counts) = (&map, &sample, &classes, &counts);
                    scope.spawn(move || {
                        let mine = sample.iter().skip(worker).step_by(8);
                        mine.map(|&file| {
                            let ours = map.lines(file);
                            let path = &map.files.entries[file].path;
                            let theirs: Vec<(u8, i64)> = blame(&map.repo, path, ours.len())
                                .into_iter()
                                .map(|(id, at)| (classes[id.as_str()], at.div_euclid(DAY) * DAY))
                                .collect();
                            let count =
                                |class| theirs.iter().filter(|line| line.0 == class).count() as u64;
                            assert_eq!(counts.surviving_agent[file], count(2), "{path}");
                            assert_eq!(counts.surviving_automation[file], count(1), "{path}");
                            ours.iter().zip(&theirs).filter(|(a, b)| a != b).count()
                        })
                        .sum::<usize>()
                    })
                })
                .collect();
            workers.into_iter().map(|w| w.join().unwrap()).sum()
        });
        let lines: i64 = sample.iter().map(|&file| entries[file].lines).sum();
        println!(
            "{name}: {} files with {} lines add up; {lines} lines of {} files against git \
             blame, {differ} differ",
            text.len(),
            map.files.lines(),
            sample.len(),
        );
        wrong += differ;
    }
    assert_eq!(wrong, 0);
}
