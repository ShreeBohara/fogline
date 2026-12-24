//! Developer commands for this repository. Run `cargo xtask` to list them.
//!
//! They live in Rust, not in shell scripts, so they behave the same on
//! macOS, Linux and Windows.

mod bench;
mod bench_e2e;
mod schema;

use std::env;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode, Stdio};

const USAGE: &str = "\
Usage: cargo xtask <command>

Commands:
  ci [--skip-viewer]   Run the checks CI runs: formatting, lints and tests for
                       the Rust workspace, then the checks that need Node:
                       the viewer, the npm launcher and the npm packaging.
                       --skip-viewer leaves out everything that needs Node.
  schema [--check]    Generate the bundle schemas and viewer types, or check
                       that their committed copies match.
  synth --files N --seed N --out DIR
                       Generate 5000, 50000 or 200000 files in a new directory.
  bench scan          Measure the release scan on the pinned corpus.
  bench e2e          Exercise and time the embedded viewer (Chromium by default).
";

fn main() -> ExitCode {
    let args: Vec<String> = env::args().skip(1).collect();
    let outcome = match args.split_first() {
        None => Err(format!("no command given\n\n{USAGE}")),
        Some((command, rest)) => match command.as_str() {
            "ci" => ci(rest),
            "schema" => workspace_root().and_then(|root| schema::run(&root, rest)),
            "bench" if rest.first().is_some_and(|name| name == "e2e") => {
                workspace_root().and_then(|root| bench_e2e::run(&root, &rest[1..]))
            }
            "bench" => bench::run(rest),
            "synth" => synth(rest),
            "help" | "--help" | "-h" => {
                print!("{USAGE}");
                Ok(())
            }
            other => Err(format!("unknown command `{other}`\n\n{USAGE}")),
        },
    };
    match outcome {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("xtask: {message}");
            ExitCode::FAILURE
        }
    }
}

fn synth(args: &[String]) -> Result<(), String> {
    let mut command = Command::new("node");
    command
        .arg(workspace_root()?.join("scripts/synth.mjs"))
        .args(args);
    step("synthetic renderer bundle", command)
}
fn cargo_program() -> OsString {
    env::var_os("CARGO").unwrap_or_else(|| OsString::from("cargo"))
}
fn ci(args: &[String]) -> Result<(), String> {
    let skip_viewer = match args {
        [] => false,
        [flag] if flag == "--skip-viewer" => true,
        _ => return Err(format!("`ci` accepts only --skip-viewer\n\n{USAGE}")),
    };
    let root = workspace_root()?;

    // Cargo sets CARGO for the commands it runs, so the same toolchain that
    // is running xtask runs the checks.
    let cargo_program = cargo_program();
    let cargo = |args: &[&str]| {
        let mut command = Command::new(&cargo_program);
        command.args(args).current_dir(&root);
        command
    };

    step("format", cargo(&["fmt", "--all", "--", "--check"]))?;
    step(
        "lint",
        cargo(&[
            "clippy",
            "--workspace",
            "--all-targets",
            "--locked",
            "--",
            "-D",
            "warnings",
        ]),
    )?;
    if succeeds(cargo(&["nextest", "--version"])) {
        step(
            "test",
            cargo(&["nextest", "run", "--workspace", "--locked"]),
        )?;
    } else {
        step("test", cargo(&["test", "--workspace", "--locked"]))?;
    }

    println!("\n==> bundle schemas and viewer types");
    schema::check(&root)?;

    if skip_viewer {
        println!("\n==> checks that need Node skipped");
        return Ok(());
    }

    let pnpm_program = if cfg!(windows) { "pnpm.cmd" } else { "pnpm" };
    let pnpm = |args: &[&str]| {
        let mut command = Command::new(pnpm_program);
        command.args(args).current_dir(&root);
        command
    };
    if !succeeds(pnpm(&["--version"])) {
        return Err(
            "pnpm was not found. Install Node 26 and pnpm, or rerun with --skip-viewer.".to_owned(),
        );
    }
    step("viewer: install", pnpm(&["install", "--frozen-lockfile"]))?;
    step("viewer: lint", pnpm(&["run", "lint"]))?;
    let viewer = |script: &'static str| pnpm(&["--filter", "@kenmap/viewer", "run", script]);
    step("viewer: type check", viewer("typecheck"))?;
    step("viewer: test", viewer("test"))?;
    step("viewer: build", viewer("build"))?;

    // The npm packaging needs Node and nothing else: the launcher and the
    // scripts have no dependencies.
    let node = |args: &[&str]| {
        let mut command = Command::new("node");
        command.args(args).current_dir(&root);
        command
    };
    step(
        "synthetic bundle tests",
        node(&["--test", "scripts/synth.test.mjs"]),
    )?;
    step(
        "launcher: test",
        node(&["--test", "npm/kenmap/test/launcher.test.js"]),
    )?;
    step(
        "packaging: test",
        node(&["--test", "scripts/npm-pack.test.mjs"]),
    )?;

    let mut browsers = vec![
        "--filter",
        "@kenmap/viewer",
        "exec",
        "playwright",
        "install",
        "firefox",
        "webkit",
    ];
    if env::var_os("KENMAP_CHROME").is_none() {
        browsers.push("chromium");
    }
    step("viewer: install browsers", pnpm(&browsers))?;
    step(
        "viewer: cross-browser interactions and screenshots",
        node(&["packages/viewer/test/browser.mjs", "tests/contract/f2"]),
    )?;
    step(
        "viewer: the new map in three browsers",
        node(&["packages/viewer/test/land/browser.mjs"]),
    )?;

    // The same smoke test CI runs on five platforms, here for this one: the
    // release binary, packed, installed from tarballs and run through npx.
    // It asks the npm registry about the other four platform packages.
    let binary = bench::build_release(&root, true)?;
    let binary = binary
        .to_str()
        .ok_or_else(|| format!("the path {} is not valid UTF-8", binary.display()))?;
    step(
        "viewer: embedded Chromium smoke",
        node(&["bench/e2e/run.mjs", "--bin", binary, "--runs", "2"]),
    )?;
    step(
        "viewer: serve and export",
        node(&["scripts/map-smoke.mjs", binary]),
    )?;
    // A stand-in plays Docker here, so this needs no grader image.
    if cfg!(unix) {
        step(
            "exercises: closing one stops its test",
            node(&["packages/viewer/test/drill-cancel.mjs", binary]),
        )?;
    }
    // This is explicit because preparing a fresh grader downloads an image.
    // The hosted viewer job always runs the same checks on Linux.
    if env::var_os("KENMAP_CI_GRADER").as_deref() == Some(std::ffi::OsStr::new("1")) {
        let mut setup = Command::new(binary);
        setup.arg("drill-setup").current_dir(&root);
        step("exercises: build the local grader", setup)?;
        for (kind, target, name) in [
            ("--bin", "kenmap", "container_reports_its_isolation"),
            ("--bin", "kenmap", "real_jest_grading"),
            ("--bin", "kenmap", "real_repair_grading"),
            ("--bin", "kenmap", "real_wrapper_grading"),
            ("--bin", "kenmap", "real_constructor_prediction"),
            ("--test", "coverage", "quitting_a_real_exercise"),
        ] {
            step(
                name,
                cargo(&[
                    "test",
                    "--locked",
                    "-p",
                    "kenmap",
                    kind,
                    target,
                    name,
                    "--",
                    "--ignored",
                ]),
            )?;
        }
        step(
            "exercises: live viewer grade and restart",
            node(&[
                "packages/viewer/test/drill-live.mjs",
                binary,
                ".",
                "target/drill-viewer.json",
                "viewer",
            ]),
        )?;
    }
    if cfg!(unix) {
        step(
            "gallery: protected repositories and concurrent output",
            node(&["--test", "bench/showcase/output.test.mjs"]),
        )?;
        let mut comparison = Command::new("python3");
        comparison
            .arg("bench/compare/test.py")
            .env("KENMAP_BIN", binary)
            .current_dir(&root);
        step(
            "comparison: pinned trees and source-free export",
            comparison,
        )?;
    }
    step(
        "packaging: smoke",
        node(&["scripts/pack-smoke.mjs", binary]),
    )
}

/// Runs one named step, letting its output through.
fn step(name: &str, mut command: Command) -> Result<(), String> {
    println!("\n==> {name}");
    let status = command
        .status()
        .map_err(|err| format!("could not start {:?}: {err}", command.get_program()))?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("{name} failed"))
    }
}

/// Runs a command silently and reports whether it worked.
fn succeeds(mut command: Command) -> bool {
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|status| status.success())
}

fn workspace_root() -> Result<PathBuf, String> {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .map(Path::to_path_buf)
        .ok_or_else(|| "the xtask crate has no parent directory".to_owned())
}
