//! Explain one file at a pinned snapshot without exporting contributor identities.

use std::collections::HashMap;
use std::ffi::OsStr;
use std::io::{self, Write};
use std::path::Path;

use fogline_core::attribution::{self, Class};
use fogline_core::file_metrics;
mod evidence;
use evidence::{Attribution, Evidence};
use fogline_core::{files, history, origins, repo};
use serde::Serialize;

use crate::{EXIT_FAILURE, EXIT_USAGE, Failure, scan};

#[derive(Serialize)]
struct Range<'a> {
    first_line: usize,
    last_line: usize,
    origin_commit: &'a str,
    origin_class: &'static str,
    attribution: Attribution<'a>,
}

#[derive(Serialize)]
struct Report<'a> {
    head: &'a str,
    shallow: bool,
    path: &'a str,
    lines: usize,
    ranges: Vec<Range<'a>>,
    metrics: file_metrics::FileMetrics,
}

pub fn run(path: &Path, file: &OsStr, trace: Option<&Path>) -> Result<(), Failure> {
    let repo = repo::discover(path).map_err(scan::explain)?;
    let files = files::list(&repo).map_err(|err| scan::explain_listing(err, &repo))?;
    let entry = files
        .entries
        .iter()
        .find(|entry| entry.git_path() == file.as_encoded_bytes())
        .ok_or_else(|| {
            Failure::new(
                EXIT_USAGE,
                "choose an exact tracked file path relative to the repository root",
            )
        })?;
    if entry.lines < 0 || entry.flags.contains(fogline_core::classify::Flags::SYMLINK) {
        return Err(Failure::new(
            EXIT_USAGE,
            "choose a regular text file at the scanned commit",
        ));
    }
    let history = history::read(&repo, scan::default_jobs())
        .map_err(|err| scan::explain_history(err, &repo))?;
    let traced = origins::replay_file_positions(&repo, entry).map_err(failed)?;
    let evidence = Evidence::load(&repo, entry, &traced, trace)?;
    let origins = &traced.origins;
    let line_ids = &origins.lines[0];
    let origin_classes: HashMap<_, _> = history
        .commits
        .iter()
        .map(|c| (c.id.as_str(), attribution::of(c).class))
        .collect();
    let current = evidence.get(repo.head.as_str());
    let mut ranges: Vec<Range> = Vec::new();
    for span in &traced.positions {
        let id = origins.commits[line_ids[span.head.start] as usize].as_str();
        let original = evidence.get(id);
        let origin_class = match origin_classes
            .get(id)
            .ok_or_else(|| failed("unknown origin commit"))?
        {
            Class::AgentAttributed => "agent-attributed",
            Class::Automation => "bot",
            Class::Unsigned => "unsigned",
        };
        for offset in span.head.clone() {
            let at_head = current.and_then(|e| e.at(&repo.head, entry.git_path(), offset));
            let attribution = at_head
                .filter(Attribution::is_decisive)
                .or_else(|| {
                    original
                        .and_then(|e| e.at(id, &span.path, span.start + (offset - span.head.start)))
                })
                .or(at_head)
                .unwrap_or_else(|| Attribution::from_commit(id, origin_class));
            if let Some(last) = ranges.last_mut()
                && last.origin_commit == id
                && last.attribution == attribution
            {
                last.last_line = offset + 1;
            } else {
                ranges.push(Range {
                    first_line: offset + 1,
                    last_line: offset + 1,
                    origin_commit: id,
                    origin_class,
                    attribution,
                });
            }
        }
    }
    let metrics = file_metrics::for_file(
        &history,
        entry.git_path(),
        line_ids
            .iter()
            .map(|&id| origins.commits[id as usize].as_str()),
        repo.committed_at,
    );
    let report = Report {
        head: &repo.head,
        shallow: repo.shallow,
        path: &entry.path,
        lines: line_ids.len(),
        ranges,
        metrics,
    };
    let mut stdout = io::stdout().lock();
    serde_json::to_writer(&mut stdout, &report).map_err(failed)?;
    writeln!(stdout).map_err(failed)
}

fn failed(err: impl std::fmt::Display) -> Failure {
    Failure::new(EXIT_FAILURE, err.to_string())
}
