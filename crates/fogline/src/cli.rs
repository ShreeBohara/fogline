//! The command-line grammar (spec section 5.1). Commands are added here as
//! the milestones that implement them land.

use std::path::PathBuf;

use clap::{Args, Parser, Subcommand, ValueEnum};

#[derive(Debug, Parser)]
#[command(
    name = "fogline",
    version,
    about = "Maps which parts of a codebase arrived in agent-attributed commits.",
    after_help = "With no command, open the map of PATH (the current directory by default).",
    subcommand_precedence_over_arg = true,
    disable_help_subcommand = true
)]
pub struct Cli {
    /// Include scan timings in the summary
    #[arg(long, global = true)]
    pub timings: bool,
    #[command(subcommand)]
    pub command: Option<Command>,
    #[command(flatten)]
    pub default_open: OpenArgs,
}

#[derive(Debug, Subcommand)]
pub enum Command {
    /// Start an exercise on a function and grade the answer with a local project test
    Drill {
        /// Tracked source path, relative to the repository root
        file: String,
        /// Physical source line inside the function
        #[arg(long)]
        line: usize,
        #[arg(long, default_value = ".")]
        repo: PathBuf,
        /// Exercise type (parsons, predict, refix)
        #[arg(long, value_parser = ["parsons", "predict", "refix"])]
        kind: Option<String>,
        /// Emit the prompt and verdict as JSON lines. Answers are read from stdin as in the
        /// terminal: statement numbers from 1, a typed value, or repaired lines ended by a line
        /// holding only a period.
        #[arg(long)]
        json: bool,
    },
    /// Show project tests observed exercising functions at this exact Git revision
    Coverage {
        #[arg(long, value_name = "DIR", default_value = ".")]
        repo: PathBuf,
        /// Print the pinned source, test and grader identifiers as JSON
        #[arg(long)]
        json: bool,
    },
    /// List practiced functions due for spaced review at this revision
    Reviews {
        #[arg(long, value_name = "DIR", default_value = ".")]
        repo: PathBuf,
        /// Also show functions scheduled for future days
        #[arg(long)]
        all: bool,
        /// Print the queue as JSON
        #[arg(long)]
        json: bool,
    },
    /// Print the hints-only tutoring skill for a coding agent
    DrillSkill,
    /// Build the local Docker grader image with public runtime dependencies
    DrillSetup,
    /// Scan a repository and print a summary of its files and its history
    Scan {
        #[command(flatten)]
        source: Source,
        /// Also write the bundle, the files the viewer reads, into this
        /// new or empty folder outside the repository
        #[arg(long, value_name = "DIR")]
        out: Option<PathBuf>,
        /// Print the bundle manifest to stdout
        #[arg(long)]
        json: bool,
    },
    /// Scan a repository and open its map in the default browser
    Open(OpenArgs),
    /// Write the viewer and its bundle to a new or empty static folder
    Export {
        #[command(flatten)]
        source: Source,
        #[arg(long, value_name = "DIR")]
        out: PathBuf,
        /// Include the pinned source text and line provenance for the code reader
        #[arg(long)]
        include_source: bool,
        /// Local Agent Trace JSON for the scanned commit or a reachable ancestor
        #[arg(long, value_name = "FILE")]
        agent_trace: Option<PathBuf>,
    },
    /// Explain the origins, attribution records and history of one text file
    Who {
        /// Output format
        #[arg(long, value_enum, default_value_t = ReportFormat::Json)]
        format: ReportFormat,
        /// Exact Git path from the repository root, with / between directories
        file: std::ffi::OsString,
        /// Repository to read
        #[arg(long, value_name = "DIR", default_value = ".")]
        repo: PathBuf,
        /// Local Agent Trace JSON record for HEAD or an origin commit of the file
        #[arg(long, value_name = "FILE")]
        agent_trace: Option<PathBuf>,
    },
    /// Print the version
    Version {
        /// Print one line of JSON with build and environment details
        #[arg(long)]
        json: bool,
    },
}

#[derive(Debug, Args)]
pub struct Source {
    /// The repository to scan, or any folder inside it
    #[arg(default_value = ".")]
    pub path: PathBuf,
    /// How much history to read
    #[arg(long, value_enum, value_name = "WHICH", default_value_t = HistoryChoice::All)]
    pub history: HistoryChoice,
    /// How many git processes read history at the same time, from 1 to
    /// 64 [default: the number of processor cores, at most 12]
    #[arg(long, value_name = "N", value_parser = clap::value_parser!(u8).range(1..=64))]
    pub jobs: Option<u8>,
}

#[derive(Debug, Args)]
pub struct OpenArgs {
    #[command(flatten)]
    pub source: Source,
    /// Local Agent Trace JSON for the scanned commit or a reachable ancestor
    #[arg(long, value_name = "FILE")]
    pub agent_trace: Option<PathBuf>,
    /// Local port to listen on (0 chooses a free port)
    #[arg(long, default_value_t = 0)]
    pub port: u16,
    /// Print the URL without launching the browser
    #[arg(long)]
    pub no_browser: bool,
    /// Print the URL as JSON on stdout
    #[arg(long)]
    pub json: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, ValueEnum)]
pub enum ReportFormat {
    Json,
    Terminal,
    Markdown,
}

/// What `--history` accepts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, ValueEnum)]
pub enum HistoryChoice {
    /// Every commit that HEAD can reach
    All,
    /// No history: only the files at HEAD
    None,
}

#[cfg(test)]
mod tests {
    use clap::{CommandFactory, Parser};

    use super::{Cli, Command, HistoryChoice};

    #[test]
    fn the_grammar_is_internally_consistent() {
        Cli::command().debug_assert();
    }

    #[test]
    fn scan_reads_all_history_unless_told_otherwise() {
        let cli = Cli::try_parse_from(["fogline", "scan"]).unwrap();
        let Some(Command::Scan {
            source: super::Source { history, jobs, .. },
            ..
        }) = cli.command
        else {
            panic!("expected the scan command");
        };
        assert_eq!(history, HistoryChoice::All);
        assert_eq!(jobs, None);

        let cli =
            Cli::try_parse_from(["fogline", "scan", "--history", "none", "--jobs", "4"]).unwrap();
        let Some(Command::Scan {
            source: super::Source { history, jobs, .. },
            ..
        }) = cli.command
        else {
            panic!("expected the scan command");
        };
        assert_eq!(history, HistoryChoice::None);
        assert_eq!(jobs, Some(4));
    }

    #[test]
    fn bare_paths_open_and_global_timings_still_precede_scan() {
        let cli = Cli::try_parse_from(["fogline", "project", "--history", "none", "--no-browser"])
            .unwrap();
        assert!(cli.command.is_none());
        assert_eq!(
            cli.default_open.source.path,
            std::path::Path::new("project")
        );
        assert_eq!(cli.default_open.source.history, HistoryChoice::None);
        assert!(cli.default_open.no_browser);
        let cli =
            Cli::try_parse_from(["fogline", "--timings", "scan", "project", "--json"]).unwrap();
        assert!(cli.timings);
        assert!(matches!(
            cli.command,
            Some(Command::Scan { json: true, .. })
        ));
    }

    #[test]
    fn jobs_is_a_number_from_1_to_64() {
        // The engine's own limit, which the grammar and its help text repeat.
        assert_eq!(fogline_core::history::MOST_JOBS, 64);
        for good in ["1", "11", "64"] {
            assert!(Cli::try_parse_from(["fogline", "scan", "--jobs", good]).is_ok());
        }
        for bad in ["0", "65", "-1", "many", ""] {
            assert!(
                Cli::try_parse_from(["fogline", "scan", "--jobs", bad]).is_err(),
                "--jobs {bad:?} should be refused"
            );
        }
    }
}
