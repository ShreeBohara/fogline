//! What the lines at HEAD say about their commits, for the two files that
//! need it: `surviving.json` (two counts per file) and `land.json` (every
//! line).
//!
//! Finding the commit of every line is the slowest step of a map. The live
//! server is asked for both files at about the same time, so they share one
//! trace: whoever asks first runs it, and the other waits for its result.

use std::sync::{Arc, OnceLock};

use kenmap_core::bundle::SurvivingCounts;
use kenmap_core::files::Files;
use kenmap_core::land::Land;
use kenmap_core::repo::Repository;
use kenmap_core::surviving::{self, CommitIndex};

use super::line_cache;

pub(super) struct LineFacts {
    repo: Arc<Repository>,
    files: Arc<Files>,
    commits: Arc<CommitIndex>,
    jobs: usize,
    /// The trace without shapes, once it has run.
    traced: OnceLock<Result<Land, String>>,
}

impl LineFacts {
    pub(super) fn new(
        repo: Arc<Repository>,
        files: Arc<Files>,
        commits: Arc<CommitIndex>,
        jobs: usize,
    ) -> Self {
        Self {
            repo,
            files,
            commits,
            jobs,
            traced: OnceLock::new(),
        }
    }

    fn traced(&self) -> Result<&Land, String> {
        self.traced
            .get_or_init(|| line_cache::read(&self.repo, &self.files, &self.commits, self.jobs))
            .as_ref()
            .map_err(Clone::clone)
    }

    /// The lines of each file that belong to agents and to bots. The caller
    /// checks that the clone is not shallow: these two counts have no place
    /// for a line whose commit is unknown.
    pub(super) fn surviving(&self) -> Result<SurvivingCounts, String> {
        // A repository without any mark needs no trace for this answer.
        match surviving::without_tracing(&self.files, &self.commits) {
            Some(counts) => Ok(counts),
            None => Ok(self.traced()?.counts()),
        }
    }

    /// The bytes of `land.json`. `shapes` adds the outline of the source.
    pub(super) fn land(&self, shapes: bool) -> Result<Vec<u8>, String> {
        let traced = self.traced()?;
        let result = if shapes {
            let mut land = traced.clone();
            land.add_shapes(&self.repo, &self.files)
                .map_err(|err| err.to_string())?;
            serde_json::to_vec(&land)
        } else {
            serde_json::to_vec(traced)
        };
        result.map_err(|err| err.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use kenmap_core::{files, history, repo};
    use kenmap_testkit::{Identity, RepoBuilder};

    #[test]
    fn land_holds_nothing_that_names_a_commit_or_a_person() {
        let fixture = RepoBuilder::new().unwrap();
        let person = Identity {
            name: "Secret Person",
            email: "secret@example.invalid",
        };
        fixture.write("hidden_name.py", "  secret_code\n").unwrap();
        let commit = fixture
            .commit(person, 1_700_000_000, "secret message")
            .unwrap();
        let fixture = fixture.finish().unwrap();
        let repo = repo::discover(&fixture.path()).unwrap();
        let files = files::list(&repo).unwrap();
        let commits = surviving::commit_index(&history::read(&repo, 1).unwrap());
        let facts = LineFacts::new(Arc::new(repo), Arc::new(files), Arc::new(commits), 1);

        // Comparing the whole text leaves no place for anything else.
        let text = |shapes| String::from_utf8(facts.land(shapes).unwrap()).unwrap();
        let start = r#"{"schema":"kenmap.land/0","before":1624924800,"commits":{"at":[1699920000],"class":[0]},"files":[{"spans":[1,0]"#;
        // What an export writes without --include-source, and with it.
        assert_eq!(text(false), format!("{start}}}]}}"));
        assert_eq!(text(true), format!(r#"{start},"shape":"Ag0="}}]}}"#));
        assert!(!text(true).contains(&commit[..7]));
        assert_eq!(facts.surviving().unwrap().surviving_agent, [0]);
    }
}
