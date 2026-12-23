//! Known line owners, independent of a blame implementation.
use kenmap_core::{files, origins, repo};
use kenmap_testkit::{Identity, RepoBuilder};

const WHO: Identity = Identity {
    name: "Fixture",
    email: "fixture@example.test",
};
const T: i64 = 1_767_603_600;

#[test]
fn follows_renames_through_merges_but_not_a_reused_name() {
    let builder = RepoBuilder::new().unwrap();
    builder
        .write("old.txt", "one\ntwo\nthree\nfour\nfive\nsix\nseven\n")
        .unwrap();
    let root = builder.commit(WHO, T, "root").unwrap();
    builder.rename("old.txt", "new name.txt").unwrap();
    let rename = builder.commit(WHO, T + 1, "rename").unwrap();
    builder.start_branch("topic").unwrap();
    builder
        .write(
            "new name.txt",
            "one\ntwo\nthree\nfour\nfive\nsix\nseven changed",
        )
        .unwrap();
    let topic = builder
        .commit(WHO, T + 2, "change last line and remove final newline")
        .unwrap();
    builder.switch("main").unwrap();
    builder
        .write(
            "new name.txt",
            "one changed\ntwo\nthree\nfour\nfive\nsix\nseven\n",
        )
        .unwrap();
    builder.write("old.txt", "new use\n").unwrap();
    let main = builder
        .commit(WHO, T + 3, "change first line and reuse old name")
        .unwrap();
    builder.merge(WHO, T + 4, "topic", "combine edits").unwrap();
    let fixture = builder.finish().unwrap();
    let repo = repo::discover(&fixture.path()).unwrap();
    let files = files::list(&repo).unwrap().entries;
    let traced = origins::replay(&repo, &files, 1).unwrap();
    let ids = |file: usize| {
        traced.lines[file]
            .iter()
            .map(|&i| traced.commits[i as usize].as_str())
            .collect::<Vec<_>>()
    };
    assert_eq!(ids(0), [&main, &root, &root, &root, &root, &root, &topic]);
    assert_eq!(ids(1), [&main]);
    assert!(!ids(0).contains(&rename.as_str()));
}

#[test]
fn the_number_of_workers_does_not_change_the_answer() {
    let builder = RepoBuilder::new().unwrap();
    // Every commit changes one of ten lines, so each line has an owner that
    // only the right order of the diffs can find.
    let mut lines: Vec<String> = (0..10).map(|i| format!("line {i}\n")).collect();
    for i in 0..40 {
        lines[i * 7 % 10] = format!("line changed in commit {i}\n");
        builder.write("file", &lines.concat()).unwrap();
        builder.commit(WHO, T + i as i64, "change").unwrap();
    }
    let fixture = builder.finish().unwrap();
    let repo = repo::discover(&fixture.path()).unwrap();
    let files = files::list(&repo).unwrap().entries;
    let alone = origins::replay(&repo, &files, 1).unwrap();
    // The newest commit is number 0, and the last ten changed one line each.
    let mut owners = alone.lines[0].clone();
    owners.sort_unstable();
    assert_eq!(owners, (0..10).collect::<Vec<u32>>());
    for jobs in [0, 2, 3, 64, 1000] {
        let shared = origins::replay(&repo, &files, jobs).unwrap();
        assert_eq!(shared.commits, alone.commits, "{jobs} jobs");
        assert_eq!(shared.lines, alone.lines, "{jobs} jobs");
    }
}

#[test]
fn a_merge_prefers_a_parent_with_the_whole_matching_blob() {
    // The same line was independently introduced on both branches. Git
    // finds the exact second-parent blob before assigning individual lines.
    let b = RepoBuilder::new().unwrap();
    b.write("file", "root\n").unwrap();
    let root = b.commit(WHO, T, "root").unwrap();
    b.start_branch("topic").unwrap();
    b.write("file", "root\nsame line\n").unwrap();
    let topic = b.commit(WHO, T + 1, "append").unwrap();
    b.switch("main").unwrap();
    b.write("file", "root\nsame line\n").unwrap();
    b.commit(WHO, T + 2, "independent append").unwrap();
    b.start_branch("main-edit").unwrap();
    b.write("file", "root\nsame line\nmain-only\n").unwrap();
    b.commit(WHO, T + 3, "replace").unwrap();
    // Build a merge with topic's tree using Git plumbing and fixture IDs.
    let f = b.finish().unwrap();
    let parent = f.head().unwrap();
    let tree = f.git(["rev-parse", "topic^{tree}"]).unwrap();
    let merge = f
        .git([
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.test",
            "commit-tree",
            &tree,
            "-p",
            parent,
            "-p",
            &topic,
            "-m",
            "choose topic",
        ])
        .unwrap();
    let mut r = repo::discover(&f.path()).unwrap();
    r.head = merge;
    let out = origins::replay(&r, &files::list(&r).unwrap().entries, 1).unwrap();
    assert_eq!(out.commits[out.lines[0][0] as usize], root);
    assert_eq!(out.commits[out.lines[0][1] as usize], topic);
}

#[test]
fn conflict_resolution_lines_come_from_the_merge_itself() {
    let b = RepoBuilder::new().unwrap();
    b.write("f", "a\nb\nc\n").unwrap();
    let root = b.commit(WHO, T, "root").unwrap();
    b.start_branch("topic").unwrap();
    b.write("f", "a\nsecond\nc\n").unwrap();
    let side = b.commit(WHO, T + 1, "side").unwrap();
    b.switch("main").unwrap();
    b.write("f", "a\nfirst\nc\n").unwrap();
    let first = b.commit(WHO, T + 2, "main").unwrap();
    b.write("f", "a\nresolved\nc\n").unwrap();
    b.commit(WHO, T + 3, "resolved tree").unwrap();
    let f = b.finish().unwrap();
    let tree = f.git(["rev-parse", "HEAD^{tree}"]).unwrap();
    let merge = f
        .git([
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.test",
            "commit-tree",
            &tree,
            "-p",
            &first,
            "-p",
            &side,
            "-m",
            "resolve",
        ])
        .unwrap();
    let mut r = repo::discover(&f.path()).unwrap();
    r.head = merge.clone();
    let out = origins::replay(&r, &files::list(&r).unwrap().entries, 1).unwrap();
    let ids: Vec<_> = out.lines[0]
        .iter()
        .map(|&i| &out.commits[i as usize])
        .collect();
    assert_eq!(ids, [&root, &merge, &root]);
}

#[test]
fn traces_into_a_binary_ancestor_and_ignores_patch_like_source() {
    let b = RepoBuilder::new().unwrap();
    b.write_bytes("f", b"header\n\0\ntail\n").unwrap();
    let root = b.commit(WHO, T, "binary ancestor").unwrap();
    b.write(
        "f",
        "header\nEND\n@@ -1 +0,0 @@\ndiff --git a/f b/f\ntail\n",
    )
    .unwrap();
    b.write_bytes("still-binary", b"\0").unwrap();
    b.write("empty", "").unwrap();
    let edit = b.commit(WHO, T + 1, "text file").unwrap();
    let f = b.finish().unwrap();
    let r = repo::discover(&f.path()).unwrap();
    let out = origins::replay(&r, &files::list(&r).unwrap().entries, 1).unwrap();
    assert_eq!(
        out.lines.iter().map(Vec::len).collect::<Vec<_>>(),
        [0, 5, 0]
    );
    let ids: Vec<_> = out.lines[1]
        .iter()
        .map(|&i| &out.commits[i as usize])
        .collect();
    assert_eq!(ids, [&root, &edit, &edit, &edit, &root]);
}

#[test]
fn a_shallow_boundary_gets_the_lines_with_no_earlier_visible_parent() {
    let fixture = kenmap_testkit::f5::build().unwrap();
    let repo = repo::discover(&fixture.path()).unwrap();
    let files = files::list(&repo).unwrap();
    let before = fixture.snapshot().unwrap();
    let out = origins::replay(&repo, &files.entries, 1).unwrap();
    assert!(repo.shallow);
    assert_eq!(out.commits, [repo.head]);
    assert_eq!(
        out.lines.iter().map(Vec::len).sum::<usize>() as u64,
        files.lines()
    );
    assert!(out.lines.iter().flatten().all(|index| *index == 0));
    fixture.assert_unchanged(&before);
}

#[test]
fn one_deleted_source_pairs_with_at_most_one_new_path() {
    let b = RepoBuilder::new().unwrap();
    b.write("old", "shared line\n").unwrap();
    let root = b.commit(WHO, T, "source").unwrap();
    b.remove("old").unwrap();
    b.write("new-a", "shared line\n").unwrap();
    b.write("new-b", "shared line\n").unwrap();
    let split = b.commit(WHO, T + 1, "split").unwrap();
    let f = b.finish().unwrap();
    let r = repo::discover(&f.path()).unwrap();
    let out = origins::replay(&r, &files::list(&r).unwrap().entries, 1).unwrap();
    let ids: Vec<_> = out
        .lines
        .iter()
        .map(|lines| &out.commits[lines[0] as usize])
        .collect();
    assert!(ids.contains(&&root));
    assert!(ids.contains(&&split));
    // Git's per-destination blame can follow the source independently for
    // both paths. The all-files diff above can pair the source only once.
    for path in ["new-a", "new-b"] {
        let blame = f
            .git(["blame", "--incremental", &r.head, "--", path])
            .unwrap();
        assert_eq!(blame.split_ascii_whitespace().next(), Some(root.as_str()));
    }
}

#[test]
fn non_utf8_paths_that_display_the_same_keep_distinct_origins() {
    use std::io::Write;
    use std::process::Stdio;

    let b = RepoBuilder::new().unwrap();
    b.write("content", "a line\n").unwrap();
    b.commit(WHO, T, "seed blob").unwrap();
    let f = b.finish().unwrap();
    let blob = f.git(["rev-parse", "HEAD:content"]).unwrap();
    let tree = |names: &[&[u8]]| {
        // Build the trees directly so no host filesystem needs to accept
        // a name containing invalid UTF-8.
        let mut git = kenmap_core::git::command()
            .current_dir(f.path())
            .args(["mktree", "-z"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut input = git.stdin.take().unwrap();
        for name in names {
            write!(input, "100644 blob {blob}\t").unwrap();
            input.write_all(name).unwrap();
            input.write_all(&[0]).unwrap();
        }
        drop(input);
        let output = git.wait_with_output().unwrap();
        assert!(output.status.success());
        String::from_utf8(output.stdout)
            .unwrap()
            .trim_end()
            .to_owned()
    };
    let common = [
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=fixture@example.test",
        "commit-tree",
    ];
    let old_tree = tree(&[b"x\xfe"]);
    let new_tree = tree(&[b"x\xfe", b"x\xff"]);
    let root = f
        .git(common.into_iter().chain([old_tree.as_str(), "-m", "first"]))
        .unwrap();
    let second = f
        .git(
            common
                .into_iter()
                .chain([new_tree.as_str(), "-p", &root, "-m", "second"]),
        )
        .unwrap();
    let mut r = repo::discover(&f.path()).unwrap();
    r.head.clone_from(&second);
    let files = files::list(&r).unwrap();
    assert!(files.lossy_paths);
    assert_eq!(files.entries[0].path, files.entries[1].path);
    let out = origins::replay(&r, &files.entries, 1).unwrap();
    for (entry, lines) in files.entries.iter().zip(&out.lines) {
        let expected = if entry.git_path() == b"x\xfe" {
            &root
        } else {
            &second
        };
        assert_eq!(&out.commits[lines[0] as usize], expected);
    }
}

#[test]
fn original_positions_survive_a_rename_a_shift_and_a_merge() {
    let b = RepoBuilder::new().unwrap();
    b.write("before", "a\nb\nc\nd\ne\nf\ng\n").unwrap();
    let root = b.commit(WHO, T, "initial file").unwrap();
    b.rename("before", "after").unwrap();
    b.write("after", "a\ninserted\nb\nc\nd\ne\nf\ng\n").unwrap();
    let rename = b.commit(WHO, T + 1, "rename and insert").unwrap();
    b.start_branch("side").unwrap();
    b.write("after", "a\ninserted\nb\nc\nd\ne\nf\nside edit\n")
        .unwrap();
    let side = b.commit(WHO, T + 2, "replace final line").unwrap();
    b.switch("main").unwrap();
    b.write("after", "inserted\nb\nc\nd\ne\nf\ng\n").unwrap();
    b.commit(WHO, T + 3, "delete initial line").unwrap();
    b.merge(WHO, T + 4, "side", "combine").unwrap();
    let f = b.finish().unwrap();
    let r = repo::discover(&f.path()).unwrap();
    let files = files::list(&r).unwrap();
    let full = origins::replay(&r, &files.entries, 1).unwrap();
    let details = origins::replay_file_positions(&r, &files.entries[0]).unwrap();
    assert_eq!(full.commits, details.origins.commits);
    assert_eq!(full.lines, details.origins.lines);
    let mut positions = Vec::new();
    for span in &details.positions {
        for head in span.head.clone() {
            let commit = details.origins.lines[0][head] as usize;
            positions.push((
                &details.origins.commits[commit],
                span.path.as_ref(),
                span.start + head - span.head.start,
            ));
        }
    }
    assert_eq!(
        positions,
        [
            (&rename, b"after".as_slice(), 1),
            (&root, b"before", 1),
            (&root, b"before", 2),
            (&root, b"before", 3),
            (&root, b"before", 4),
            (&root, b"before", 5),
            (&side, b"after", 7),
        ]
    );
}

#[test]
fn a_uniform_signature_history_matches_its_full_exact_line_trace() {
    use kenmap_core::{attribution, history, surviving};
    for (author, message) in [
        (WHO, "unsigned"),
        (
            WHO,
            "agent\n\nCo-authored-by: Claude <noreply@anthropic.com>",
        ),
        (
            Identity {
                name: "dependabot[bot]",
                email: "test@example.invalid",
            },
            "maintenance",
        ),
    ] {
        let b = RepoBuilder::new().unwrap();
        b.write("plain", "first\nsecond").unwrap();
        b.write_bytes("binary", &[0, 1]).unwrap();
        b.commit(author, T, message).unwrap();
        b.rename("plain", "moved").unwrap();
        b.write("moved", "inserted\nfirst\nsecond").unwrap();
        b.commit(author, T + 1, message).unwrap();
        let f = b.finish().unwrap();
        let repo = repo::discover(&f.path()).unwrap();
        let files = files::list(&repo).unwrap();
        let history = history::read(&repo, 1).unwrap();
        let classes = surviving::commit_index(&history);
        let fast = surviving::count_classes(&repo, &files, &classes, 1).unwrap();
        let full = origins::replay(&repo, &files.entries, 1).unwrap();
        for (i, lines) in full.lines.iter().enumerate() {
            let count = |class| {
                lines
                    .iter()
                    .filter(|&&id| classes[&full.commits[id as usize]].class == class)
                    .count() as u64
            };
            assert_eq!(
                fast.surviving_agent[i],
                count(attribution::Class::AgentAttributed)
            );
            assert_eq!(
                fast.surviving_automation[i],
                count(attribution::Class::Automation)
            );
        }
    }
}

#[test]
fn large_edited_moves_preserve_origins_and_history() {
    use kenmap_core::{history, surviving};

    let builder = RepoBuilder::new().unwrap();
    const FILES: usize = 1001;
    let unchanged = |i| format!("first {i}\nsecond {i}\nthird {i}\nfourth {i}\n");
    for i in 0..FILES {
        builder
            .write(&format!("before-{i}"), &unchanged(i))
            .unwrap();
    }
    let root = builder.commit(WHO, T, "initial files").unwrap();
    for i in 0..FILES {
        builder.remove(&format!("before-{i}")).unwrap();
        builder
            .write(&format!("after-{i}"), &(unchanged(i) + "added\n"))
            .unwrap();
    }
    let moved = builder
        .commit(
            WHO,
            T + 1,
            "move and edit\n\nCo-authored-by: Claude <noreply@anthropic.com>",
        )
        .unwrap();
    let fixture = builder.finish().unwrap();
    let repo = repo::discover(&fixture.path()).unwrap();
    let files = files::list(&repo).unwrap();
    let history = history::read(&repo, 2).unwrap();
    let changes = &history.commits[0].changes;
    assert_eq!(changes.len(), FILES);
    assert!(
        changes.iter().all(|change| change.renamed_from.is_some()
            && change.added == 1
            && change.deleted == 0)
    );
    let counts = surviving::count(&repo, &files, &history, 2).unwrap();
    assert_eq!(counts.surviving_agent, vec![1; FILES]);
    let reader = origins::blame_file(&repo, &files.entries[0])
        .unwrap()
        .origins;
    let ids: Vec<_> = reader.lines[0]
        .iter()
        .map(|&i| &reader.commits[i as usize])
        .collect();
    assert_eq!(ids, [&root, &root, &root, &root, &moved]);
}
