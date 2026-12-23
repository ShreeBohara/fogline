//! Explain one file at a pinned snapshot without exporting contributor identities.

use std::collections::{BTreeMap, BTreeSet};
use std::ffi::OsStr;
use std::io::{self, Write};
use std::path::Path;

use fogline_core::attribution::Class;
use fogline_core::file_metrics;
use fogline_core::surviving::CommitIndex;
mod evidence;
use evidence::{Attribution, Evidence};
use fogline_core::{files, history, origins, repo};
use serde::Serialize;

use crate::cli::ReportFormat;
use crate::trace::PinnedTrace;
use crate::{EXIT_FAILURE, EXIT_USAGE, Failure, scan};

#[derive(Serialize)]
pub(crate) struct Range<'a> {
    pub(crate) first_line: usize,
    pub(crate) last_line: usize,
    pub(crate) origin_commit: &'a str,
    pub(crate) origin_class: &'static str,
    pub(crate) attribution: Attribution<'a>,
}

#[derive(Serialize)]
struct Report<'a> {
    head: &'a str,
    shallow: bool,
    path: &'a str,
    lines: usize,
    ranges: Vec<Range<'a>>,
    metrics: file_metrics::FileMetrics,
    evidence_model: &'static str,
    baseline_score: Option<f64>,
    verified_lines: Option<usize>,
    evidence_score: Option<f64>,
}

pub fn run(
    path: &Path,
    file: &OsStr,
    trace: Option<&Path>,
    format: ReportFormat,
) -> Result<(), Failure> {
    let repo = repo::discover(path).map_err(scan::explain)?;
    let requested = BTreeSet::from([file.as_encoded_bytes()]);
    let files =
        files::list_paths(&repo, &requested).map_err(|err| scan::explain_listing(err, &repo))?;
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
    let history = history::read_for_path(&repo, scan::default_jobs(), entry.git_path())
        .map_err(|err| scan::explain_history(err, &repo))?;
    let traced = origins::blame_file(&repo, entry).map_err(failed)?;
    let classes = fogline_core::surviving::commit_index(&history);
    let pinned = trace
        .map(|path| PinnedTrace::for_file(path, &repo, entry, &traced))
        .transpose()?;
    let evidence = Evidence::load(&repo, entry, &traced, pinned.as_ref(), None)?;
    let head_evidence = evidence.get(&repo.head);
    let recorded = fogline_core::evidence::recorded_at_head(
        &files,
        head_evidence.map(|e| &e.notes),
        head_evidence.and_then(|e| e.trace),
    );
    let (_, regions) =
        fogline_core::evidence::regions(&history, &files, &recorded, repo.committed_at);
    let ranges = resolve_ranges(&repo.head, entry, &traced, &classes, &evidence)?;
    let origins = &traced.origins;
    let line_ids = &origins.lines[0];
    let metrics = file_metrics::for_file(
        &history,
        entry.git_path(),
        line_ids
            .iter()
            .map(|&id| origins.commits[id as usize].as_str()),
        repo.committed_at,
    );
    let region = &regions[0];
    let verified_lines = crate::drill::verified_lines(&repo, entry)
        .map_err(|error| eprintln!("fogline: could not read local exercise receipts: {error}"))
        .ok();
    let evidence_score = verified_lines.and_then(|passed| {
        if passed == 0 {
            region.score
        } else {
            fogline_core::evidence::score(
                entry.lines,
                region.human_lines,
                region.review_at,
                repo.committed_at,
                passed as u64,
            )
        }
    });
    let report = Report {
        head: &repo.head,
        shallow: repo.shallow,
        path: &entry.path,
        lines: line_ids.len(),
        ranges,
        metrics,
        evidence_model: fogline_core::evidence::MODEL,
        baseline_score: region.score,
        verified_lines,
        evidence_score,
    };
    let mut stdout = io::stdout().lock();
    // Paths and other repository text can hold characters a terminal acts
    // on. JSON escapes them; the summary shows them escaped.
    if format == ReportFormat::Json {
        let json = crate::drill::terminal::inert_json(&report)
            .map_err(|error| Failure::new(EXIT_FAILURE, error))?;
        return writeln!(stdout, "{json}").map_err(failed);
    }
    let mut summary = Vec::new();
    write_summary(&mut summary, &report, format == ReportFormat::Markdown).map_err(failed)?;
    let summary = crate::drill::terminal::terminal_text(&String::from_utf8_lossy(&summary));
    stdout.write_all(summary.as_bytes()).map_err(failed)
}

fn display_path(path: &str, markdown: bool) -> String {
    let mut out = String::new();
    for ch in path.chars() {
        if ch.is_control() || crate::drill::terminal::is_hidden_control(ch) {
            out.extend(ch.escape_default());
        } else {
            if markdown && ch.is_ascii_punctuation() {
                out.push('\\');
            }
            out.push(ch);
        }
    }
    out
}

fn write_summary(mut out: impl Write, r: &Report<'_>, markdown: bool) -> io::Result<()> {
    let heading = if markdown { "## " } else { "" };
    writeln!(out, "{heading}{}\n", display_path(r.path, markdown))?;
    writeln!(out, "{} lines at {}.", r.lines, r.head)?;
    if r.shallow {
        writeln!(out, "History is limited to the available shallow clone.")?;
    }
    if let Some(score) = r.evidence_score {
        let points = if score > 0.0 && score < 0.01 {
            "<1".to_owned()
        } else if score > 0.99 && score < 1.0 {
            ">99".to_owned()
        } else {
            ((score * 100.0).round() as u8).to_string()
        };
        writeln!(
            out,
            "Recorded engagement: {points}/100 ({}).",
            r.evidence_model
        )?;
    } else {
        writeln!(
            out,
            "Recorded engagement unavailable ({}).",
            r.evidence_model
        )?;
    }
    if let Some(lines) = r.verified_lines {
        writeln!(out, "Lines in practiced functions: {lines}/{}.", r.lines)?;
    }
    let ownership = &r.metrics.ownership;
    writeln!(
        out,
        "Identified origin authors: {}. Unidentified lines: {}.",
        ownership.distinct_authors, ownership.unidentified_lines
    )?;
    if let Some(share) = &ownership.largest_share {
        writeln!(
            out,
            "Largest surviving share: {}/{} lines.",
            share.numerator, share.denominator
        )?;
    }
    if let Some(days) = r.metrics.age_days {
        writeln!(out, "Observed age under this path: {days} days.")?;
    }
    if !r.metrics.path_history_available {
        writeln!(out, "Path history unavailable.")?;
    }
    if !r.metrics.co_changes.is_empty() {
        writeln!(out, "\n{heading}Changes together\n")?;
        for c in &r.metrics.co_changes {
            writeln!(
                out,
                "- {} ({} commits)",
                display_path(&c.path, markdown),
                c.commits
            )?;
        }
    }
    writeln!(out, "\n{heading}Line origins\n")?;
    if r.ranges.is_empty() {
        return writeln!(out, "No lines at this revision.");
    }
    if markdown {
        writeln!(
            out,
            "| Lines | Attribution | Evidence | Evidence revision | Origin class | Origin commit |\n|---|---|---|---|---|---|"
        )?;
    } else {
        writeln!(
            out,
            "Lines  Attribution  Evidence  Evidence revision  Origin class  Origin commit"
        )?;
    }
    for run in &r.ranges {
        let a = &run.attribution;
        let sep = if markdown { " | " } else { "  " };
        let border = if markdown { "|" } else { "" };
        writeln!(
            out,
            "{border}{}–{}{sep}{}{sep}{}{sep}{}{sep}{}{sep}{}{border}",
            run.first_line,
            run.last_line,
            a.class,
            a.source,
            a.revision,
            run.origin_class,
            run.origin_commit
        )?;
    }
    Ok(())
}

pub(crate) fn viewer_ranges<'a>(
    repo: &'a repo::Repository,
    file: &files::FileEntry,
    traced: &'a origins::FileOrigins,
    classes: &CommitIndex,
    notes: &BTreeMap<String, String>,
    trace: Option<&PinnedTrace>,
) -> Result<Vec<Range<'a>>, Failure> {
    let evidence = Evidence::load(repo, file, traced, trace, Some(notes))?;
    resolve_ranges(&repo.head, file, traced, classes, &evidence)
}

fn resolve_ranges<'a>(
    head: &'a str,
    entry: &files::FileEntry,
    traced: &'a origins::FileOrigins,
    origin_classes: &CommitIndex,
    evidence: &BTreeMap<String, Evidence<'_>>,
) -> Result<Vec<Range<'a>>, Failure> {
    let origins = &traced.origins;
    let line_ids = &origins.lines[0];
    let current = evidence.get(head);
    let mut ranges: Vec<Range> = Vec::new();
    for span in &traced.positions {
        let id = origins.commits[line_ids[span.head.start] as usize].as_str();
        let original = evidence.get(id);
        let commit = origin_classes
            .get(id)
            .ok_or_else(|| failed("unknown origin commit"))?;
        let origin_class = if commit.shallow_boundary {
            "unknown"
        } else {
            match commit.class {
                Class::AgentAttributed => "agent-attributed",
                Class::Automation => "bot",
                Class::Unsigned => "unsigned",
            }
        };
        for offset in span.head.clone() {
            let at_head = current.and_then(|e| e.at(head, entry.git_path(), offset));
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
    Ok(ranges)
}

fn failed(err: impl std::fmt::Display) -> Failure {
    Failure::new(EXIT_FAILURE, err.to_string())
}
