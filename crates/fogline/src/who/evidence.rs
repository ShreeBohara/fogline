//! Load only records attached to the selected line origins or the final image.

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

use fogline_core::files::{self, FileEntry};
use fogline_core::origins::FileOrigins;
use fogline_core::records::{self, AgentTrace, Contributor, Records};
use fogline_core::repo::Repository;
use serde::Serialize;

use super::{Failure, failed};

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
pub(super) struct Attribution<'a> {
    source: &'static str,
    class: &'static str,
    revision: &'a str,
}

pub(super) struct Evidence {
    notes: Records,
    trace: Records,
}

impl Evidence {
    pub(super) fn load(
        repo: &Repository,
        file: &FileEntry,
        traced: &FileOrigins,
        trace_path: Option<&Path>,
    ) -> Result<BTreeMap<String, Self>, Failure> {
        // Several disjoint spans often refer to the same version of a file.
        // Read each available record once and keep only paths needed below.
        let mut wanted: BTreeMap<&str, BTreeSet<&[u8]>> = BTreeMap::new();
        wanted
            .entry(&repo.head)
            .or_default()
            .insert(file.git_path());
        for span in &traced.positions {
            let i = traced.origins.lines[0][span.head.start] as usize;
            wanted
                .entry(&traced.origins.commits[i])
                .or_default()
                .insert(&span.path);
        }
        let notes = records::note_index(repo, wanted.keys().copied()).map_err(failed)?;
        let mut trace = trace_path
            .map(AgentTrace::read)
            .transpose()
            .map_err(failed)?;
        if let Some(t) = &trace
            && !wanted.contains_key(t.revision())
        {
            return Err(failed(
                "Agent Trace must describe HEAD or an origin commit of the selected file",
            ));
        }
        let mut evidence = BTreeMap::new();
        for (revision, paths) in wanted {
            let note = notes.get(revision);
            let trace_for_revision = if trace.as_ref().is_some_and(|t| t.revision() == revision) {
                trace.take()
            } else {
                None
            };
            if note.is_none() && trace_for_revision.is_none() {
                continue;
            }
            let historical;
            let inventory = if revision == repo.head {
                std::slice::from_ref(file)
            } else {
                let mut snapshot = repo.clone();
                snapshot.head = revision.to_owned();
                historical = files::list_paths(&snapshot, &paths)
                    .map_err(|err| crate::scan::explain_listing(err, &snapshot))?;
                &historical.entries
            };
            let notes = note
                .map(|id| records::read_note(repo, id, inventory, &paths))
                .transpose()
                .map_err(failed)?
                .unwrap_or_default();
            let trace = trace_for_revision
                .map(|t| t.resolve(inventory, &paths))
                .transpose()
                .map_err(failed)?
                .unwrap_or_default();
            evidence.insert(revision.to_owned(), Self { notes, trace });
        }
        Ok(evidence)
    }

    pub(super) fn at<'a>(
        &self,
        revision: &'a str,
        path: &[u8],
        line: usize,
    ) -> Option<Attribution<'a>> {
        let lookup = |records: &Records| {
            let spans = records.get(path)?;
            spans
                .get(spans.partition_point(|s| s.lines.end <= line))
                .filter(|s| s.lines.contains(&line))
                .map(|s| s.contributor)
        };
        let (source, contributor) = match (lookup(&self.notes), lookup(&self.trace)) {
            (None, None) => return None,
            (Some(a), Some(b)) if a == b => ("both-records", a),
            (Some(Contributor::Unknown) | None, Some(b)) => ("agent-trace", b),
            (Some(a), Some(Contributor::Unknown) | None) => ("git-ai", a),
            (Some(_), Some(_)) => ("conflicting-records", Contributor::Unknown),
        };
        let class = match contributor {
            Contributor::Ai => "agent-attributed",
            Contributor::Human => "human",
            Contributor::Mixed => "mixed",
            Contributor::Unknown => "unknown",
        };
        Some(Attribution {
            source,
            class,
            revision,
        })
    }
}

impl<'a> Attribution<'a> {
    pub(super) fn is_decisive(&self) -> bool {
        self.class != "unknown" || self.source == "conflicting-records"
    }

    pub(super) fn from_commit(revision: &'a str, class: &'static str) -> Self {
        Self {
            source: "commit",
            class,
            revision,
        }
    }
}
