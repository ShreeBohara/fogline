//! Translate exact commit origins into the two columns used by the map.

use std::collections::HashMap;

use crate::attribution::{self, Class};
use crate::bundle::SurvivingCounts;
use crate::files::Files;
use crate::history::History;
use crate::origins;
use crate::repo::Repository;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error(transparent)]
    Replay(#[from] origins::Error),
    #[error("surviving-line totals require complete history")]
    ShallowHistory,
    #[error("line origins disagree with the pinned history or file listing")]
    InconsistentSnapshot,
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
                    shallow_boundary: c.shallow_boundary,
                    author_group: author_group.filter(|_| !c.shallow_boundary),
                },
            )
        })
        .collect()
}

pub fn count_classes(
    repo: &Repository,
    files: &Files,
    classes: &CommitIndex,
    jobs: usize,
) -> Result<SurvivingCounts, Error> {
    // The two published counts imply that all remaining lines are unsigned.
    // They cannot represent the lines whose origins lie beyond a boundary.
    if repo.shallow {
        return Err(Error::ShallowHistory);
    }
    // Every origin is a reachable commit. If all reachable commits have
    // the same class, its count follows exactly from each HEAD line count.
    // Keep the full replay for mixed histories and for exact commit queries.
    if let Some(only) = classes.values().next().map(|c| c.class)
        && classes.values().all(|c| c.class == only)
    {
        let counts_for = |class| {
            files
                .entries
                .iter()
                .map(|f| {
                    if only == class {
                        f.lines.max(0) as u64
                    } else {
                        0
                    }
                })
                .collect()
        };
        return Ok(SurvivingCounts {
            surviving_agent: counts_for(Class::AgentAttributed),
            surviving_automation: counts_for(Class::Automation),
        });
    }
    let origins = origins::replay(repo, &files.entries, jobs)?;
    let indexed = origins
        .commits
        .iter()
        .map(|id| {
            classes
                .get(id.as_str())
                .map(|commit| commit.class)
                .ok_or(Error::InconsistentSnapshot)
        })
        .collect::<Result<Vec<_>, _>>()?;
    if origins.lines.len() != files.entries.len() {
        return Err(Error::InconsistentSnapshot);
    }
    let mut counts = SurvivingCounts {
        surviving_agent: Vec::with_capacity(files.entries.len()),
        surviving_automation: Vec::with_capacity(files.entries.len()),
    };
    for (file, lines) in files.entries.iter().zip(origins.lines) {
        if lines.len() as u64 != file.lines.max(0) as u64 {
            return Err(Error::InconsistentSnapshot);
        }
        let mut agent = 0;
        let mut bot = 0;
        for id in lines {
            match indexed
                .get(id as usize)
                .ok_or(Error::InconsistentSnapshot)?
            {
                Class::AgentAttributed => agent += 1,
                Class::Automation => bot += 1,
                Class::Unsigned => {}
            }
        }
        counts.surviving_agent.push(agent);
        counts.surviving_automation.push(bot);
    }
    Ok(counts)
}
