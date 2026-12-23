//! Translate exact commit origins into the two columns used by the map.

use std::collections::HashMap;

use crate::attribution::{self, Class};
use crate::bundle::SurvivingCounts;
use crate::files::Files;
use crate::history::History;
use crate::land;
use crate::repo::Repository;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error(transparent)]
    Trace(#[from] land::Error),
    #[error("surviving-line totals require complete history")]
    ShallowHistory,
}

/// Both inputs must come from the same pinned repository. The file listing
/// supplies the canonical bundle order, including entries with no text lines.
pub fn count(
    repo: &Repository,
    files: &Files,
    history: &History,
    jobs: usize,
) -> Result<SurvivingCounts, Error> {
    count_classes(repo, files, &commit_index(history), jobs)
}

/// The loopback server shares this lookup between its overview and file
/// reader. It can discard complete commit messages and author identities.
pub struct OriginCommit {
    pub class: Class,
    /// The committer's date in seconds since 1970.
    pub at: i64,
    pub shallow_boundary: bool,
    /// Process-local grouping key. Each file renumbers its authors before
    /// serialization. This key and the grouping email must never be exported.
    pub author_group: Option<usize>,
}

pub type CommitIndex = HashMap<String, OriginCommit>;

pub fn commit_index(history: &History) -> CommitIndex {
    let mut authors = HashMap::new();
    history
        .commits
        .iter()
        .map(|c| {
            let author_group = c.author_identity().map(|email| {
                let next = authors.len();
                *authors.entry(email).or_insert(next)
            });
            (
                c.id.clone(),
                OriginCommit {
                    class: attribution::of(c).class,
                    at: c.commit_time,
                    shallow_boundary: c.shallow_boundary,
                    author_group: author_group.filter(|_| !c.shallow_boundary),
                },
            )
        })
        .collect()
}

/// The counts of [`count`], for a caller that has the index already.
pub fn count_classes(
    repo: &Repository,
    files: &Files,
    commits: &CommitIndex,
    jobs: usize,
) -> Result<SurvivingCounts, Error> {
    // The two published counts imply that all remaining lines are unsigned.
    // They cannot represent the lines whose origins lie beyond a boundary.
    if repo.shallow {
        return Err(Error::ShallowHistory);
    }
    if let Some(counts) = without_tracing(files, commits) {
        return Ok(counts);
    }
    Ok(land::trace(repo, files, commits, jobs)?.counts())
}

/// Every origin is a reachable commit. If all reachable commits have the
/// same class, its count follows exactly from each HEAD line count, and
/// nothing has to be traced. `None` for a history with several classes.
pub fn without_tracing(files: &Files, commits: &CommitIndex) -> Option<SurvivingCounts> {
    let only = commits.values().next()?.class;
    if commits.values().any(|commit| commit.class != only) {
        return None;
    }
    let counts_for = |class| {
        files
            .entries
            .iter()
            .map(|file| {
                if only == class {
                    file.lines.max(0) as u64
                } else {
                    0
                }
            })
            .collect()
    };
    Some(SurvivingCounts {
        surviving_agent: counts_for(Class::AgentAttributed),
        surviving_automation: counts_for(Class::Automation),
    })
}
