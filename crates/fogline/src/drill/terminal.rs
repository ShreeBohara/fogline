use super::{Service, runner::Sandbox};
use fogline_core::{files, repo};
use std::io::{self, BufRead, Write};
use std::path::Path;
use std::sync::Arc;

pub(crate) fn setup() -> Result<(), String> {
    let endpoint = Sandbox::local_endpoint()?;
    let context = tempfile::tempdir().map_err(|e| e.to_string())?;
    for (name, contents) in [
        (
            "package.json",
            include_bytes!("../../../../containers/grader/package.json").as_slice(),
        ),
        (
            "package-lock.json",
            include_bytes!("../../../../containers/grader/package-lock.json").as_slice(),
        ),
        (
            "django_tests.py",
            include_bytes!("../../../../containers/grader/django_tests.py").as_slice(),
        ),
        (
            "requirements.lock",
            include_bytes!("../../../../containers/grader/requirements.lock").as_slice(),
        ),
        (
            "Dockerfile",
            include_bytes!("../../../../containers/grader/Dockerfile").as_slice(),
        ),
        (
            "runner.py",
            include_bytes!("../../../../containers/grader/runner.py").as_slice(),
        ),
        (
            "vitest.config.mjs",
            include_bytes!("../../../../containers/grader/vitest.config.mjs").as_slice(),
        ),
        (
            "jest-transform.cjs",
            include_bytes!("../../../../containers/grader/jest-transform.cjs").as_slice(),
        ),
    ] {
        std::fs::write(context.path().join(name), contents).map_err(|e| e.to_string())?;
    }
    let status = std::process::Command::new("docker")
        .env_remove("DOCKER_CONTEXT")
        .env_remove("DOCKER_TLS_VERIFY")
        .env_remove("DOCKER_CERT_PATH")
        .args(["--host", &endpoint, "build", "--tag", "fogline-grader:v1"])
        .arg(context.path())
        .status()
        .map_err(|e| e.to_string())?;
    if !status.success() {
        return Err("Docker could not build the local exercise grader.".into());
    }
    eprintln!("Local grader ready. Exercise runs use a network-isolated container.");
    Ok(())
}

fn terminal_text(input: &str) -> String {
    let mut out = String::new();
    for c in input.chars() {
        if c != '\n'
            && c != '\t'
            && (c.is_control() || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))
        {
            out.extend(c.escape_default());
        } else {
            out.push(c);
        }
    }
    out
}

pub fn run(
    path: &Path,
    file: &str,
    line: usize,
    kind: Option<&str>,
    json: bool,
) -> Result<(), String> {
    let repo = Arc::new(repo::discover(path).map_err(|e| e.to_string())?);
    let files = Arc::new(files::list(&repo).map_err(|e| e.to_string())?);
    let id = files
        .entries
        .iter()
        .position(|f| f.git_path() == file.as_bytes())
        .ok_or("Choose an exact tracked path.")?;
    let mut service = Service::new(repo, files);
    let started = service
        .start(id, line, kind)
        .map_err(|failure| match failure {
            super::StartError::Selection(message) | super::StartError::Local(message) => message,
        })?;
    let prompt = &started.prompt;
    if json {
        println!(
            "{}",
            serde_json::to_string(&started).map_err(|e| e.to_string())?
        );
    } else {
        println!(
            "{} · {}\n\n{}\n\n{}",
            terminal_text(&prompt.path),
            terminal_text(&prompt.symbol),
            terminal_text(&prompt.instruction),
            terminal_text(&prompt.snippet)
        );
        if let Some(context) = &prompt.context {
            println!("\n{}", terminal_text(context));
        }
        for (i, choice) in prompt.choices.iter().enumerate() {
            println!("\n[{}] {}", i + 1, terminal_text(choice));
        }
        println!("\nEnter the option number(s) in order. Type hint for a hint or quit to leave.");
    }
    let input = io::stdin();
    let mut reader = input.lock();
    loop {
        io::stdout().flush().map_err(|e| e.to_string())?;
        let mut answer = String::new();
        use std::io::Read;
        let bytes = reader
            .by_ref()
            .take(4097)
            .read_line(&mut answer)
            .map_err(|e| e.to_string())?;
        if bytes == 0 || answer.trim() == "quit" {
            return Ok(());
        }
        if bytes > 4096 {
            return Err("Answer too long.".into());
        }
        if answer.trim() == "hint" {
            if json {
                println!("{}", serde_json::json!({"hint":prompt.hint}));
            } else {
                println!("{}", terminal_text(&prompt.hint));
            }
            continue;
        }
        let indices = answer
            .split(|c: char| c.is_whitespace() || c == ',')
            .filter(|s| !s.is_empty())
            .map(|s| {
                s.parse::<usize>()
                    .ok()
                    .and_then(|n| n.checked_sub(1))
                    .ok_or("Use option numbers starting at 1.")
            })
            .collect::<Result<Vec<_>, _>>();
        let grade = match indices {
            Ok(indices) => service.grade(&started.id, &indices),
            Err(e) => Err(e.to_owned()),
        };
        match grade {
            Ok(g) => {
                if json {
                    println!("{}", serde_json::to_string(&g).map_err(|e| e.to_string())?);
                } else {
                    println!("{}", g.message);
                    if let Some(day) = &g.next_review {
                        println!("Next review: {day} UTC.");
                    }
                }
                if g.passed {
                    return Ok(());
                }
            }
            Err(e) => {
                if json {
                    println!("{}", serde_json::json!({"error":e}));
                } else {
                    println!("{}", terminal_text(&e));
                }
            }
        }
    }
}
