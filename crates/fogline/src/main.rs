//! The `fogline` command line.
//!
//! This binary owns everything a user sees: argument parsing, printing and
//! exit codes. The facts come from `fogline-core`.

mod cli;
mod drill;
mod out;
mod scan;
mod source;
mod trace;
mod version;
mod viewer;
mod who;

use std::io;
use std::process::ExitCode;

use clap::Parser;

use crate::cli::{Cli, Command};

/// Exit codes (spec section 5.1). They tell a script which kind of problem
/// happened without making it read the message. clap exits with
/// [`EXIT_USAGE`] on its own for arguments it cannot parse.
const EXIT_FAILURE: u8 = 1;
const EXIT_USAGE: u8 = 2;
/// Nothing here can be scanned as it is: no repository, no commits yet, or
/// a partial clone that lacks objects the scan needs.
const EXIT_NOT_A_REPOSITORY: u8 = 3;
const EXIT_GIT_UNUSABLE: u8 = 4;

/// A run that went wrong: the exit code, and a message that says what
/// happened and what to do next.
#[derive(Debug)]
struct Failure {
    code: u8,
    message: String,
}

impl Failure {
    fn new(code: u8, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

fn main() -> ExitCode {
    match run(Cli::parse()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(failure) => {
            // A message can quote a path or other text from the repository.
            eprintln!(
                "fogline: {}",
                drill::terminal::terminal_text(&failure.message)
            );
            ExitCode::from(failure.code)
        }
    }
}

fn run(cli: Cli) -> Result<(), Failure> {
    let (source, mode, trace) = match cli.command.unwrap_or(Command::Open(cli.default_open)) {
        Command::Drill {
            file,
            line,
            repo,
            kind,
            json,
        } => {
            return drill::terminal::run(&repo, &file, line, kind.as_deref(), json)
                .map_err(|e| Failure::new(EXIT_FAILURE, e));
        }
        Command::Coverage { repo, json } => {
            return drill::coverage::run(&repo, json).map_err(|e| Failure::new(EXIT_FAILURE, e));
        }
        Command::Reviews { repo, all, json } => {
            return drill::schedule::run(&repo, all, json)
                .map_err(|e| Failure::new(EXIT_FAILURE, e));
        }
        Command::DrillSkill => {
            use std::io::Write;
            return io::stdout()
                .lock()
                .write_all(include_bytes!("../../../.claude/skills/drill/SKILL.md"))
                .map_err(|e| Failure::new(EXIT_FAILURE, e.to_string()));
        }
        Command::DrillSetup => {
            return drill::terminal::setup().map_err(|e| Failure::new(EXIT_FAILURE, e));
        }
        Command::Who {
            file,
            repo,
            agent_trace,
            format,
        } => return who::run(&repo, &file, agent_trace.as_deref(), format),
        Command::Version { json } => {
            return version::write(&mut io::stdout().lock(), json).map_err(|err| {
                Failure::new(EXIT_FAILURE, format!("could not write to stdout: {err}"))
            });
        }
        Command::Scan { source, out, json } => (source, scan::Mode::Scan { out, json }, None),
        Command::Export {
            source,
            out,
            include_source,
            agent_trace,
        } => (
            source,
            scan::Mode::Export {
                out,
                include_source,
            },
            agent_trace,
        ),
        Command::Open(args) => (
            args.source,
            scan::Mode::Open {
                port: args.port,
                no_browser: args.no_browser,
                json: args.json,
            },
            args.agent_trace,
        ),
    };
    scan::run(
        &source.path,
        source.history,
        source.jobs.map(usize::from),
        mode,
        cli.timings,
        trace.as_deref(),
    )
}
