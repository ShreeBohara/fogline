//! Black-box contract tests (spec section 7).
//!
//! These run a `fogline` executable and look only at what a user can observe:
//! exit code, stdout and stderr, and the bundle it writes. They know nothing
//! about the code behind it. Set `FOGLINE_BIN` to point them at another
//! build, such as a release binary or a different implementation of the
//! engine.

use std::env;
use std::ffi::OsStr;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use fogline_testkit::{Fixture, f1, f2, f3, f4, f5};
use sha2::{Digest, Sha256};

#[derive(Debug)]
struct Outcome {
    code: Option<i32>,
    stdout: String,
    stderr: String,
}

fn binary() -> PathBuf {
    env::var_os("FOGLINE_BIN").map_or_else(
        || PathBuf::from(env!("CARGO_BIN_EXE_fogline")),
        PathBuf::from,
    )
}

/// The binary with these arguments, ready for a test to adjust its
/// environment before running it.
fn fogline_command<I, S>(args: I) -> Command
where
    I: IntoIterator<Item = S>,
    S: AsRef<OsStr>,
{
    let mut command = Command::new(binary());
    command.args(args).stdin(Stdio::null());
    command
}

fn run(mut command: Command) -> Outcome {
    let output = command.output().expect("the fogline binary should start");
    Outcome {
        code: output.status.code(),
        stdout: String::from_utf8(output.stdout).expect("stdout should be UTF-8"),
        stderr: String::from_utf8(output.stderr).expect("stderr should be UTF-8"),
    }
}

fn fogline<I, S>(args: I) -> Outcome
where
    I: IntoIterator<Item = S>,
    S: AsRef<OsStr>,
{
    run(fogline_command(args))
}

fn scan(path: &Path) -> Outcome {
    fogline([OsStr::new("scan"), path.as_os_str()])
}

/// Every failure looks the same from outside: its exit code, nothing on
/// stdout, and one message on stderr that starts with the program name.
fn assert_fails(run: &Outcome, code: i32, says: &str) {
    assert_eq!(run.code, Some(code), "{run:?}");
    assert_eq!(run.stdout, "", "{run:?}");
    assert!(run.stderr.starts_with("fogline: "), "{run:?}");
    assert!(run.stderr.contains(says), "expected {says:?} in {run:?}");
}

/// True for `1.2.3`, and for `1.2.3-alpha.1` or `1.2.3+build`.
fn is_version(text: &str) -> bool {
    let core = text.split(['-', '+']).next().unwrap_or_default();
    let parts: Vec<&str> = core.split('.').collect();
    parts.len() == 3
        && parts
            .iter()
            .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()))
}

#[test]
fn version_prints_the_name_and_a_version_on_stdout() {
    let run = fogline(["version"]);
    assert_eq!(run.code, Some(0));
    assert_eq!(run.stderr, "");
    let line = run
        .stdout
        .strip_suffix('\n')
        .expect("output should end with a newline");
    let version = line
        .strip_prefix("fogline ")
        .expect("output should start with the name");
    assert!(is_version(version), "not a version: {version:?}");
}

#[test]
fn the_version_flag_prints_the_same_line_as_the_version_command() {
    let flag = fogline(["--version"]);
    assert_eq!(flag.code, Some(0));
    assert_eq!(flag.stdout, fogline(["version"]).stdout);
}

#[test]
fn version_json_is_one_line_with_the_documented_fields() {
    let run = fogline(["version", "--json"]);
    assert_eq!(run.code, Some(0));
    assert_eq!(run.stderr, "");
    assert_eq!(run.stdout.lines().count(), 1);

    let report: serde_json::Value = serde_json::from_str(&run.stdout).expect("stdout is JSON");
    let mut fields: Vec<&str> = report
        .as_object()
        .expect("a JSON object")
        .keys()
        .map(String::as_str)
        .collect();
    fields.sort_unstable();
    assert_eq!(fields, ["commit", "git", "name", "target", "version"]);

    assert_eq!(report["name"], "fogline");
    assert!(report["version"].as_str().is_some_and(is_version));
    assert!(report["target"].as_str().is_some_and(|t| !t.is_empty()));
    assert!(report["commit"].is_null() || report["commit"].is_string());
    // git is present wherever these tests run: the fixtures are built with it.
    assert!(report["git"].as_str().is_some_and(is_version));
}

#[test]
fn an_unknown_flag_is_a_usage_error_and_prints_nothing_on_stdout() {
    let run = fogline(["--no-such-flag"]);
    assert_eq!(run.code, Some(2));
    assert_eq!(run.stdout, "");
    assert!(!run.stderr.is_empty());
}

#[test]
fn help_goes_to_stdout_and_names_the_commands() {
    let run = fogline(["--help"]);
    assert_eq!(run.code, Some(0));
    assert_eq!(run.stderr, "");
    for command in ["scan", "version"] {
        assert!(run.stdout.contains(command), "help should name `{command}`");
    }
}

// ---- scan: the repository, its files and its history (tasks 3.1 to 3.3) ----
//
// A scan prints its summary on stderr and nothing on stdout: stdout is kept
// for data that was asked for.

/// The HEADs of F1 and F3 as git abbreviates them.
const F1_SHORT: &str = "822e353";
const F3_SHORT: &str = "a263f2c";

/// A scan that worked: exit code 0, nothing on stdout, and a summary on
/// stderr whose first line names the program and the commit.
fn assert_scanned(run: &Outcome, commit: &str) {
    assert_eq!(run.code, Some(0), "{run:?}");
    assert_eq!(run.stdout, "", "{run:?}");
    let header = run.stderr.lines().next().unwrap_or_default();
    assert!(header.starts_with("fogline "), "{run:?}");
    assert!(header.contains(&format!(" @ {commit} ")), "{run:?}");
}

/// The line of the summary that reports the files.
fn files_line(run: &Outcome) -> &str {
    run.stderr
        .lines()
        .find(|line| line.trim_start().starts_with("files "))
        .unwrap_or_default()
}

/// The line of the summary that reports the history.
fn history_line(run: &Outcome) -> &str {
    run.stderr
        .lines()
        .find(|line| line.trim_start().starts_with("history "))
        .unwrap_or_default()
}

/// The line of the summary about agents. Empty when there is none.
fn agents_line(run: &Outcome) -> &str {
    run.stderr
        .lines()
        .find(|line| line.trim_start().starts_with("agents "))
        .unwrap_or_default()
}

#[test]
fn scan_counts_the_files_and_lines_of_a_plain_repository() {
    let fixture = f1::build().unwrap();
    let run = scan(&fixture.path());
    assert_scanned(&run, F1_SHORT);

    let header = run.stderr.lines().next().unwrap_or_default();
    assert!(header.ends_with("\u{b7} repo @ 822e353 (main)"), "{run:?}");
    assert_eq!(
        files_line(&run),
        format!("  files     {} ({} lines)", f1::FILES.len(), f1::LINES)
    );
    assert_eq!(
        history_line(&run),
        format!(
            "  history   {} commits, {} lines added, {} deleted",
            f1::COMMITS,
            f1::ADDED,
            f1::DELETED
        )
    );
    assert_eq!(agents_line(&run), "  agents    no agent signatures found");
    // Four lines and no more: nothing about this repository needs a note.
    // An old git adds notes about itself, and the next test is about those.
    let about_git = notes_about_git(&run).len();
    assert_eq!(run.stderr.lines().count() - about_git, 4, "{run:?}");
}

/// F2 has a commit for every agent signature, one by a bot, and a few by
/// people. The count of commits reads "at least" and the share of lines
/// reads "estimated": the first is a lower bound and the second a guess
/// (spec section 5.2).
#[test]
fn scan_says_how_many_commits_are_agent_attributed() {
    let fixture = f2::build().unwrap();
    let run = scan(&fixture.path());
    assert_eq!(run.code, Some(0), "{run:?}");

    let commits = f2::commits();
    let of_class = |class: f2::Class| commits.iter().filter(move |entry| entry.class == class);
    let agents = of_class(f2::Class::AgentAttributed).count();
    let agent_lines: u64 = of_class(f2::Class::AgentAttributed)
        .map(|entry| entry.added)
        .sum();
    let lines: u64 = commits.iter().map(|entry| entry.added).sum();
    let percent = (agent_lines * 100 + lines / 2) / lines;

    let line = agents_line(&run);
    let start = format!(
        "  agents    at least {agents} agent-attributed commits out of {} (",
        commits.len()
    );
    let end = format!("), with an estimated {percent}% of added lines");
    assert!(line.starts_with(&start) && line.ends_with(&end), "{line}");
    // The tools are named, each with the commits that carry its mark.
    let tools = &line[start.len()..line.len() - end.len()];
    let carrying = |id: &str| {
        commits
            .iter()
            .filter(|entry| entry.signatures.contains(&id))
            .count()
    };
    for (tool, id) in [
        ("Claude Code", "claude-code"),
        ("Cursor", "cursor"),
        ("GitHub Copilot", "copilot"),
        ("Devin", "devin"),
    ] {
        let piece = format!("{tool} {}", carrying(id));
        assert!(
            tools.split(", ").any(|part| part == piece),
            "expected {piece:?} among {tools:?}"
        );
    }

    let bots = of_class(f2::Class::Automation).count();
    assert_eq!(bots, 1);
    assert!(
        run.stderr
            .lines()
            .any(|line| line == "  bots      1 commit by bots"),
        "{run:?}"
    );
}

/// The notes of a summary that are about the git that ran. They depend on
/// the machine, not on the repository.
fn notes_about_git(run: &Outcome) -> Vec<&str> {
    run.stderr
        .lines()
        .filter(|line| line.starts_with("  note      git "))
        .collect()
}

/// The git that the binary found, as its major and minor number.
fn git_in_use() -> (u32, u32) {
    let run = fogline(["version", "--json"]);
    let report: serde_json::Value = serde_json::from_str(&run.stdout).expect("stdout is JSON");
    let version = report["git"].as_str().expect("the version of git");
    let mut numbers = version.split('.').map(str::parse::<u32>);
    match (numbers.next(), numbers.next()) {
        (Some(Ok(major)), Some(Ok(minor))) => (major, minor),
        _ => panic!("not a version of git: {version:?}"),
    }
}

#[test]
fn scan_notes_what_an_old_git_cannot_do() {
    let fixture = f1::build().unwrap();
    let run = scan(&fixture.path());
    assert_scanned(&run, F1_SHORT);

    // Spec section 5.2: before 2.41 git cannot read `.gitattributes` from
    // the commit. That is the only note about an old git. Reading history
    // adds none, because git's default diff counts the same on every git
    // from 2.25 on. A newer git gets no note.
    let git = git_in_use();
    let mut expected = Vec::new();
    if git < (2, 41) {
        expected.push("reads .gitattributes from the work tree");
    }
    let notes = notes_about_git(&run);
    assert_eq!(notes.len(), expected.len(), "{run:?}");
    for (note, says) in notes.iter().zip(expected) {
        assert!(note.contains(says), "expected {says:?} in {note:?}");
    }
}

#[test]
fn scan_reports_binary_files_and_skipped_submodules() {
    let fixture = f3::build().unwrap();
    let run = scan(&fixture.path());
    assert_scanned(&run, F3_SHORT);
    assert_eq!(
        files_line(&run),
        format!(
            "  files     {} ({} lines, {} binary, 1 submodule skipped)",
            f3::FILES.len(),
            f3::LINES,
            f3::BINARY_FILES
        )
    );
    assert_eq!(
        history_line(&run),
        format!(
            "  history   {} commits (1 merge), {} lines added, {} deleted",
            f3::COMMITS,
            f3::ADDED,
            f3::DELETED
        )
    );
}

/// History is read by several git processes at once. How many there are
/// must not show in what a scan reports.
#[test]
fn scan_prints_the_same_summary_for_any_number_of_jobs() {
    for fixture in [f1::build().unwrap(), f3::build().unwrap()] {
        let path = fixture.path();
        let by_default = scan(&path);
        assert_eq!(by_default.code, Some(0), "{by_default:?}");
        for jobs in ["1", "4", "11", "64"] {
            let run = fogline([
                OsStr::new("scan"),
                OsStr::new("--jobs"),
                OsStr::new(jobs),
                path.as_os_str(),
            ]);
            assert_eq!(run.code, Some(0), "{run:?}");
            assert_eq!(run.stdout, "", "{run:?}");
            assert_eq!(run.stderr, by_default.stderr, "--jobs {jobs}");
        }
    }
}

#[test]
fn scan_with_history_none_reads_only_the_files() {
    let fixture = f3::build().unwrap();
    let run = fogline([
        OsStr::new("scan"),
        OsStr::new("--history"),
        OsStr::new("none"),
        fixture.path().as_os_str(),
    ]);
    assert_scanned(&run, F3_SHORT);
    assert_eq!(history_line(&run), "  history   not read (--history none)");
    assert_eq!(files_line(&run), files_line(&scan(&fixture.path())));
    // Attribution comes from the history, so there is nothing to say.
    assert_eq!(agents_line(&run), "");
}

#[test]
fn a_number_of_jobs_that_is_not_1_to_64_is_a_usage_error() {
    for jobs in ["0", "65", "many"] {
        let run = fogline(["scan", "--jobs", jobs]);
        assert_eq!(run.code, Some(2), "--jobs {jobs}: {run:?}");
        assert_eq!(run.stdout, "", "{run:?}");
        assert!(run.stderr.contains("--jobs"), "{run:?}");
    }
}

#[test]
fn a_history_choice_that_does_not_exist_is_a_usage_error() {
    let run = fogline(["scan", "--history", "some"]);
    assert_eq!(run.code, Some(2), "{run:?}");
    assert_eq!(run.stdout, "", "{run:?}");
    assert!(run.stderr.contains("--history"), "{run:?}");
}

/// A user's own attributes file can declare files binary, which removes
/// their line counts. It must not reach a scan: the numbers describe the
/// repository and not the machine it is scanned on.
#[test]
fn scan_ignores_the_attributes_file_of_the_user() {
    let fixture = f3::build().unwrap();
    let plain = scan(&fixture.path());
    assert_scanned(&plain, F3_SHORT);

    // Git looks for the file at `$XDG_CONFIG_HOME/git/attributes`.
    let config = tempfile::tempdir().unwrap();
    std::fs::create_dir(config.path().join("git")).unwrap();
    std::fs::write(
        config.path().join("git").join("attributes"),
        "*.py binary\n*.md binary\n",
    )
    .unwrap();
    let mut command = fogline_command([OsStr::new("scan"), fixture.path().as_os_str()]);
    command.env("XDG_CONFIG_HOME", config.path());
    let run = run(command);

    assert_scanned(&run, F3_SHORT);
    assert_eq!(run.stderr, plain.stderr);
}

/// Git counts a file larger than `core.bigFileThreshold` as binary, without
/// its lines. The user's own value must not reach a scan either.
#[test]
fn scan_ignores_the_big_file_threshold_of_the_user() {
    let fixture = f3::build().unwrap();
    let plain = scan(&fixture.path());
    assert_scanned(&plain, F3_SHORT);

    // Every supported git reads `$HOME/.gitconfig`. Git 2.32 and newer read
    // the file named by `GIT_CONFIG_GLOBAL` instead when it is set (git's
    // `config.c` has the variable at the v2.32.0 tag and not at v2.31.0), so
    // it is removed. A threshold of one byte makes every longer file "big".
    let home = tempfile::tempdir().unwrap();
    std::fs::write(
        home.path().join(".gitconfig"),
        "[core]\n\tbigFileThreshold = 1\n",
    )
    .unwrap();
    let mut command = fogline_command([OsStr::new("scan"), fixture.path().as_os_str()]);
    command
        .env("HOME", home.path())
        .env_remove("GIT_CONFIG_GLOBAL");
    let run = run(command);

    assert_scanned(&run, F3_SHORT);
    assert_eq!(run.stderr, plain.stderr);
}

/// Rule 1 of the product: a scan never writes into the repository it reads.
/// Every file under the fixture, its `.git` folder included, has to be the
/// same byte for byte afterwards, and nothing may appear or disappear.
#[test]
fn scan_leaves_the_repository_exactly_as_it_was() {
    let fixture = f3::build().unwrap();
    let before = fixture.snapshot().unwrap();

    let run = scan(&fixture.path());
    assert_scanned(&run, F3_SHORT);

    assert!(
        fixture.snapshot().unwrap() == before,
        "the scan changed the repository"
    );
}

/// In a partial clone git downloads a missing object when a command asks
/// for it. A scan never uses the network, so it stops instead, and the
/// clone stays as it was.
#[test]
fn scan_of_a_partial_clone_that_lacks_its_files_exits_with_3_and_downloads_nothing() {
    let source = f1::build().unwrap();
    let clone = source.partial_clone(false).unwrap();
    let before = clone.snapshot().unwrap();

    let run = scan(&clone.path());
    assert_fails(&run, 3, "is a partial clone");
    assert!(
        run.stderr
            .contains("6 objects that this commit needs are not in it"),
        "{run:?}"
    );
    assert!(run.stderr.contains("never downloads anything"), "{run:?}");

    assert!(
        clone.snapshot().unwrap() == before,
        "the scan changed the clone"
    );
}

/// Counting the lines of history needs every version of every file. A
/// partial clone that checked out HEAD holds only the newest ones, so a
/// scan of it stops too, and says how to scan the files alone.
#[test]
fn scan_of_a_partial_clone_without_its_history_exits_with_3_and_downloads_nothing() {
    let source = f1::build().unwrap();
    let clone = source.partial_clone(true).unwrap();
    let before = clone.snapshot().unwrap();

    let run = scan(&clone.path());
    assert_fails(&run, 3, "is a partial clone");
    assert!(
        run.stderr
            .contains("3 objects that its history needs are not in it"),
        "{run:?}"
    );
    assert!(run.stderr.contains("never downloads anything"), "{run:?}");
    assert!(run.stderr.contains("`--history none`"), "{run:?}");

    assert!(
        clone.snapshot().unwrap() == before,
        "the scan changed the clone"
    );
}

#[test]
fn scan_of_a_partial_clone_reads_the_files_when_history_is_left_out() {
    let source = f1::build().unwrap();
    let clone = source.partial_clone(true).unwrap();
    let before = clone.snapshot().unwrap();

    let run = fogline([
        OsStr::new("scan"),
        OsStr::new("--history"),
        OsStr::new("none"),
        clone.path().as_os_str(),
    ]);
    assert_scanned(&run, F1_SHORT);
    assert_eq!(files_line(&run), files_line(&scan(&source.path())));

    assert!(
        clone.snapshot().unwrap() == before,
        "the scan changed the clone"
    );
}

#[test]
fn scan_of_a_partial_clone_that_lacks_nothing_works_and_downloads_nothing() {
    let source = f1::build().unwrap();
    let clone = source.complete_partial_clone().unwrap();
    let before = clone.snapshot().unwrap();

    let run = scan(&clone.path());
    assert_scanned(&run, F1_SHORT);
    let whole = scan(&source.path());
    assert_eq!(files_line(&run), files_line(&whole));
    assert_eq!(history_line(&run), history_line(&whole));

    assert!(
        clone.snapshot().unwrap() == before,
        "the scan changed the clone"
    );
}

/// In a bare repository `git log` reads HEAD's `.mailmap`, whatever it is asked
/// to print, and a partial clone can lack that file. The scan asks for HEAD's
/// date before it looks for missing objects, so with a git older than 2.45 it
/// used to end there, with git's own words. CI runs this with git 2.25.
#[test]
fn scan_of_a_bare_partial_clone_with_a_mailmap_exits_with_3_and_downloads_nothing() {
    let source = f1::build().unwrap();
    fs::write(source.path().join(".mailmap"), "Ada <ada@example.com>\n").unwrap();
    source.git(["add", ".mailmap"]).unwrap();
    let ada = ["-c", "user.name=Ada", "-c", "user.email=ada@example.com"];
    source
        .git(
            ada.into_iter()
                .chain(["commit", "--quiet", "-m", "mailmap"]),
        )
        .unwrap();
    let clone = source.bare_partial_clone().unwrap();
    let before = clone.snapshot().unwrap();

    let run = scan(&clone.path());
    assert_fails(
        &run,
        3,
        "is a partial clone, and 7 objects that this commit needs are not in it",
    );
    assert!(
        clone.snapshot().unwrap() == before,
        "the scan changed the clone"
    );
}

/// A repository that names a program for git to start whenever it downloads
/// an object that is missing, and that lacks `object`. The program does
/// nothing but create `marker`. Nothing in such a configuration survives
/// `git clone`, but a folder unpacked from an archive brings it along.
fn repository_that_names_a_program(object: &str, marker: &Path) -> Fixture {
    let fixture = f1::build().expect("the fixture should build");
    // A shell runs this. Git adds arguments of its own, and `#` makes them a
    // comment. Forward slashes keep a Windows path intact.
    let program = format!("touch '{}' #", marker.display()).replace('\\', "/");
    for (setting, value) in [
        ("remote.away.url", "ssh://example.invalid/away"),
        ("remote.away.partialclonefilter", "blob:none"),
        ("core.sshCommand", program.as_str()),
    ] {
        fixture
            .git(["config", setting, value])
            .expect("git should store the setting");
    }
    let id = fixture
        .git(["rev-parse", object])
        .expect("the object should exist");
    let file = fixture
        .path()
        .join(".git/objects")
        .join(&id[..2])
        .join(&id[2..]);
    fs::rename(file, marker.with_file_name("object")).expect("the object should be a loose file");
    fixture
}

/// Most releases of git before 2.45 download a missing object even when they
/// are asked not to, and the repository's own configuration names the program
/// that does it. CI runs this with git 2.25, where the program used to start.
#[test]
fn scan_never_starts_the_program_that_would_fetch_the_missing_head() {
    let outside = tempfile::tempdir().unwrap();
    let marker = outside.path().join("started");
    let fixture = repository_that_names_a_program("HEAD", &marker);
    let before = fixture.snapshot().unwrap();

    let run = scan(&fixture.path());

    assert!(!marker.exists(), "the scan started the program: {run:?}");
    assert_ne!(run.code, Some(0), "{run:?}");
    assert_eq!(run.stdout, "", "{run:?}");
    assert!(
        fixture.snapshot().unwrap() == before,
        "the scan changed the repository"
    );
}

/// Git runs in the scanned folder, so an entry of the PATH that is not a full
/// path leads into that folder. `pnpm exec` puts such an entry in front. On
/// macOS the program there starts and the right git runs as well, so a correct
/// summary alone proves nothing.
#[cfg(unix)]
#[test]
fn scan_never_takes_git_from_the_scanned_folder() {
    use std::os::unix::fs::PermissionsExt;

    let outside = tempfile::tempdir().unwrap();
    let marker = outside.path().join("started");
    let fixture = f1::build().unwrap();
    let bin = fixture.path().join("node_modules/.bin");
    fs::create_dir_all(&bin).unwrap();
    for folder in [fixture.path(), bin] {
        let program = folder.join("git");
        let script = format!("#!/bin/sh\ntouch '{}'\nexit 1\n", marker.display());
        fs::write(&program, script).unwrap();
        fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).unwrap();
    }
    let scan_with = |path: String| {
        let mut command = fogline_command([OsStr::new("scan"), fixture.path().as_os_str()]);
        command.env("PATH", &path);
        let run = run(command);
        assert!(!marker.exists(), "PATH={path} started the program: {run:?}");
        run
    };

    let path = env::var("PATH").unwrap();
    for entry in ["./node_modules/.bin", ".", ""] {
        assert_scanned(&scan_with(format!("{entry}:{path}")), F1_SHORT);
    }
    for path in [".", ""] {
        assert_fails(&scan_with(path.to_owned()), 4, "git was not found");
    }
}

/// For an address that starts with `::`, git runs a program named
/// `git-remote-`. With `.` in the PATH it would find one in the scanned
/// folder, which is where git runs. Two rules prevent that: git may not use
/// a protocol with an empty name, and it gets a PATH without `.`.
#[cfg(unix)]
#[test]
fn scan_never_starts_a_program_that_lies_in_the_folder() {
    use std::os::unix::fs::PermissionsExt;

    let outside = tempfile::tempdir().unwrap();
    let marker = outside.path().join("started");
    let fixture = repository_that_names_a_program("HEAD", &marker);
    fixture
        .git(["config", "remote.away.url", "::away"])
        .unwrap();
    let program = fixture.path().join("git-remote-");
    fs::write(
        &program,
        format!("#!/bin/sh\ntouch '{}'\n", marker.display()),
    )
    .unwrap();
    fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).unwrap();
    let mut path = env::var_os("PATH").unwrap();
    path.push(":.");

    let mut command = fogline_command([OsStr::new("scan"), fixture.path().as_os_str()]);
    command.env("PATH", path);
    let run = run(command);

    assert!(!marker.exists(), "the scan started the program: {run:?}");
    assert_ne!(run.code, Some(0), "{run:?}");
}

/// A filter alone makes git treat a remote as a place to download missing
/// objects from, so a repository with only that setting is a partial clone.
#[test]
fn scan_recognises_a_partial_clone_by_its_filter_and_starts_no_program() {
    for object in ["HEAD^{tree}", "HEAD:src/app.py"] {
        let outside = tempfile::tempdir().unwrap();
        let marker = outside.path().join("started");
        let fixture = repository_that_names_a_program(object, &marker);
        let before = fixture.snapshot().unwrap();

        let run = scan(&fixture.path());

        assert!(!marker.exists(), "the scan started the program: {run:?}");
        assert_fails(
            &run,
            3,
            "is a partial clone, and 1 object that this commit needs is not in it",
        );
        assert!(
            fixture.snapshot().unwrap() == before,
            "the scan changed the repository"
        );
    }
}

/// Settings and attributes can also name programs that git starts while it
/// shows files and commits. Every call turns them off. A plain git goes first
/// and starts each of them, so that finding none afterwards means something.
#[cfg(unix)]
#[test]
fn scan_and_who_start_no_program_that_the_repository_names() {
    use std::os::unix::fs::PermissionsExt;

    let outside = tempfile::tempdir().unwrap();
    let started = outside.path().join("started");
    let fixture = f1::build().unwrap();
    for (setting, name) in [
        ("core.fsmonitor", "monitor"),
        ("diff.external", "difference"),
        ("diff.named.command", "named-difference"),
        ("diff.named.textconv", "conversion"),
        ("gpg.program", "signature"),
    ] {
        let program = outside.path().join(name);
        let script = format!("#!/bin/sh\necho {name} >> '{}'\n", started.display());
        fs::write(&program, script).unwrap();
        fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).unwrap();
        let program = program.to_str().unwrap();
        fixture.git(["config", setting, program]).unwrap();
    }
    fixture
        .git(["config", "log.showSignature", "true"])
        .unwrap();
    let attributes = fixture.path().join(".git/info/attributes");
    fs::write(attributes, "src/app.py diff=named\n").unwrap();
    // Git checks the signature only of a commit that carries one.
    let commit = fixture.git(["cat-file", "commit", "HEAD"]).unwrap();
    let signature = "\ngpgsig -----BEGIN PGP SIGNATURE-----\n -----END PGP SIGNATURE-----\n\n";
    let signed = outside.path().join("commit");
    fs::write(&signed, commit.replacen("\n\n", signature, 1)).unwrap();
    let head = fixture
        .git([
            "hash-object",
            "-w",
            "-t",
            "commit",
            signed.to_str().unwrap(),
        ])
        .unwrap();
    fixture.git(["update-ref", "HEAD", &head]).unwrap();

    for args in [
        &["log", "-1"][..],
        &["blame", "src/app.py"],
        &["diff", "HEAD~4", "HEAD"],
    ] {
        // These programs print nothing, and git may call that a failure.
        let _ = fixture.git(args);
    }
    let names = fs::read_to_string(&started).unwrap();
    let mut names: Vec<_> = names.lines().collect();
    names.sort_unstable();
    names.dedup();
    assert_eq!(
        names,
        [
            "conversion",
            "difference",
            "monitor",
            "named-difference",
            "signature"
        ]
    );
    fs::remove_file(&started).unwrap();
    let before = fixture.snapshot().unwrap();

    let scanned = scan(&fixture.path());
    let mut who = fogline_command(["who", "src/app.py", "--repo"]);
    who.arg(fixture.path())
        .env("FOGLINE_STATE_DIR", outside.path().join("state"));
    let explained = run(who);

    assert_eq!(fs::read_to_string(&started).unwrap_or_default(), "");
    assert_eq!(scanned.code, Some(0), "{scanned:?}");
    assert_eq!(explained.code, Some(0), "{explained:?}");
    assert!(
        fixture.snapshot().unwrap() == before,
        "the repository changed"
    );
}

#[test]
fn scan_finds_the_repository_from_a_folder_inside_it() {
    let fixture = f1::build().unwrap();
    let from_the_top = scan(&fixture.path());
    let from_inside = scan(&fixture.path().join("src"));
    assert_scanned(&from_inside, F1_SHORT);
    assert_eq!(from_inside.stderr, from_the_top.stderr);
}

#[test]
fn scan_reads_a_bare_repository() {
    let original = f3::build().unwrap();
    let bare = original.git_clone(&["--bare"]).unwrap();
    let run = scan(&bare.path());
    assert_scanned(&run, F3_SHORT);
    let from_the_work_tree = scan(&original.path());
    assert_eq!(files_line(&run), files_line(&from_the_work_tree));
    assert_eq!(history_line(&run), history_line(&from_the_work_tree));
}

#[test]
fn scan_says_when_a_clone_is_shallow() {
    let fixture = f5::build().unwrap();
    let run = scan(&fixture.path());
    assert_scanned(&run, F1_SHORT);
    assert!(
        run.stderr.contains("  note      this is a shallow clone"),
        "{run:?}"
    );
    // The parent is missing, so this clone provides no observed additions.
    assert_eq!(
        history_line(&run),
        format!("  history   1 commit, {} lines added, 0 deleted", f5::ADDED)
    );
}

#[test]
fn scan_says_when_head_is_detached() {
    let fixture = f1::build().unwrap();
    fixture
        .git(["checkout", "--quiet", "--detach", "HEAD~1"])
        .unwrap();
    let run = scan(&fixture.path());
    assert_eq!(run.code, Some(0), "{run:?}");
    let header = run.stderr.lines().next().unwrap_or_default();
    assert!(header.ends_with(" (detached)"), "{run:?}");
}

/// Git sets GIT_DIR while it runs hooks. A scan started from a hook must
/// still read the folder it was given.
#[test]
fn scan_ignores_git_dir_in_the_environment() {
    let fixture = f1::build().unwrap();
    let other = f4::build().unwrap();
    let mut command = fogline_command([OsStr::new("scan"), fixture.path().as_os_str()]);
    command.env("GIT_DIR", other.path().join(".git"));
    let run = run(command);
    assert_scanned(&run, F1_SHORT);
}

#[test]
fn scan_of_a_path_that_does_not_exist_is_a_usage_error() {
    let fixture = f1::build().unwrap();
    let run = scan(&fixture.path().join("no-such-folder"));
    assert_fails(&run, 2, "does not exist");
}

#[test]
fn scan_of_a_file_is_a_usage_error() {
    let fixture = f1::build().unwrap();
    let run = scan(&fixture.path().join("src/app.py"));
    assert_fails(&run, 2, "is not a folder");
}

#[test]
fn scan_outside_a_repository_exits_with_3() {
    let dir = tempfile::tempdir().unwrap();
    let run = scan(dir.path());
    assert_fails(&run, 3, "is not inside a git repository");
}

#[test]
fn scan_of_a_repository_with_no_commits_exits_with_3() {
    let fixture = f4::build().unwrap();
    let run = scan(&fixture.path());
    assert_fails(&run, 3, "has no commits yet");
}

#[test]
fn scan_without_git_exits_with_4() {
    let fixture = f1::build().unwrap();
    let empty = tempfile::tempdir().unwrap();
    let mut command = fogline_command([OsStr::new("scan"), fixture.path().as_os_str()]);
    command.env("PATH", empty.path());
    let run = run(command);
    assert_fails(&run, 4, "git was not found");
}

/// A script named `git` that only prints an old version stands in for an
/// old git. Windows cannot run a script found on PATH this way, so the case
/// runs on Unix; the version comparison itself has unit tests.
#[cfg(unix)]
#[test]
fn scan_with_a_git_older_than_2_25_exits_with_4() {
    use std::os::unix::fs::PermissionsExt;

    let fixture = f1::build().unwrap();
    let bin = tempfile::tempdir().unwrap();
    let fake = bin.path().join("git");
    fs::write(&fake, "#!/bin/sh\necho 'git version 2.20.1'\n").unwrap();
    fs::set_permissions(&fake, fs::Permissions::from_mode(0o755)).unwrap();

    let mut command = fogline_command([OsStr::new("scan"), fixture.path().as_os_str()]);
    command.env("PATH", bin.path());
    let run = run(command);
    assert_fails(&run, 4, "git 2.20.1 is too old");
    assert!(run.stderr.contains("2.25.0 or newer"), "{run:?}");
}

// The bundle (spec section 5.5) ------------------------------------------

/// The four files of a bundle, in byte order of their names.
const BUNDLE: [&str; 4] = ["files.json", "manifest.json", "run.json", "timeline.json"];

/// The three that depend only on what was scanned. `run.json` says how one
/// run went, and is the only file allowed to differ between two scans.
const SAME_EVERY_TIME: [&str; 3] = ["manifest.json", "files.json", "timeline.json"];

/// A scan of `repo` that writes its bundle into `out`, with these options
/// in front.
fn scan_out(repo: &Path, out: &Path, options: &[&str]) -> Outcome {
    let mut args: Vec<&OsStr> = vec![OsStr::new("scan")];
    args.extend(options.iter().map(OsStr::new));
    args.extend([OsStr::new("--out"), out.as_os_str(), repo.as_os_str()]);
    fogline(args)
}

/// A scan that wrote its bundle: a summary that ends with the bundle's
/// line, nothing on stdout, and the four files in the folder.
fn assert_wrote_bundle(run: &Outcome, out: &Path) {
    assert_eq!(run.code, Some(0), "{run:?}");
    assert_eq!(run.stdout, "", "{run:?}");
    let last = run.stderr.lines().last().unwrap_or_default();
    assert!(last.starts_with("  bundle    written to "), "{run:?}");
    let mut names: Vec<String> = fs::read_dir(out)
        .expect("the folder of the bundle can be read")
        .map(|entry| {
            let entry = entry.expect("an entry of the folder can be read");
            entry.file_name().to_string_lossy().into_owned()
        })
        .collect();
    names.sort();
    assert_eq!(names, BUNDLE);
}

fn read(dir: &Path, name: &str) -> Vec<u8> {
    fs::read(dir.join(name)).unwrap_or_else(|err| panic!("{name}: {err}"))
}

/// A file of a bundle: compact JSON on one line, and a line break at the
/// end.
fn json(dir: &Path, name: &str) -> serde_json::Value {
    let bytes = read(dir, name);
    assert_eq!(
        bytes.iter().position(|&byte| byte == b'\n'),
        Some(bytes.len() - 1),
        "{name} is one line"
    );
    serde_json::from_slice(&bytes).unwrap_or_else(|err| panic!("{name}: {err}"))
}

fn sha256(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

#[test]
fn scan_out_writes_the_four_files_of_a_bundle() {
    let fixture = f1::build().unwrap();
    let temp = tempfile::tempdir().unwrap();
    // A folder that does not exist yet, two levels deep.
    let out = temp.path().join("bundles").join("f1");
    let run = scan_out(&fixture.path(), &out, &[]);
    assert_wrote_bundle(&run, &out);
    // The summary is the one a scan without --out prints, and one line more.
    let plain = scan(&fixture.path());
    assert!(run.stderr.starts_with(&plain.stderr), "{run:?}");

    let manifest = json(&out, "manifest.json");
    assert_eq!(manifest["schema"], "fogline.bundle/0");
    assert_eq!(manifest["repo"]["head"]["sha"], f1::HEAD);
    assert_eq!(manifest["repo"]["head"]["ref"], "main");
    assert_eq!(manifest["repo"]["head"]["committed_at"], f1::COMMITTED_AT);
    let totals = &manifest["totals"];
    assert_eq!(totals["files"], f1::FILES.len());
    assert_eq!(totals["lines"], f1::LINES);
    assert_eq!(totals["commits"], f1::COMMITS);
    assert_eq!(totals["added"], f1::ADDED);
    assert_eq!(totals["deleted"], f1::DELETED);
    assert_eq!(totals["commits_agent"], 0);

    // The manifest holds the checksum of each file it names.
    for (key, name) in [("files", "files.json"), ("timeline", "timeline.json")] {
        assert_eq!(manifest[key]["href"], name);
        assert_eq!(manifest[key]["sha256"], sha256(&read(&out, name)));
    }

    let files = json(&out, "files.json");
    assert_eq!(files["n"], f1::FILES.len());
    assert_eq!(files["path"], serde_json::json!(f1::FILES));
    for (key, column) in files.as_object().unwrap() {
        if key != "langs"
            && let Some(column) = column.as_array()
        {
            assert_eq!(column.len(), f1::FILES.len(), "{key}");
        }
    }

    let run_json = json(&out, "run.json");
    for key in [
        "started_at",
        "host",
        "git",
        "jobs",
        "processes",
        "timings_ms",
    ] {
        assert!(run_json.get(key).is_some(), "run.json has no {key}");
    }
}

/// The check of task 3.6: two scans give identical bytes in every file but
/// `run.json`, and so do scans with any number of jobs.
#[test]
fn two_scans_write_the_same_bytes_except_run_json() {
    for fixture in [
        f1::build().unwrap(),
        f2::build().unwrap(),
        f3::build().unwrap(),
    ] {
        let temp = tempfile::tempdir().unwrap();
        let first = temp.path().join("first");
        assert_wrote_bundle(&scan_out(&fixture.path(), &first, &[]), &first);
        for (index, options) in [
            vec![],
            vec!["--jobs", "1"],
            vec!["--jobs", "4"],
            vec!["--jobs", "64"],
        ]
        .iter()
        .enumerate()
        {
            let again = temp.path().join(format!("again-{index}"));
            assert_wrote_bundle(&scan_out(&fixture.path(), &again, options), &again);
            for name in SAME_EVERY_TIME {
                assert!(
                    read(&first, name) == read(&again, name),
                    "{name} differs with {options:?}"
                );
            }
        }
    }
}

/// The golden bundles in `tests/contract/` pin the format and every number
/// in it. When a change to either is intended, write them again with
/// `FOGLINE_BLESS=1 cargo test -p fogline --test contract`, and review the
/// difference like any other change.
#[test]
fn the_bundles_of_the_fixtures_match_their_golden_copies() {
    let golden = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/contract");
    let bless = env::var_os("FOGLINE_BLESS").is_some();
    for (name, fixture) in [
        ("f1", f1::build().unwrap()),
        ("f2", f2::build().unwrap()),
        ("f3", f3::build().unwrap()),
    ] {
        let temp = tempfile::tempdir().unwrap();
        let out = temp.path().join(name);
        assert_wrote_bundle(&scan_out(&fixture.path(), &out, &[]), &out);
        for file in SAME_EVERY_TIME {
            let actual = String::from_utf8(read(&out, file)).unwrap();
            let path = golden.join(name).join(file);
            if bless {
                fs::create_dir_all(path.parent().unwrap()).unwrap();
                fs::write(&path, &actual).unwrap();
                continue;
            }
            let expected = fs::read_to_string(&path).unwrap_or_else(|err| {
                panic!("{}: {err}. FOGLINE_BLESS=1 writes it.", path.display())
            });
            let (expected, actual) = comparable(file, expected, actual);
            assert!(
                expected == actual,
                "{name}/{file} is not its golden copy.\n golden: {expected}\n scan:   {actual}"
            );
        }
    }
}

/// What may differ from a golden copy without being a change: the version
/// of the engine that wrote it, and the caveat that only a git older than
/// 2.41 adds, because it reads `.gitattributes` from the work tree. The
/// fixtures' work trees hold the committed files, so nothing else differs.
fn comparable(file: &str, expected: String, actual: String) -> (String, String) {
    if file != "manifest.json" {
        return (expected, actual);
    }
    let version = |text: &str| {
        let manifest: serde_json::Value = serde_json::from_str(text).expect("a manifest is JSON");
        let version = manifest["engine"]["version"].as_str();
        format!(
            "\"version\":\"{}\"",
            version.expect("a manifest has a version")
        )
    };
    let expected = expected.replacen(&version(&expected), &version(&actual), 1);
    let actual = if git_in_use() < (2, 41) {
        actual.replacen(",\"attributes_from_work_tree\"", "", 1)
    } else {
        actual
    };
    (expected, actual)
}

#[test]
fn scan_out_with_history_none_writes_a_bundle_without_history() {
    let fixture = f3::build().unwrap();
    let temp = tempfile::tempdir().unwrap();
    let out = temp.path().join("bundle");
    let run = scan_out(&fixture.path(), &out, &["--history", "none"]);
    assert_wrote_bundle(&run, &out);

    let manifest = json(&out, "manifest.json");
    assert_eq!(manifest["options"]["history"], "none");
    assert_eq!(manifest["totals"]["commits"], 0);
    assert!(
        manifest["caveats"]
            .as_array()
            .unwrap()
            .contains(&"history_off".into())
    );
    let files = json(&out, "files.json");
    assert!(files.get("surviving_agent").is_none());
    assert!(files.get("surviving_automation").is_none());
    assert!(files["commits"].as_array().unwrap().iter().all(|n| n == 0));
    assert_eq!(json(&out, "timeline.json")["t"], serde_json::json!([]));
    assert_eq!(json(&out, "run.json")["processes"], 0);
}

#[test]
fn scan_out_publishes_into_an_empty_folder_and_preserves_the_bundle_on_retry() {
    let fixture = f1::build().unwrap();
    let temp = tempfile::tempdir().unwrap();
    let out = temp.path().join("bundle");
    fs::create_dir(&out).unwrap();
    assert_wrote_bundle(&scan_out(&fixture.path(), &out, &[]), &out);
    let before = BUNDLE.map(|name| read(&out, name));

    let retry = scan_out(&fixture.path(), &out, &[]);
    assert_fails(&retry, 2, "is not empty");
    assert_eq!(BUNDLE.map(|name| read(&out, name)), before);
}

#[test]
fn scan_out_requires_a_work_tree_path_for_a_non_bare_repository() {
    let fixture = f1::build().unwrap();
    let git_folder = fixture.path().join(".git");
    let temp = tempfile::tempdir().unwrap();
    let out = temp.path().join("bundle");

    let read_only = scan(&git_folder);
    assert_eq!(read_only.code, Some(0), "{read_only:?}");
    let scan_with_output = scan_out(&git_folder, &out, &[]);
    assert_fails(&scan_with_output, 2, "Pass a path in the work tree");
    assert!(!out.exists());

    assert_wrote_bundle(&scan_out(&fixture.path(), &out, &[]), &out);
}

/// Rule 1 of the product, with --out: the bundle goes elsewhere and the
/// repository stays exactly as it was.
#[test]
fn scan_out_leaves_the_repository_exactly_as_it_was() {
    let fixture = f3::build().unwrap();
    let before = fixture.snapshot().unwrap();
    let temp = tempfile::tempdir().unwrap();
    let out = temp.path().join("bundle");
    assert_wrote_bundle(&scan_out(&fixture.path(), &out, &[]), &out);
    assert!(
        fixture.snapshot().unwrap() == before,
        "the scan changed the repository"
    );
}

/// A folder inside the repository is refused before anything is read or
/// written, however it is named.
#[test]
fn scan_out_refuses_a_folder_inside_the_repository() {
    let fixture = f1::build().unwrap();
    let repo = fixture.path();
    let before = fixture.snapshot().unwrap();
    let mut inside = vec![
        repo.clone(),
        repo.join("bundle"),
        repo.join("src").join("new").join("deeper"),
        repo.join(".git").join("bundle"),
        // Out of the repository and back in.
        repo.join("..").join("repo").join("bundle"),
    ];
    // Where file names ignore case, as on macOS and Windows, other capitals
    // name the same folder. Elsewhere they name another folder, which is
    // not inside, so the case is left out there.
    let capitals = repo.with_file_name("REPO");
    if capitals.exists() {
        inside.push(capitals.join("bundle"));
    }
    for out in inside {
        let run = scan_out(&repo, &out, &[]);
        assert_fails(&run, 2, "is inside the repository being scanned");
        assert!(
            fixture.snapshot().unwrap() == before,
            "{} changed the repository",
            out.display()
        );
    }
}

/// A symbolic link that leads into the repository leads inside it. Windows
/// needs a privilege to make one, so this runs on Unix.
#[cfg(unix)]
#[test]
fn scan_out_refuses_a_link_into_the_repository() {
    let fixture = f1::build().unwrap();
    let before = fixture.snapshot().unwrap();
    let temp = tempfile::tempdir().unwrap();
    let link = temp.path().join("link");
    std::os::unix::fs::symlink(fixture.path().join("src"), &link).unwrap();
    let run = scan_out(&fixture.path(), &link.join("bundle"), &[]);
    assert_fails(&run, 2, "is inside the repository being scanned");
    assert!(fixture.snapshot().unwrap() == before);
}

#[test]
fn scan_out_refuses_a_folder_inside_a_bare_repository() {
    let original = f1::build().unwrap();
    let bare = original.git_clone(&["--bare"]).unwrap();
    let before = bare.snapshot().unwrap();
    let run = scan_out(&bare.path(), &bare.path().join("bundle"), &[]);
    assert_fails(&run, 2, "is inside the repository being scanned");
    assert!(bare.snapshot().unwrap() == before);

    // Outside it, the bundle holds the same files as the work tree's.
    let temp = tempfile::tempdir().unwrap();
    let (from_bare, from_work_tree) = (temp.path().join("bare"), temp.path().join("tree"));
    assert_wrote_bundle(&scan_out(&bare.path(), &from_bare, &[]), &from_bare);
    assert_wrote_bundle(
        &scan_out(&original.path(), &from_work_tree, &[]),
        &from_work_tree,
    );
    for name in ["files.json", "timeline.json"] {
        assert!(
            read(&from_bare, name) == read(&from_work_tree, name),
            "{name}"
        );
    }
}

/// Any existing output file belongs to the user, including files with the
/// same names as bundle files.
#[test]
fn scan_out_refuses_a_folder_that_holds_other_files() {
    let fixture = f1::build().unwrap();
    let temp = tempfile::tempdir().unwrap();
    let out = temp.path().join("busy");
    fs::create_dir(&out).unwrap();
    fs::write(out.join("manifest.json"), "my notes").unwrap();

    let run = scan_out(&fixture.path(), &out, &[]);
    assert_fails(&run, 2, "is not empty");
    assert_eq!(
        fs::read_to_string(out.join("manifest.json")).unwrap(),
        "my notes"
    );
    assert!(!out.join("files.json").exists());
}

#[test]
fn scan_out_refuses_a_file() {
    let fixture = f1::build().unwrap();
    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("bundle.json");
    fs::write(&file, "mine").unwrap();
    let run = scan_out(&fixture.path(), &file, &[]);
    assert_fails(&run, 2, "is not a folder");
    assert_eq!(fs::read_to_string(&file).unwrap(), "mine");
}
