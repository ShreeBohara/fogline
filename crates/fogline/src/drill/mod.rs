//! Both entry points record observed test coverage during preflight and publish
//! a separate learner receipt after an answer passes in the isolated grader.
mod attempts;
pub(crate) mod coverage;
#[cfg(test)]
mod isolation;
mod literal;
pub mod mission;
mod receipts;
mod runner;
pub mod schedule;
mod snapshot;
mod state;
pub mod terminal;

use fogline_core::{files::Files, repo::Repository};
pub use mission::Answer;
use mission::Mission;
pub(crate) use receipts::verified_lines;
use runner::Sandbox;
use serde::Serialize;
use snapshot::Snapshot;
use std::collections::VecDeque;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

/// Raised when nobody waits for the work any more: the browser closed the
/// request because the person closed the exercise. Grading stops at the next
/// check, within 40 ms, and removes its container. The test decides, not the
/// page: if it has already ended, its verdict is recorded as usual.
#[derive(Clone, Default)]
pub struct Stop(Arc<AtomicBool>);

impl Stop {
    pub fn raise(&self) {
        self.0.store(true, Ordering::SeqCst);
    }

    pub fn raised(&self) -> bool {
        self.0.load(Ordering::SeqCst)
    }
}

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
    /// The other tests of the function that pass as the code stands, each
    /// with the identity its run reported.
    others: Vec<(mission::TestRun, String)>,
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
    /// After a wrong answer: the UTC day this function can be graded again.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retry_on: Option<String>,
    pub message: String,
}

const NO_VERDICT: &str = "The grader could not obtain a test verdict. No result was recorded.";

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
        stop: &Stop,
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
        let mut checked = false;
        for candidate in candidates.take(3) {
            if stop.raised() {
                return Err(StartError::Local(runner::CLOSED.into()));
            }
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
            // Every candidate is the same function. Refuse before any
            // container runs if today's answer for it is already used.
            if !checked {
                attempts::check(&self.repo, &candidate.function, schedule::now()?)
                    .map_err(StartError::Selection)?;
                checked = true;
            }
            if self.sandbox.is_none() {
                self.sandbox = Some(Sandbox::connect()?);
            }
            if self.snapshot.is_none() {
                self.snapshot = Some(Snapshot::new(&self.repo, &self.files)?);
            }
            let sandbox = self.sandbox.as_ref().expect("initialized sandbox");
            let snapshot = self.snapshot.as_ref().expect("initialized snapshot");
            match validate(sandbox, snapshot, &candidate, deadline, stop)? {
                Ok(case) => {
                    selected = Some((candidate, case));
                    break;
                }
                Err(unavailable) => reason = unavailable,
            }
        }
        let (m, case) = selected.ok_or(StartError::Selection(reason))?;
        let others = other_tests(
            self.sandbox.as_ref().expect("validated mission"),
            self.snapshot.as_ref().expect("validated mission"),
            &m,
            deadline,
            stop,
        )?;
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
            others,
        });
        Ok(started)
    }

    /// Grades one answer. An answer in the wrong form is refused without
    /// using anything. Otherwise the day's answer for the function is claimed
    /// first, and kept only if the test gives a verdict.
    pub fn grade(&mut self, id: &str, answer: &Answer, stop: &Stop) -> Result<Grade, String> {
        let index = self
            .sessions
            .iter()
            .position(|s| s.id == id)
            .ok_or("This exercise expired. Start it again.")?;
        let session = &self.sessions[index];
        let m = &session.mission;
        let edit = m.attempt(answer)?;
        let now = schedule::now()?;
        let claim = attempts::claim(&self.repo, &m.function, &session.id, now)?;
        let sandbox = self
            .sandbox
            .as_ref()
            .expect("started session has a sandbox");
        let judged = judge(
            sandbox,
            self.snapshot
                .as_ref()
                .expect("started session has a snapshot"),
            m,
            &session.case,
            &session.others,
            &edit,
            std::time::Instant::now() + std::time::Duration::from_secs(75),
            stop,
        )?;
        if let Judged::Failed { tests, other } = judged {
            // The test gave a verdict: today's answer for this function is
            // used, and this exercise accepts no other. Keep the claim before
            // anything else can fail, so a wrong answer is never retried.
            claim.keep()?;
            self.sessions.remove(index);
            let retry_on = attempts::next_day(now)?;
            let which = if other {
                "The selected test passed with that answer, but another test of this function in the same file failed"
            } else {
                "The project test failed with that answer"
            };
            return Ok(Grade {
                passed: false,
                tests,
                next_review: None,
                message: format!(
                    "{which}, so no practice was recorded. This function can be graded again on {retry_on} UTC."
                ),
                retry_on: Some(retry_on),
            });
        }
        let Judged::Passed(tests) = judged else {
            unreachable!("a failed answer returned above")
        };
        // If the receipt cannot be written, nothing was recorded: the claim
        // drops, so the answer can be graded again.
        let next_review = receipts::save(
            &self.repo,
            &self.files,
            &self.files.entries[session.file],
            m,
            &edit,
            sandbox.image_id(),
            &session.id,
        )?;
        claim.keep()?;
        self.sessions.remove(index);
        let message = if tests > 1 {
            format!(
                "Your answer passed the selected test and the {} other tests of this function in its file. Practice was recorded for the highlighted source range.",
                tests - 1
            )
        } else {
            "Your answer passed the selected test. Practice was recorded for the highlighted source range.".into()
        };
        Ok(Grade {
            passed: true,
            tests,
            next_review: Some(next_review),
            retry_on: None,
            message,
        })
    }
}

enum Judged {
    /// Every test passed: how many.
    Passed(u32),
    /// A test failed. `other` says it was not the selected test.
    Failed { tests: u32, other: bool },
}

const NOT_SAME_TEST: &str =
    "The grader could not confirm the same project test ran. No result was recorded.";

/// Runs an answer against the selected test, then against each other test of
/// the function that passed when the exercise was prepared. It passes only if
/// all of them pass. Any run without a verdict ends grading with no verdict.
#[allow(clippy::too_many_arguments)]
fn judge(
    sandbox: &Sandbox,
    snapshot: &Snapshot,
    m: &Mission,
    case: &str,
    others: &[(mission::TestRun, String)],
    edit: &mission::Edit,
    deadline: std::time::Instant,
    stop: &Stop,
) -> Result<Judged, String> {
    let mut tests = 0;
    let selected = std::iter::once((&m.test, case));
    let rest = others.iter().map(|(run, case)| (run, case.as_str()));
    for (position, (run, case)) in selected.chain(rest).enumerate() {
        let verdict = sandbox.run_until(snapshot, run, Some(edit), deadline, stop)?;
        if verdict.case.as_deref() != Some(case) {
            return Err(NOT_SAME_TEST.into());
        }
        match verdict.outcome.as_str() {
            "passed" if verdict.passed > 0 => tests += verdict.passed,
            "failed" if verdict.failed > 0 => {
                return Ok(Judged::Failed {
                    tests: verdict.failed,
                    other: position > 0,
                });
            }
            _ => return Err(verdict.reason.unwrap_or(NO_VERDICT).into()),
        }
    }
    Ok(Judged::Passed(tests))
}

/// The other tests of the function in the selected test's file that pass as
/// the code stands, so they can judge an answer that edits the function. One
/// that fails or does not run now could not tell a right answer from a wrong
/// one, so it is left out.
fn other_tests(
    sandbox: &Sandbox,
    snapshot: &Snapshot,
    m: &Mission,
    deadline: std::time::Instant,
    stop: &Stop,
) -> Result<Vec<(mission::TestRun, String)>, String> {
    let mut passing = vec![];
    for selector in &m.others {
        let run = mission::TestRun {
            selector: Some(selector.clone()),
            ..m.test.clone()
        };
        let baseline = sandbox.run_until(snapshot, &run, None, deadline, stop)?;
        if baseline.outcome == "passed"
            && let Some(case) = baseline.case
        {
            passing.push((run, case));
        }
    }
    Ok(passing)
}

// Infrastructure errors stop the request. A candidate rejected by a real test
// may have a better matching test, so the caller can try the next candidate.
fn validate(
    sandbox: &Sandbox,
    snapshot: &Snapshot,
    mission: &Mission,
    deadline: std::time::Instant,
    stop: &Stop,
) -> Result<Result<String, String>, String> {
    let run = |edit: Option<&mission::Edit>| {
        sandbox.run_until(snapshot, &mission.test, edit, deadline, stop)
    };
    let baseline = run(None)?;
    if baseline.outcome != "passed" {
        return Ok(Err(baseline
            .reason
            .unwrap_or(
                "The selected project test does not pass at this revision in the offline grader.",
            )
            .into()));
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
    // The baseline is the answer in place: an exercise only hides or
    // reorders code that is already there.
    let check = run(Some(mission.coverage_control()))?;
    if !check.confirms_target(&baseline) {
        return Ok(Err(
            "This test did not demonstrate that it exercises the selected function.".into(),
        ));
    }
    for control in mission.controls() {
        let wrong = run(Some(&control))?;
        if wrong.outcome != "failed" || wrong.case.as_ref() != Some(&case) {
            return Ok(Err(
                "The test could not distinguish a wrong answer for this function.".into(),
            ));
        }
    }
    Ok(Ok(case))
}
