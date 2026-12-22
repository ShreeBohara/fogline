//! One graded answer per function per UTC day. Without this limit a wrong
//! answer could be followed straight away by the next guess, and every guess
//! eventually passes. The limit stops an honest person from guessing again;
//! it does not stop someone who cheats on purpose, who can delete the record
//! or point Fogline at a new state folder.
//!
//! A claim is a file in the state folder, locked while the answer is graded.
//! When the test gives a verdict, passed or failed, the claim is marked as
//! graded and the day's answer is used. Without a verdict (Docker stopped, the
//! exercise was closed, the test could not run, or the process ended early,
//! say with Ctrl-C) the file holds no mark, and the system releases the lock
//! when the process ends. Nothing was graded, so the person may try again.
//!
//! Claims are keyed by the function's path, name and code, not by the exercise
//! kind or test. A failed prediction therefore also closes the statement-order
//! exercise for that function until tomorrow. They are not keyed by repository
//! either: a shallow clone cannot tell which one it is, and the day's answer
//! has to be used there too. So a separate repository with the same function at
//! the same path shares the day's answer as well.
use super::schedule::{self, DAY};
use super::state;
use fogline_core::repo::Repository;
use std::fs::{File, OpenOptions, TryLockError};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

const BUSY: &str = "Another answer for this function is being graded. Wait for its result.";

/// Holds today's answer for a function while an answer is graded: the claim
/// file stays locked for as long as this value lives. Dropping it without
/// `keep`, at any early return, gives the day's answer back.
pub(super) struct Claim {
    file: File,
    record: serde_json::Value,
    kept: bool,
}

impl Claim {
    /// The test gave a verdict: marks the day's answer as used.
    pub(super) fn keep(mut self) -> Result<(), String> {
        self.record["graded"] = true.into();
        write(&mut self.file, &self.record)?;
        self.file.sync_all().map_err(|e| e.to_string())?;
        self.kept = true;
        Ok(())
    }
}

impl Drop for Claim {
    fn drop(&mut self) {
        if !self.kept {
            // An empty file is a free slot.
            let _ = self.file.set_len(0);
        }
        // Closing the file would release the lock too, but only once every
        // copy of it is closed, and a process this one starts holds a copy
        // for a moment. Unlocking releases it now.
        let _ = self.file.unlock();
    }
}

fn write(file: &mut File, record: &serde_json::Value) -> Result<(), String> {
    file.set_len(0)
        .and_then(|()| file.seek(SeekFrom::Start(0)))
        .and_then(|_| file.write_all(record.to_string().as_bytes()))
        .map_err(|e| e.to_string())
}

/// Whether a claim file holds the mark of a verdict.
fn graded(bytes: &[u8]) -> bool {
    serde_json::from_slice::<serde_json::Value>(bytes).is_ok_and(|record| record["graded"] == true)
}

fn slot(base: &Path, function: &str, day: u64) -> PathBuf {
    base.join(day.to_string()).join(format!("{function}.json"))
}

fn refusal(day: u64) -> Result<String, String> {
    // "Another copy" explains the refusal to someone who sees no practice
    // here: the answer can come from another project with the same function.
    Ok(format!(
        "This function already has a graded answer today, here or in another copy of this code. It can be graded again on {} UTC.",
        schedule::iso_date(day + 1)?
    ))
}

/// The day after `now`, when this function can next be graded.
pub(super) fn next_day(now: u64) -> Result<String, String> {
    schedule::iso_date(now / DAY + 1)
}

/// Refuses early, before any container runs, when today's answer is used.
pub(super) fn check(repo: &Repository, function: &str, now: u64) -> Result<(), String> {
    check_in(&state::shared(repo, "attempts")?, function, now)
}

/// Takes today's answer for this function.
pub(super) fn claim(
    repo: &Repository,
    function: &str,
    session: &str,
    now: u64,
) -> Result<Claim, String> {
    claim_in(&state::shared(repo, "attempts")?, function, session, now)
}

fn check_in(base: &Path, function: &str, now: u64) -> Result<(), String> {
    let day = now / DAY;
    // Windows refuses to read a file another process has locked. The claim
    // decides such a slot when the answer arrives.
    if std::fs::read(slot(base, function, day)).is_ok_and(|bytes| graded(&bytes)) {
        return Err(refusal(day)?);
    }
    Ok(())
}

// The file is never removed or replaced, so every process that opens it
// locks the same file, and only one at a time can hold the slot.
fn claim_in(base: &Path, function: &str, session: &str, now: u64) -> Result<Claim, String> {
    let day = now / DAY;
    let path = slot(base, function, day);
    state::create(path.parent().ok_or("Missing private state directory.")?)?;
    let mut options = OpenOptions::new();
    options.read(true).write(true).create(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&path).map_err(|e| e.to_string())?;
    match file.try_lock() {
        Ok(()) => {}
        Err(TryLockError::WouldBlock) => return Err(BUSY.into()),
        Err(TryLockError::Error(e)) => return Err(e.to_string()),
    }
    let mut bytes = Vec::new();
    (&file)
        .take(4096)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if graded(&bytes) {
        return Err(refusal(day)?);
    }
    let record = serde_json::json!({"session": session, "claimed_at": now});
    write(&mut file, &record)?;
    Ok(Claim {
        file,
        record,
        kept: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_verdict_uses_the_day_and_no_verdict_gives_it_back() {
        let state = tempfile::tempdir().unwrap();
        let base = state.path();
        let noon = 20_000 * DAY + DAY / 2;
        assert!(check_in(base, "f", noon).is_ok());
        // No verdict: dropping the claim releases it.
        drop(claim_in(base, "f", "a", noon).unwrap());
        assert!(check_in(base, "f", noon).is_ok());
        // A verdict keeps it for the rest of the UTC day.
        claim_in(base, "f", "b", noon).unwrap().keep().unwrap();
        let refused = check_in(base, "f", noon + 1).unwrap_err();
        assert!(refused.contains("again on 2024-10-05 UTC"), "{refused}");
        assert!(claim_in(base, "f", "c", noon + 2).is_err());
        // Another function and the next day are unaffected.
        assert!(check_in(base, "g", noon).is_ok());
        assert!(check_in(base, "f", noon + DAY).is_ok());
        assert_eq!(next_day(noon).unwrap(), "2024-10-05");
    }

    #[test]
    fn a_claim_left_without_a_verdict_is_free_and_one_being_graded_is_busy() {
        let state = tempfile::tempdir().unwrap();
        let base = state.path();
        let now = 20_000 * DAY;
        // What a process stopped by Ctrl-C leaves: its record, no verdict
        // mark, and no lock, which ended with the process.
        let path = slot(base, "f", now / DAY);
        state::create(path.parent().unwrap()).unwrap();
        std::fs::write(&path, r#"{"session":"a","claimed_at":1}"#).unwrap();
        assert!(check_in(base, "f", now).is_ok());
        let held = claim_in(base, "f", "b", now).unwrap();
        // While it is graded, a second answer waits for the verdict.
        assert_eq!(claim_in(base, "f", "c", now).err().as_deref(), Some(BUSY));
        drop(held);
        claim_in(base, "f", "d", now).unwrap().keep().unwrap();
        assert!(check_in(base, "f", now).is_err());
    }

    #[test]
    fn only_one_of_two_simultaneous_answers_is_graded() {
        let state = tempfile::tempdir().unwrap();
        let now = 20_000 * DAY;
        let won: usize = std::thread::scope(|scope| {
            let tabs: Vec<_> = (0..8)
                .map(|i| {
                    let base = state.path();
                    scope.spawn(move || {
                        claim_in(base, "f", &i.to_string(), now)
                            .and_then(Claim::keep)
                            .is_ok()
                    })
                })
                .collect();
            tabs.into_iter()
                .map(|tab| usize::from(tab.join().unwrap()))
                .sum()
        });
        assert_eq!(won, 1);
    }
}
