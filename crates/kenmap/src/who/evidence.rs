//! Load only records attached to the selected line origins or the final image.

use std::collections::{BTreeMap, BTreeSet};

use fogline_core::files::{self, FileEntry};
use fogline_core::origins::FileOrigins;
use fogline_core::records::{self, Contributor, Records};
use fogline_core::repo::Repository;
use serde::Serialize;

use super::{Failure, failed};
use crate::trace::PinnedTrace;

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
pub(crate) struct Attribution<'a> {
    pub(crate) source: &'static str,
    pub(crate) class: &'static str,
    pub(crate) revision: &'a str,
}

pub(super) struct Evidence<'t> {
    pub(super) notes: Records,
    pub(super) trace: Option<&'t Records>,
}

impl<'t> Evidence<'t> {
    pub(super) fn load(
        repo: &Repository,
        file: &FileEntry,
        traced: &FileOrigins,
        trace: Option<&'t PinnedTrace>,
        pinned_notes: Option<&BTreeMap<String, String>>,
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
        let discovered;
        let notes = match pinned_notes {
            Some(notes) => notes,
            None => {
                discovered = records::note_index(repo, wanted.keys().copied()).map_err(failed)?;
                &discovered
            }
        };
        let mut evidence = BTreeMap::new();
        for (revision, paths) in wanted {
            let note = notes.get(revision);
            let trace_for_revision = trace.filter(|t| t.revision == revision).map(|t| &t.records);
            if note.is_none() && trace_for_revision.is_none() {
                continue;
            }
            let notes = if let Some(id) = note {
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
                crate::trace::read_optional_note(repo, revision, id, inventory, &paths)
                    .unwrap_or_default()
            } else {
                Records::new()
            };
            evidence.insert(
                revision.to_owned(),
                Self {
                    notes,
                    trace: trace_for_revision,
                },
            );
        }
        Ok(evidence)
    }

    pub(super) fn at<'a>(
        &self,
        revision: &'a str,
        path: &[u8],
        line: usize,
    ) -> Option<Attribution<'a>> {
        let lookup = |records: &Records| records.get(path).and_then(|r| records::at(r, line));
        let (source, contributor) =
            records::combine(lookup(&self.notes), self.trace.and_then(lookup))?;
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
            source: if class == "unknown" {
                "shallow-boundary"
            } else {
                "commit"
            },
            class,
            revision,
        }
    }
}
