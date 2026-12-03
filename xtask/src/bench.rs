//! Warm-cache wall-clock measurements of the release CLI.

use std::env;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::time::Instant;

use fogline_core::{git, repo};
use serde_json::Value;

use crate::{cargo_program, workspace_root};

const CORPUS: &str = include_str!("../../bench/corpus.toml");
const SAMPLES: usize = 5;
pub const USAGE: &str = "\
Usage: cargo xtask bench scan [--corpus-dir DIR] [REPOSITORY]

Benchmarks the release scan on local copies pinned in bench/corpus.toml.
DIR defaults to bench/repos. Omit REPOSITORY to run the whole corpus. See
bench/README.md for local setup.
";

pub fn run(args: &[String]) -> Result<(), String> {
    let mut args = args.iter().map(String::as_str);
    match args.next() {
        Some("scan") => {}
        None | Some("--help" | "-h") => {
            print!("{USAGE}");
            return Ok(());
        }
        _ => return Err(USAGE.to_owned()),
    }
    let root = workspace_root()?;
    let mut directory = None;
    let mut selected = None;
    while let Some(arg) = args.next() {
        match arg {
            "--help" | "-h" => {
                print!("{USAGE}");
                return Ok(());
            }
            "--corpus-dir" if directory.is_none() => {
                directory = Some(PathBuf::from(args.next().ok_or(USAGE)?));
            }
            name if !name.starts_with('-') && selected.is_none() => selected = Some(name),
            _ => return Err(USAGE.to_owned()),
        }
    }
    let directory = directory.unwrap_or_else(|| root.join("bench/repos"));
    let corpus = pins()?;
    if let Some(name) = selected
        && !corpus.iter().any(|(key, _)| *key == name)
    {
        let names = corpus.iter().map(|(key, _)| *key).collect::<Vec<_>>();
        return Err(format!(
            "unknown corpus repository {name:?}; choose {}",
            names.join(", ")
        ));
    }
    let repositories = corpus
        .into_iter()
        .filter(|(name, _)| selected.is_none_or(|key| key == *name))
        .map(|(name, sha)| {
            let path = directory.join(name);
            check_repository(&path, sha)?;
            Ok((name, sha, path))
        })
        .collect::<Result<Vec<_>, String>>()?;

    let binary = build_release(&root, false)?;
    let version = git::detect_version().map_err(|err| err.to_string())?;
    println!(
        "\nWarm scan · {} {} · git {version} · default scan jobs · {SAMPLES} timed runs",
        env::consts::OS,
        env::consts::ARCH,
    );
    for (name, sha, path) in repositories {
        measure(&binary, name, sha, &path)?;
    }
    Ok(())
}

/// The corpus uses one bare key and quoted SHA-1 per line. Keep this small
/// checked-in table in that subset of TOML.
fn pins() -> Result<Vec<(&'static str, &'static str)>, String> {
    let mut pins = Vec::new();
    for (index, line) in CORPUS.lines().enumerate() {
        let line = line.split_once('#').map_or(line, |(value, _)| value).trim();
        if line.is_empty() {
            continue;
        }
        let invalid = || {
            format!(
                "bench/corpus.toml line {}: expected a unique repository name and full SHA-1",
                index + 1
            )
        };
        let (name, sha) = line.split_once('=').ok_or_else(invalid)?;
        let name = name.trim();
        let sha = sha
            .trim()
            .strip_prefix('"')
            .and_then(|value| value.strip_suffix('"'))
            .ok_or_else(invalid)?;
        if name.is_empty()
            || !name
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
            || sha.len() != 40
            || !sha
                .bytes()
                .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
            || pins.iter().any(|(key, _)| *key == name)
        {
            return Err(invalid());
        }
        pins.push((name, sha));
    }
    if pins.is_empty() {
        return Err("bench/corpus.toml is empty".to_owned());
    }
    Ok(pins)
}

fn check_repository(path: &Path, sha: &str) -> Result<(), String> {
    if !path.is_dir() {
        return Err(format!(
            "missing repository at {}. Set it up at {sha} as shown in bench/README.md",
            path.display()
        ));
    }
    // Prove the pinned commit is local before discovery: old Git versions
    // can attempt a lazy fetch just to resolve HEAD^{commit}.
    verify_head(path, sha)?;
    let repository = repo::discover(path).map_err(|err| err.to_string())?;
    let location = |path: &Path| {
        path.canonicalize()
            .map_err(|err| format!("could not resolve {}: {err}", path.display()))
    };
    if location(path)? != location(&repository.root)?
        || (!repository.bare && !path.join(".git").exists())
    {
        return Err(format!(
            "{} must be a work tree root or a bare repository",
            path.display()
        ));
    }
    if repository.shallow || repository.partial_clone {
        let clone_kind = if repository.shallow {
            "shallow"
        } else {
            "partial"
        };
        return Err(format!(
            "{} is a {clone_kind} clone. Use a full clone",
            path.display()
        ));
    }
    Ok(())
}

fn benchmark_git_env(command: &mut Command) -> &mut Command {
    // Use only local objects, and read the history the commit actually names.
    command
        .env("GIT_ALLOW_PROTOCOL", "")
        .env("GIT_NO_REPLACE_OBJECTS", "1")
        .env("GIT_GRAFT_FILE", "")
}

fn verify_head(path: &Path, sha: &str) -> Result<(), String> {
    let output = checked(
        benchmark_git_env(&mut git::command())
            .current_dir(path)
            .args(["rev-parse", "--verify", "HEAD^{commit}"]),
        &format!("read HEAD in {}", path.display()),
    )?;
    let head = String::from_utf8_lossy(&output.stdout);
    if head.trim() != sha {
        return Err(format!(
            "{} is at {}, expected {sha}. See bench/README.md for setup",
            path.display(),
            head.trim()
        ));
    }
    Ok(())
}

pub(super) fn build_release(root: &Path, require_viewer: bool) -> Result<PathBuf, String> {
    println!("==> build the release CLI");
    let mut cargo = Command::new(cargo_program());
    if require_viewer {
        cargo.env("FOGLINE_REQUIRE_VIEWER", "1");
    }
    let output = checked(
        cargo
            .current_dir(root)
            .args([
                "build",
                "--release",
                "--locked",
                "--package",
                "fogline",
                "--bin",
                "fogline",
                "--message-format=json-render-diagnostics",
            ])
            .stderr(Stdio::inherit()),
        "build the release scan",
    )?;
    // Cargo reports the executable it built, including when the target
    // directory or target triple comes from the user's Cargo configuration.
    for line in output.stdout.split(|&byte| byte == b'\n') {
        let Ok(message) = serde_json::from_slice::<Value>(line) else {
            continue;
        };
        if message["reason"] == "compiler-artifact"
            && message["target"]["name"] == "fogline"
            && message["target"]["kind"][0] == "bin"
            && let Some(path) = message["executable"].as_str()
        {
            return Ok(PathBuf::from(path));
        }
    }
    Err("Cargo did not report the release executable".to_owned())
}

fn measure(binary: &Path, name: &str, sha: &str, path: &Path) -> Result<(), String> {
    let mut scan = Command::new(binary);
    benchmark_git_env(&mut scan).arg("scan").arg(path);
    verify_head(path, sha)?;
    println!("\n{name} @ {sha}");
    let warmup = checked(&mut scan, "warm up scan")?;
    let mut seconds = [0.0; SAMPLES];
    for sample in &mut seconds {
        let start = Instant::now();
        let run = checked(&mut scan, "time scan")?;
        *sample = start.elapsed().as_secs_f64();
        if run.stdout != warmup.stdout || run.stderr != warmup.stderr {
            return Err(format!("{name}: scan output changed during the benchmark"));
        }
    }
    verify_head(path, sha)?;
    let runs = seconds.map(|sample| format!("{sample:.3}")).join(", ");
    seconds.sort_by(f64::total_cmp);
    print!("{}", String::from_utf8_lossy(&warmup.stderr));
    println!(
        "  median    {:.3} s (runs in order: {runs} s)",
        seconds[SAMPLES / 2]
    );
    if name == "django" {
        let result = if seconds[SAMPLES / 2] <= 5.0 {
            "met"
        } else {
            "exceeded"
        };
        println!("  target    5 s warm scan ({result})");
    }
    Ok(())
}

fn checked(command: &mut Command, step: &str) -> Result<Output, String> {
    let output = command
        .output()
        .map_err(|err| format!("could not {step}: {err}"))?;
    if !output.status.success() {
        return Err(format!(
            "could not {step} ({}). {}",
            output.status,
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    Ok(output)
}
