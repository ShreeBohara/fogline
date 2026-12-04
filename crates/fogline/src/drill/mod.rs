//! Both entry points record observed test coverage during preflight and publish
//! a separate learner receipt after an answer passes in the isolated grader.
pub(crate) mod coverage;
#[cfg(test)]
mod isolation;
pub mod mission;
mod receipts;
mod runner;
pub mod schedule;
mod snapshot;
mod state;
pub mod terminal;

use fogline_core::{files::Files, repo::Repository};
use mission::Mission;
pub(crate) use receipts::verified_lines;
use runner::Sandbox;
use serde::Serialize;
use snapshot::Snapshot;
use std::collections::VecDeque;
use std::sync::Arc;

pub enum StartError {
    Selection(String),
    Local(String),
}

impl From<String> for StartError {
    fn from(message: String) -> Self {
        Self::Local(message)
    }
}

pub struct Service {
    repo: Arc<Repository>,
    files: Arc<Files>,
    sandbox: Option<Sandbox>,
    snapshot: Option<Snapshot>,
    sessions: VecDeque<Session>,
}

// Readers can see previously saved evidence while another tab grades a test.
// Receipts are published atomically by the writer.
#[derive(Clone)]
pub(crate) struct ProofReader {
    repo: Arc<Repository>,
    files: Arc<Files>,
}

impl ProofReader {
    pub(crate) fn read(&self) -> Result<serde_json::Value, String> {
        let proofs = receipts::proofs(&self.repo, &self.files)?;
        // An unreadable coverage cache must not conceal durable learner evidence.
        let starters = coverage::starters(&self.repo, &self.files)
            .unwrap_or_else(|_| mission::starters(&self.files));
        Ok(serde_json::json!({"head":self.repo.head,"proofs":proofs,"starters":starters}))
    }
}

struct Session {
    id: String,
    file: usize,
    mission: Mission,
    case: String,
}

#[derive(Serialize)]
pub struct Started {
    pub id: String,
    pub prompt: mission::Prompt,
    pub test: mission::TestRun,
}

#[derive(Serialize)]
pub struct Grade {
    pub passed: bool,
    pub tests: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_review: Option<String>,
    pub message: String,
}

impl Service {
    pub fn new(repo: Arc<Repository>, files: Arc<Files>) -> Self {
        Self {
            repo,
            files,
            sandbox: None,
            snapshot: None,
            sessions: VecDeque::new(),
        }
    }

    pub(crate) fn proof_reader(&self) -> ProofReader {
        ProofReader {
            repo: self.repo.clone(),
            files: self.files.clone(),
        }
    }

    pub fn start(
        &mut self,
        file: usize,
        line: usize,
        kind: Option<&str>,
    ) -> Result<Started, StartError> {
        if line == 0 {
            return Err(StartError::Selection(
                "Choose a source line inside a function.".into(),
            ));
        }
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(90);
        let candidates = mission::candidates(&self.repo, &self.files, file, line, kind)
            .map_err(StartError::Selection)?;
        let mut reason =
            "No named project test was found for this function at the scanned revision.".to_owned();
        let mut selected = None;
        for candidate in candidates.take(3) {
            if std::time::Instant::now() >= deadline {
                break;
            }
            let candidate = match candidate {
                Ok(m) => m,
                Err(e) => {
                    reason = e;
                    continue;
                }
            };
            if self.sandbox.is_none() {
                self.sandbox = Some(Sandbox::connect()?);
            }
            if self.snapshot.is_none() {
                self.snapshot = Some(Snapshot::new(&self.repo, &self.files)?);
            }
            let sandbox = self.sandbox.as_ref().expect("initialized sandbox");
            let snapshot = self.snapshot.as_ref().expect("initialized snapshot");
            match validate(sandbox, snapshot, &candidate, deadline)? {
                Ok(case) => {
                    selected = Some((candidate, case));
                    break;
                }
                Err(unavailable) => reason = unavailable,
            }
        }
        let (m, case) = selected.ok_or(StartError::Selection(reason))?;
        coverage::observe(
            &self.repo,
            &self.files,
            file,
            &m,
            &case,
            self.sandbox.as_ref().expect("validated mission").image_id(),
        )?;
        let mut bytes = [0; 16];
        getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
        let id = format!("{:032x}", u128::from_be_bytes(bytes));
        let started = Started {
            id: id.clone(),
            prompt: m.prompt.clone(),
            test: m.test.clone(),
        };
        if self.sessions.len() >= 16 {
            self.sessions.pop_front();
        }
        self.sessions.push_back(Session {
            id,
            file,
            mission: m,
            case,
        });
        Ok(started)
    }

    pub fn grade(&mut self, id: &str, answer: &[usize]) -> Result<Grade, String> {
        let index = self
            .sessions
            .iter()
            .position(|s| s.id == id)
            .ok_or("This exercise expired. Start it again.")?;
        let session = &self.sessions[index];
        let m = &session.mission;
        let edit = m.attempt(answer)?;
        let sandbox = self
            .sandbox
            .as_ref()
            .expect("started session has a sandbox");
        let verdict = sandbox.run(
            self.snapshot
                .as_ref()
                .expect("started session has a snapshot"),
            &m.test,
            Some(&edit),
        )?;
        if verdict.case.as_deref() != Some(session.case.as_str()) {
            return Err(
                "The grader could not confirm the same project test ran. No result was recorded."
                    .into(),
            );
        }
        match verdict.outcome.as_str() {
            "passed" if verdict.passed > 0 => {
                let next_review = receipts::save(
                    &self.repo,
                    &self.files,
                    &self.files.entries[session.file],
                    m,
                    &edit,
                    sandbox.image_id(),
                    &session.id,
                )?;
                self.sessions.remove(index);
                Ok(Grade {
                    passed: true,
                    tests: verdict.passed,
                    next_review: Some(next_review),
                    message:
                        "Your answer passed the selected test. Practice was recorded for the highlighted source range."
                            .into(),
                })
            }
            "failed" if verdict.failed > 0 => Ok(Grade {
                passed: false,
                tests: verdict.failed,
                next_review: None,
                message: "The project test failed with that answer. Try again.".into(),
            }),
            _ => Err(verdict.reason.unwrap_or_else(|| {
                "The grader could not obtain a test verdict. No result was recorded.".into()
            })),
        }
    }
}

// Infrastructure errors stop the request. A candidate rejected by a real test
// may have a better matching test, so the caller can try the next candidate.
fn validate(
    sandbox: &Sandbox,
    snapshot: &Snapshot,
    mission: &Mission,
    deadline: std::time::Instant,
) -> Result<Result<String, String>, String> {
    let baseline = sandbox.run_before(snapshot, &mission.test, None, deadline)?;
    if baseline.outcome != "passed" {
        return Ok(Err(baseline.reason.unwrap_or_else(|| {
            "The selected project test does not pass at this revision in the offline grader.".into()
        })));
    }
    let Some(case) = baseline
        .case
        .clone()
        .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
    else {
        return Ok(Err(
            "The grader did not identify a single executed project test.".into(),
        ));
    };
    let original = mission.baseline();
    let correct = mission.attempt(mission.solution())?;
    if original.path != correct.path || original.contents != correct.contents {
        let good = sandbox.run_before(snapshot, &mission.test, Some(&correct), deadline)?;
        if good.outcome != "passed" || good.case.as_ref() != Some(&case) {
            return Ok(Err(
                "The intended answer could not pass the same project test.".into(),
            ));
        }
    }
    let check = sandbox.run_before(
        snapshot,
        &mission.test,
        Some(mission.coverage_control()),
        deadline,
    )?;
    if !check.confirms_target(&baseline) {
        return Ok(Err(
            "This test did not demonstrate that it exercises the selected function.".into(),
        ));
    }
    let wrong = sandbox.run_before(snapshot, &mission.test, Some(&mission.control()), deadline)?;
    if wrong.outcome != "failed" || wrong.case.as_ref() != Some(&case) {
        return Ok(Err(
            "The test could not distinguish a control answer for this function.".into(),
        ));
    }
    Ok(Ok(case))
}
