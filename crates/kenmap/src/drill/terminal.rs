pub(crate) use super::literal::is_hidden_control;
use super::{Answer, Service, runner::Sandbox};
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

/// Repository text (paths, names, code) is printed with every control and
/// direction character escaped, so a file cannot move the cursor, clear the
/// screen or reorder what is shown. Newlines and tabs in code are kept.
pub(crate) fn terminal_text(input: &str) -> String {
    let mut out = String::new();
    for c in input.chars() {
        if c != '\n' && c != '\t' && is_hidden_control(c) {
            out.extend(c.escape_default());
        } else {
            out.push(c);
        }
    }
    out
}

/// JSON escapes the C0 controls already. This also escapes DEL, the C1
/// controls and direction marks, which some terminals act on.
pub(crate) fn inert_json(value: &impl serde::Serialize) -> Result<String, String> {
    Ok(inert_json_text(
        &serde_json::to_string(value).map_err(|e| e.to_string())?,
    ))
}

/// `inert_json` for JSON that is already written: the same value, with the
/// characters a terminal acts on written as JSON escapes. A newline, tab or
/// carriage return can only be whitespace between values, since JSON escapes
/// them in strings, so they stay.
pub(crate) fn inert_json_text(text: &str) -> String {
    use std::fmt::Write as _;
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        if is_hidden_control(c) && !matches!(c, '\n' | '\t' | '\r') {
            write!(out, "\\u{:04x}", u32::from(c)).expect("write to String");
        } else {
            out.push(c);
        }
    }
    out
}

/// Every line of repository code gets a margin, so no line of a file can
/// pose as Fogline's own output.
fn quoted(text: &str) -> String {
    // Split first: `lines` drops a CRLF ending, and a carriage return left
    // anywhere else is shown escaped, so it cannot move back over the margin.
    text.lines()
        .map(|line| format!("  │ {}", terminal_text(line)))
        .collect::<Vec<_>>()
        .join("\n")
}

/// Reads one line, or a block of lines ended by a line holding only a period.
/// Returns None at the end of input.
fn read_answer(reader: &mut impl BufRead, block: bool) -> Result<Option<String>, String> {
    use std::io::Read;
    let mut lines = Vec::new();
    loop {
        io::stdout().flush().map_err(|e| e.to_string())?;
        let mut line = String::new();
        let bytes = reader
            .by_ref()
            .take(8193)
            .read_line(&mut line)
            .map_err(|e| e.to_string())?;
        if bytes == 0 {
            return Ok(None);
        }
        if bytes > 8192 {
            return Err("Answer too long.".into());
        }
        let line = line.trim_end_matches(['\n', '\r']).to_owned();
        let command = lines.is_empty() && matches!(line.trim(), "hint" | "quit");
        if !block || command {
            return Ok(Some(line));
        }
        if line == "." {
            return Ok(Some(lines.join("\n")));
        }
        lines.push(line);
    }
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
    // In a terminal, Ctrl-C ends the process and the Docker client with it.
    let stop = super::Stop::default();
    let started = service
        .start(id, line, kind, &stop)
        .map_err(|failure| match failure {
            super::StartError::Selection(message) | super::StartError::Local(message) => message,
        })?;
    let prompt = &started.prompt;
    let (code, request) = match prompt.kind.as_str() {
        "parsons" => (
            "Function",
            "Enter the statement numbers in the order that passes, such as 3 1 2.",
        ),
        "refix" => (
            "Function before the fix",
            "Type the repaired lines, then a line holding only a period (.).",
        ),
        _ => (
            "Project test",
            "Type the value that belongs at <?> and press Enter.",
        ),
    };
    if json {
        println!("{}", inert_json(&started)?);
    } else {
        println!(
            "Function `{}` in `{}`, lines {}–{}\n\n{}\n\n{code}:\n{}",
            terminal_text(&prompt.symbol),
            terminal_text(&prompt.path),
            prompt.start,
            prompt.end,
            prompt.instruction,
            quoted(&prompt.snippet)
        );
        if let Some(context) = &prompt.context {
            let label = if prompt.kind == "predict" {
                "Function"
            } else {
                "Regression test"
            };
            println!("\n{label}:\n{}", quoted(context));
        }
        if let (Some(draft), Some(fix)) = (&prompt.draft, &prompt.fix) {
            println!(
                "\nLines at […], as they were before commit `{}` fixed them:\n{}",
                terminal_text(fix),
                quoted(draft)
            );
        }
        for (i, choice) in prompt.choices.iter().enumerate() {
            let text = quoted(choice);
            println!("\n[{}]\n{text}", i + 1);
        }
        println!("\n{request} Type hint for a hint or quit to leave.");
    }
    let input = io::stdin();
    let mut reader = input.lock();
    let block = prompt.kind == "refix";
    loop {
        let Some(typed) = read_answer(&mut reader, block)? else {
            return Ok(());
        };
        match typed.trim() {
            "quit" => return Ok(()),
            "hint" => {
                if json {
                    println!(
                        "{}",
                        inert_json(&serde_json::json!({"hint":prompt.hint,"trace":prompt.trace}))?
                    );
                } else {
                    println!("{}", prompt.hint);
                    if let Some(name) = &prompt.trace {
                        println!("{}", quoted(name));
                    }
                }
                continue;
            }
            _ => {}
        }
        let answer = if prompt.kind == "parsons" {
            typed
                .split(|c: char| c.is_whitespace() || c == ',')
                .filter(|s| !s.is_empty())
                .map(|s| {
                    s.parse::<usize>()
                        .ok()
                        .and_then(|n| n.checked_sub(1))
                        .ok_or_else(|| "Use statement numbers starting at 1.".to_owned())
                })
                .collect::<Result<Vec<_>, _>>()
                .map(Answer::Order)
        } else {
            Ok(Answer::Text(typed))
        };
        match answer.and_then(|answer| service.grade(&started.id, &answer, &stop)) {
            Ok(g) => {
                if json {
                    println!("{}", inert_json(&g)?);
                } else {
                    println!("{}", g.message);
                    if let Some(day) = &g.next_review {
                        println!("Next review: {day} UTC.");
                    }
                }
                // Pass or fail, the test gave its verdict. That was today's answer.
                return Ok(());
            }
            // Nothing was graded, so the answer is still available.
            Err(e) => {
                if json {
                    println!("{}", inert_json(&serde_json::json!({"error":e}))?);
                } else {
                    println!("{}", terminal_text(&e));
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::quoted;

    #[test]
    fn quoted_code_keeps_its_margin_whatever_the_line_endings() {
        assert_eq!(
            quoted("a = 1\r\nb = 2\rprint(b)\n\u{1b}[2J"),
            "  │ a = 1\n  │ b = 2\\rprint(b)\n  │ \\u{1b}[2J"
        );
    }
}
