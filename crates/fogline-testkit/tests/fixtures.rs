//! Every fixture must be what its recipe says, on every machine.

use std::collections::BTreeSet;

use fogline_testkit::{Fixture, f1, f2, f3, f4, f5};

/// The lines of every file at HEAD, counted by reading each blob: one per
/// line ending, plus one for a last line that has none. `None` for a blob
/// with a zero byte, which is how git recognises a binary file.
fn lines_by_reading(fixture: &Fixture, paths: &[&str]) -> Vec<Option<u64>> {
    paths
        .iter()
        .map(|path| {
            let blob = fixture
                .git_bytes(["cat-file", "blob", &format!("HEAD:{path}")])
                .expect("every listed path names a blob");
            if blob.contains(&0) {
                return None;
            }
            let endings = blob.iter().filter(|&&byte| byte == b'\n').count();
            let unfinished = usize::from(blob.last().is_some_and(|&last| last != b'\n'));
            Some(u64::try_from(endings + unfinished).expect("a fixture file is small"))
        })
        .collect()
}

#[test]
fn f1_has_its_recorded_head() {
    let fixture = f1::build().unwrap();
    assert_eq!(
        fixture.head(),
        Some(f1::HEAD),
        "F1 must have the same commit id on every machine and every git version"
    );
}

#[test]
fn f1_has_the_shape_its_recipe_describes() {
    let fixture = f1::build().unwrap();

    let commits = fixture.git(["rev-list", "--count", "HEAD"]).unwrap();
    assert_eq!(commits, f1::COMMITS.to_string());

    let files = fixture
        .git(["ls-tree", "-r", "--name-only", "HEAD"])
        .unwrap();
    assert_eq!(files.lines().collect::<Vec<_>>(), f1::FILES);

    let emails = fixture.git(["log", "--format=%ae"]).unwrap();
    let authors: BTreeSet<&str> = emails.lines().collect();
    assert_eq!(authors.len(), 2);

    let branch = fixture.git(["symbolic-ref", "--short", "HEAD"]).unwrap();
    assert_eq!(branch, "main");

    let status = fixture.git(["status", "--porcelain"]).unwrap();
    assert_eq!(status, "", "the work tree should match HEAD");

    let lines: u64 = lines_by_reading(&fixture, &f1::FILES)
        .into_iter()
        .flatten()
        .sum();
    assert_eq!(lines, f1::LINES);
}

#[test]
fn building_f1_twice_gives_the_same_repository() {
    let first = f1::build().unwrap();
    let second = f1::build().unwrap();
    assert_eq!(first.head(), second.head());
    assert_ne!(first.path(), second.path());
}

#[test]
fn f4_has_a_branch_but_no_commits() {
    let fixture = f4::build().unwrap();
    assert_eq!(fixture.head(), None);
    assert_eq!(fixture.git(["rev-list", "--all"]).unwrap(), "");
    let branch = fixture.git(["symbolic-ref", "HEAD"]).unwrap();
    assert_eq!(branch, "refs/heads/main");
}

#[test]
fn f5_is_a_shallow_clone_of_f1() {
    let fixture = f5::build().unwrap();
    assert_eq!(fixture.head(), Some(f5::HEAD));

    let shallow = fixture
        .git(["rev-parse", "--is-shallow-repository"])
        .unwrap();
    assert_eq!(shallow, "true");

    let commits = fixture.git(["rev-list", "--count", "HEAD"]).unwrap();
    assert_eq!(commits, f5::COMMITS.to_string());

    let files = fixture
        .git(["ls-tree", "-r", "--name-only", "HEAD"])
        .unwrap();
    assert_eq!(files.lines().collect::<Vec<_>>(), f1::FILES);
}

#[test]
fn a_bare_clone_keeps_the_head_and_has_no_work_tree() {
    let original = f1::build().unwrap();
    let bare = original.git_clone(&["--bare"]).unwrap();
    assert_eq!(bare.head(), Some(f1::HEAD));
    let is_bare = bare.git(["rev-parse", "--is-bare-repository"]).unwrap();
    assert_eq!(is_bare, "true");
}

#[test]
fn f2_has_its_recorded_head() {
    let fixture = f2::build().unwrap();
    assert_eq!(
        fixture.head(),
        Some(f2::HEAD),
        "F2 must have the same commit id on every machine and every git version"
    );
}

#[test]
fn f2_has_the_shape_its_recipe_describes() {
    let fixture = f2::build().unwrap();
    let commits = f2::commits();

    let count = fixture.git(["rev-list", "--count", "HEAD"]).unwrap();
    assert_eq!(count, commits.len().to_string());
    let merges = fixture
        .git(["rev-list", "--count", "--merges", "HEAD"])
        .unwrap();
    assert_eq!(merges, "1");

    // Every commit is named by the first line of its message, once.
    let subjects = fixture.git(["log", "--format=%s"]).unwrap();
    let subjects: BTreeSet<&str> = subjects.lines().collect();
    let names: BTreeSet<&str> = commits.iter().map(|entry| entry.name).collect();
    assert_eq!(subjects, names);
    assert_eq!(names.len(), commits.len());

    // Each commit but the merge added one file, of as many lines as the
    // table says.
    let added: Vec<&f2::Entry> = commits.iter().filter(|entry| entry.added > 0).collect();
    assert_eq!(added.len(), commits.len() - 1);
    let paths: Vec<String> = added
        .iter()
        .map(|entry| format!("notes/{}.txt", entry.name))
        .collect();
    let paths: Vec<&str> = paths.iter().map(String::as_str).collect();
    let expected: Vec<Option<u64>> = added.iter().map(|entry| Some(entry.added)).collect();
    assert_eq!(lines_by_reading(&fixture, &paths), expected);
    let files = fixture
        .git(["ls-tree", "-r", "--name-only", "HEAD"])
        .unwrap();
    assert_eq!(files.lines().count(), added.len());

    // The bots are authors with the names GitHub gives its apps.
    let authors = fixture.git(["log", "--format=%an"]).unwrap();
    assert!(authors.lines().any(|name| name == "dependabot[bot]"));
    assert!(authors.lines().any(|name| name == "claude[bot]"));
}

#[test]
fn f3_has_its_recorded_head() {
    let fixture = f3::build().unwrap();
    assert_eq!(
        fixture.head(),
        Some(f3::HEAD),
        "F3 must have the same commit id on every machine and every git version"
    );
}

#[test]
fn f3_has_the_shape_its_recipe_describes() {
    let fixture = f3::build().unwrap();

    let commits = fixture.git(["rev-list", "--count", "HEAD"]).unwrap();
    assert_eq!(commits, f3::COMMITS.to_string());
    let merges = fixture
        .git(["rev-list", "--count", "--merges", "HEAD"])
        .unwrap();
    assert_eq!(merges, f3::MERGES.to_string());

    // `-z` gives the paths as they are. Without it git would print the one
    // that is not ASCII in quotes, with escapes.
    let listing = fixture
        .git_bytes(["ls-tree", "-r", "--name-only", "-z", "HEAD"])
        .unwrap();
    let listed: Vec<&str> = listing
        .split(|&byte| byte == 0)
        .filter(|name| !name.is_empty())
        .map(|name| std::str::from_utf8(name).unwrap())
        .collect();
    let mut expected = f3::FILES.to_vec();
    expected.push(f3::SUBMODULE);
    expected.sort_unstable();
    assert_eq!(listed, expected);

    let link = fixture.git(["ls-tree", "HEAD", f3::LINK]).unwrap();
    assert!(link.starts_with("120000 blob "), "{link}");
    let target = fixture
        .git(["cat-file", "blob", &format!("HEAD:{}", f3::LINK)])
        .unwrap();
    assert_eq!(target, f3::LINK_TARGET);

    let submodule = fixture.git(["ls-tree", "HEAD", f3::SUBMODULE]).unwrap();
    assert_eq!(
        submodule,
        format!("160000 commit {}\t{}", f3::SUBMODULE_COMMIT, f3::SUBMODULE)
    );

    // The two renames, as git sees them when it compares commits.
    let renames = fixture
        .git([
            "log",
            "--format=",
            "--name-status",
            "-M50%",
            "--diff-filter=R",
        ])
        .unwrap();
    assert!(
        renames.contains("R100\tsrc/old_name.py\tsrc/new_name.py"),
        "{renames}"
    );
    assert!(
        renames
            .lines()
            .any(|line| line.starts_with('R') && line.ends_with("\tsrc/report.py\tsrc/summary.py")),
        "{renames}"
    );

    // The link holds a path, not lines, so it is left out of the count.
    let files: Vec<&str> = f3::FILES
        .iter()
        .copied()
        .filter(|path| *path != f3::LINK)
        .collect();
    let counted = lines_by_reading(&fixture, &files);
    assert_eq!(counted.iter().flatten().sum::<u64>(), f3::LINES);
    assert_eq!(
        counted.iter().filter(|lines| lines.is_none()).count(),
        f3::BINARY_FILES
    );
}

#[test]
fn building_f3_twice_gives_the_same_repository() {
    let first = f3::build().unwrap();
    let second = f3::build().unwrap();
    assert_eq!(first.head(), second.head());
}

/// The objects the clone lacks, listed by a command that never downloads:
/// those that HEAD's files and folders need, or with `history` those that
/// every commit needs.
fn missing(fixture: &Fixture, history: bool) -> usize {
    let mut args = vec!["rev-list", "--objects", "--missing=print"];
    if !history {
        args.push("--no-walk");
    }
    args.push("HEAD");
    fixture
        .git(args)
        .expect("rev-list can run in the fixture")
        .lines()
        .filter(|line| line.starts_with('?'))
        .count()
}

#[test]
fn a_partial_clone_lacks_its_files_until_they_are_checked_out() {
    let source = f1::build().unwrap();

    let bare_bones = source.partial_clone(false).unwrap();
    assert_eq!(bare_bones.head(), Some(f1::HEAD));
    assert_eq!(missing(&bare_bones, false), f1::FILES.len());

    let checked_out = source.partial_clone(true).unwrap();
    assert_eq!(missing(&checked_out, false), 0);
    // Checking out fetched the files at HEAD and nothing older. Three files
    // of F1 were edited after they were added, so three earlier versions
    // are still on the remote.
    assert_eq!(missing(&checked_out, true), 3);

    for clone in [&bare_bones, &checked_out] {
        let promisor = clone.git(["config", "remote.origin.promisor"]).unwrap();
        assert_eq!(promisor, "true");
    }
}

#[test]
fn a_complete_partial_clone_is_a_partial_clone_that_lacks_nothing() {
    let source = f1::build().unwrap();
    let clone = source.complete_partial_clone().unwrap();
    assert_eq!(clone.head(), Some(f1::HEAD));
    let promisor = clone.git(["config", "remote.origin.promisor"]).unwrap();
    assert_eq!(promisor, "true");
    assert_eq!(missing(&clone, true), 0);
}

#[test]
fn a_snapshot_names_what_was_added_changed_and_removed() {
    let fixture = f1::build().unwrap();
    let before = fixture.snapshot().unwrap();
    assert!(
        before.len() > 20,
        "the snapshot should see the .git folder too"
    );
    fixture.assert_unchanged(&before);

    let file = fixture.path().join("new.txt");
    std::fs::write(&file, "new\n").unwrap();
    assert_eq!(fixture.changes_since(&before).unwrap(), ["added new.txt"]);

    let with_file = fixture.snapshot().unwrap();
    std::fs::write(&file, "old\n").unwrap();
    assert_eq!(
        fixture.changes_since(&with_file).unwrap(),
        ["changed new.txt"]
    );
    std::fs::remove_file(&file).unwrap();
    assert_eq!(
        fixture.changes_since(&with_file).unwrap(),
        ["removed new.txt"]
    );
    fixture.assert_unchanged(&before);
}

/// For one run on GitHub's computers, whose git is newer than the one here:
/// what does a commit in a clone leave behind for a moment? The next commit
/// fixes the cause and replaces this test.
#[test]
fn a_clone_is_at_rest_once_a_commit_has_returned() {
    let clone = f1::build().unwrap().git_clone(&["--no-local"]).unwrap();
    let mut seen = std::collections::BTreeMap::new();
    for _ in 0..50 {
        clone
            .git([
                "-c",
                "user.name=Fixture",
                "-c",
                "user.email=fixture@example.invalid",
                "commit",
                "--quiet",
                "--allow-empty",
                "--message=More",
            ])
            .unwrap();
        let changes = match clone.snapshot() {
            Ok(before) => {
                std::thread::sleep(std::time::Duration::from_millis(100));
                clone.changes_since(&before).unwrap()
            }
            Err(err) => vec![format!("gone while it was read: {err}")],
        };
        for change in changes {
            *seen.entry(change).or_insert(0) += 1;
        }
    }
    let git = clone.git(["--version"]).unwrap();
    assert!(seen.is_empty(), "{git}, 50 commits: {seen:#?}");
}
