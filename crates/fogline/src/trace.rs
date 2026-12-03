//! Pin an explicitly supplied Agent Trace in the tree it describes. Keep
//! only path ranges and contributor classes; the input file can change after
//! open without changing the map.

use std::collections::BTreeSet;
use std::path::Path;

use fogline_core::files::{self, FileEntry};
use fogline_core::history::History;
use fogline_core::origins::FileOrigins;
use fogline_core::records::{self, AgentTrace, Records};
use fogline_core::repo::Repository;

use crate::{EXIT_FAILURE, EXIT_USAGE, Failure, scan};

pub struct PinnedTrace {
    pub revision: String,
    pub records: Records,
}

/// A discovered note is optional. Discard its entire projection if any of its
/// selected ranges or metadata are unreadable. Explicit trace inputs stay strict.
pub(crate) fn read_optional_note(
    repo: &Repository,
    revision: &str,
    blob: &str,
    inventory: &[FileEntry],
    paths: &BTreeSet<&[u8]>,
) -> Option<Records> {
    match records::read_note(repo, blob, inventory, paths) {
        Ok(records) => Some(records),
        Err(error) => {
            eprintln!("fogline: skipped Git AI note at {revision}: {error}");
            None
        }
    }
}

impl PinnedTrace {
    pub fn for_map(
        path: &Path,
        repo: &Repository,
        files: &[FileEntry],
        history: Option<&History>,
    ) -> Result<Self, Failure> {
        let history = history.ok_or_else(|| {
            Failure::new(
                EXIT_USAGE,
                "--agent-trace requires history; omit --history none",
            )
        })?;
        let trace = AgentTrace::read(path).map_err(failed)?;
        if !history.commits.iter().any(|c| c.id == trace.revision()) {
            return Err(Failure::new(
                EXIT_USAGE,
                "Agent Trace must describe the scanned commit or a reachable ancestor",
            ));
        }
        Self::project(repo, files, &trace, &trace.paths())
    }

    pub fn for_file(
        path: &Path,
        repo: &Repository,
        file: &FileEntry,
        traced: &FileOrigins,
    ) -> Result<Self, Failure> {
        let trace = AgentTrace::read(path).map_err(failed)?;
        let mut paths = BTreeSet::new();
        if trace.revision() == repo.head {
            paths.insert(file.git_path());
        }
        for span in &traced.positions {
            let commit = traced.origins.lines[0][span.head.start] as usize;
            if traced.origins.commits[commit] == trace.revision() {
                paths.insert(span.path.as_ref());
            }
        }
        if paths.is_empty() {
            return Err(Failure::new(
                EXIT_USAGE,
                "Agent Trace must describe HEAD or an origin commit of the selected file",
            ));
        }
        Self::project(repo, std::slice::from_ref(file), &trace, &paths)
    }

    fn project(
        repo: &Repository,
        files: &[FileEntry],
        trace: &AgentTrace,
        paths: &BTreeSet<&[u8]>,
    ) -> Result<Self, Failure> {
        let historical;
        let inventory = if repo.head == trace.revision() {
            files
        } else {
            let mut snapshot = repo.clone();
            snapshot.head = trace.revision().to_owned();
            historical = files::list_paths(&snapshot, paths)
                .map_err(|e| scan::explain_listing(e, &snapshot))?;
            &historical.entries
        };
        Ok(Self {
            revision: trace.revision().to_owned(),
            records: trace.resolve(inventory, paths).map_err(failed)?,
        })
    }
}

fn failed(error: records::Error) -> Failure {
    Failure::new(EXIT_FAILURE, error.to_string())
}
