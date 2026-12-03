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
    #[error("line origins disagree with the pinned history or file listing")]
    InconsistentSnapshot,
}

/// Both inputs must come from the same pinned repository. The file listing
/// supplies the canonical bundle order, including entries with no text lines.
pub fn count(
    repo: &Repository,
    files: &Files,
    history: &History,
) -> Result<SurvivingCounts, Error> {
    let origins = origins::replay(repo, &files.entries)?;
    let classes: HashMap<_, _> = history
        .commits
        .iter()
        .map(|c| (c.id.as_str(), attribution::of(c).class))
        .collect();
    let indexed = origins
        .commits
        .iter()
        .map(|id| {
            classes
                .get(id.as_str())
                .copied()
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
