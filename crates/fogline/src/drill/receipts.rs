//! Each passed session publishes one immutable receipt. Legacy region-keyed
//! receipts remain valid observations at their last recorded timestamp.
use super::mission::{Edit, MAX_ASSERTION_BYTES, Mission};
use super::schedule;
use super::state::{self, Folder};
use fogline_core::{
    files::{FileEntry, Files},
    repo::Repository,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::Path;

const MAX_RECEIPT_BYTES: u64 = 65_536;

#[derive(Serialize, Deserialize, PartialEq, Eq)]
pub(super) struct Receipt {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    /// Which repository this is. Absent when that was not known: in a shallow
    /// clone, and in receipts written before this field existed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub first_commit: Option<String>,
    pub head: String,
    pub path: String,
    pub blob: String,
    pub symbol: String,
    pub first: usize,
    pub last: usize,
    pub kind: String,
    pub test: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub test_blob: Option<String>,
    pub selector: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub test_line: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub assertion: Option<String>,
    pub passed_tests: u32,
    pub recorded_at: u64,
    pub image: String,
}

#[derive(Serialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "camelCase")]
pub struct Proof {
    pub file: usize,
    pub first: usize,
    pub last: usize,
    pub symbol: String,
    pub test: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub selector: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub test_line: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub assertion: Option<String>,
}

pub(super) fn save(
    repo: &Repository,
    files: &Files,
    entry: &FileEntry,
    mission: &Mission,
    edit: &Edit,
    image: &str,
    session_id: &str,
) -> Result<String, String> {
    let dir = state::directory(repo, "proofs")?;
    let now = schedule::now()?;
    let test = mission.test.pinned_test(files)?;
    let receipt = Receipt {
        session_id: Some(session_id.to_owned()),
        first_commit: state::first_commit(repo)?,
        head: repo.head.clone(),
        path: entry.path.clone(),
        blob: entry.blob_id.clone(),
        symbol: mission.prompt.symbol.clone(),
        first: mission.prompt.start,
        last: mission.prompt.end,
        kind: mission.prompt.kind.clone(),
        test: test.path.clone(),
        test_blob: Some(test.blob_id.clone()),
        selector: mission.test.selector.clone(),
        test_line: Some(mission.test_line),
        assertion: mission.passing_assertion(edit),
        passed_tests: 1,
        recorded_at: now,
        image: image.to_owned(),
    };
    append(&dir, &receipt)?;
    // The receipt is durable before the schedule is calculated. A retry of
    // this session can recover from an interrupted read without adding credit.
    let events = read(repo)?;
    schedule::next_date(&events, &receipt, now)
}

fn append(dir: &std::path::Path, receipt: &Receipt) -> Result<(), String> {
    let id = receipt
        .session_id
        .as_deref()
        .ok_or("Missing exercise session ID.")?;
    let name = dir.join(format!("{}.json", state::digest(id.as_bytes())));
    let bytes = serde_json::to_vec(receipt).map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_RECEIPT_BYTES
        || receipt
            .assertion
            .as_ref()
            .is_some_and(|s| s.len() > MAX_ASSERTION_BYTES)
    {
        return Err("Exercise metadata exceeds the local receipt size limit.".into());
    }
    if state::publish(&name, &bytes)? {
        return Ok(());
    }
    if !fs::symlink_metadata(&name)
        .map_err(|e| e.to_string())?
        .is_file()
    {
        return Err("The existing receipt is not a regular file.".into());
    }
    let mut prior = read_record(&name)?.ok_or("The existing receipt is damaged.")?;
    // A retry can occur on a later day. All evidence, including the assertion
    // and test location, must still describe the original completed session.
    prior.recorded_at = receipt.recorded_at;
    if &prior == receipt {
        Ok(())
    } else {
        Err("Conflicting receipt already exists for this exercise session.".into())
    }
}

fn read_record(path: &std::path::Path) -> Result<Option<Receipt>, String> {
    let mut bytes = Vec::new();
    fs::File::open(path)
        .and_then(|f| f.take(MAX_RECEIPT_BYTES + 1).read_to_end(&mut bytes))
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_RECEIPT_BYTES {
        return Ok(None);
    }
    Ok(serde_json::from_slice::<Receipt>(&bytes).ok().filter(|r| {
        r.assertion
            .as_ref()
            .is_none_or(|text| text.len() <= MAX_ASSERTION_BYTES)
    }))
}

/// Every receipt that can count at this revision, whichever checkout wrote
/// it. A receipt from another revision counts wherever its test is still
/// byte-identical: after a squash merge, an amended commit or a rebase as much
/// as on a descendant. `proofs` and `verified_lines` then also require the
/// same source blob, so credit only ever lands on code identical to what was
/// practised.
///
/// A receipt that names another repository never counts. When the receipt or
/// this checkout cannot name its repository, the identical files decide alone.
pub(super) fn read(repo: &Repository) -> Result<Vec<Receipt>, String> {
    let here = state::first_commit(repo)?;
    let mut all = Vec::new();
    for folder in state::folders(repo, "proofs")? {
        all.append(&mut folder.or_skip(read_folder(&folder, repo))?);
    }
    // The same commit is the same repository.
    let (mut events, mut other): (Vec<_>, Vec<_>) =
        all.into_iter().partition(|r| r.head == repo.head);
    other.retain(|r| {
        r.test_blob.is_some()
            && (r.first_commit.is_none() || here.is_none() || r.first_commit == here)
    });
    if !other.is_empty() {
        let paths: BTreeSet<_> = other.iter().map(|r| r.test.as_bytes()).collect();
        let files = fogline_core::files::list_paths(repo, &paths).map_err(|e| e.to_string())?;
        let tests: HashMap<_, _> = files
            .entries
            .iter()
            .map(|e| (e.git_path(), e.blob_id.as_str()))
            .collect();
        other.retain(|r| {
            tests
                .get(r.test.as_bytes())
                .copied()
                .is_some_and(|id| Some(id) == r.test_blob.as_deref())
        });
        events.append(&mut other);
    }
    // One session is one event, even if two folders hold its receipt.
    let mut seen = HashSet::new();
    events.retain(|r| {
        r.session_id
            .as_ref()
            .is_none_or(|id| seen.insert((id.clone(), r.head.clone())))
    });
    Ok(events)
}

/// The receipts in one folder, from every revision it holds.
fn read_folder(folder: &Folder, repo: &Repository) -> Result<Vec<Receipt>, String> {
    let mut found = Vec::new();
    for item in fs::read_dir(&folder.path).map_err(|e| e.to_string())? {
        let item = item.map_err(|e| e.to_string())?;
        let name = item.file_name();
        let Some(head) = name.to_str() else { continue };
        if head.len() == repo.head.len()
            && head.bytes().all(|b| b.is_ascii_hexdigit())
            && item.file_type().map_err(|e| e.to_string())?.is_dir()
        {
            found.append(&mut folder.or_skip(read_revision(folder, &item.path(), head))?);
        }
    }
    Ok(found)
}

/// The receipts of one revision, in its subfolder `dir`.
fn read_revision(folder: &Folder, dir: &Path, head: &str) -> Result<Vec<Receipt>, String> {
    let mut result = Vec::new();
    for item in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let item = item.map_err(|e| e.to_string())?;
        if item.path().extension().is_none_or(|ext| ext != "json")
            || !item.file_type().map_err(|e| e.to_string())?.is_file()
        {
            continue;
        }
        if let Some(receipt) = folder.or_skip(read_record(&item.path()))?
            && receipt.head == head
            && receipt.passed_tests > 0
            && receipt.first > 0
            && receipt.last >= receipt.first
            // Git stops with an error on a path that leads out of the
            // repository, and one odd receipt would hide all the others.
            && super::snapshot::safe_path(&receipt.path)
            && super::snapshot::safe_path(&receipt.test)
        {
            result.push(receipt);
        }
    }
    Ok(result)
}

pub(super) fn proofs(repo: &Repository, files: &Files) -> Result<Vec<Proof>, String> {
    let receipts = read(repo)?;
    if receipts.is_empty() {
        return Ok(Vec::new());
    }
    let ids: HashMap<_, _> = files
        .entries
        .iter()
        .enumerate()
        .map(|(i, f)| (f.path.as_str(), (i, f)))
        .collect();
    let mut proofs = Vec::new();
    for r in receipts {
        if let Some(&(i, f)) = ids.get(r.path.as_str())
            && f.blob_id == r.blob
            && r.last <= usize::try_from(f.lines).unwrap_or(0)
        {
            proofs.push(Proof {
                file: i,
                first: r.first,
                last: r.last,
                symbol: r.symbol,
                test: r.test,
                selector: r.selector,
                test_line: r.test_line,
                // Receipts recorded before 2026-12-19 hold the assertion with
                // the answer in it. They are shown without the assertion.
                assertion: r.assertion.filter(|text| text.contains("<?>")),
            });
        }
    }
    proofs.sort_unstable();
    proofs.dedup();
    Ok(proofs)
}

pub(crate) fn verified_lines(repo: &Repository, file: &FileEntry) -> Result<usize, String> {
    let mut ranges: Vec<_> = read(repo)?
        .into_iter()
        .filter(|r| {
            r.path == file.path
                && r.blob == file.blob_id
                && r.last <= usize::try_from(file.lines).unwrap_or(0)
        })
        .map(|r| (r.first, r.last))
        .collect();
    ranges.sort_unstable();
    let mut end = 0;
    let mut total = 0;
    for (first, last) in ranges {
        if last > end {
            total += last - first.max(end + 1) + 1;
            end = last;
        }
    }
    Ok(total)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn example(session: &str, day: u64) -> Receipt {
        Receipt {
            session_id: Some(session.to_owned()),
            first_commit: None,
            head: "a".repeat(40),
            path: "src/parser.rs".into(),
            blob: "b".repeat(40),
            symbol: "parse".into(),
            first: 2,
            last: 6,
            kind: "parsons".into(),
            test_line: None,
            assertion: None,
            test_blob: None,
            test: "tests/parser.rs".into(),
            selector: Some("parses_an_empty_file".into()),
            passed_tests: 1,
            recorded_at: day * 86_400,
            image: "sha256:".to_owned() + &"c".repeat(64),
        }
    }

    /// The receipts in `dir`, read as this checkout's own folder.
    fn stored(dir: &Path, head: &str) -> Vec<Receipt> {
        let own = Folder {
            path: dir.to_owned(),
            own: true,
        };
        read_revision(&own, dir, head).unwrap()
    }

    #[test]
    fn receipt_size_and_assertion_limits_apply_when_reading_and_retrying() {
        let dir = tempfile::tempdir().unwrap();
        let mut receipt = example("local-session", 20_000);
        let file = dir
            .path()
            .join(format!("{}.json", state::digest(b"local-session")));
        receipt.assertion = Some("é".repeat(MAX_ASSERTION_BYTES / 2));
        append(dir.path(), &receipt).unwrap();
        let mut bytes = fs::read(&file).unwrap();
        bytes.resize(MAX_RECEIPT_BYTES as usize, b' ');
        fs::write(&file, &bytes).unwrap();
        assert_eq!(stored(dir.path(), &receipt.head).len(), 1);
        append(dir.path(), &receipt).unwrap();
        bytes.push(b' ');
        fs::write(&file, bytes).unwrap();
        assert!(stored(dir.path(), &receipt.head).is_empty());
        assert!(append(dir.path(), &receipt).is_err());

        receipt.assertion.as_mut().unwrap().push('x');
        fs::write(&file, serde_json::to_vec(&receipt).unwrap()).unwrap();
        assert!(stored(dir.path(), &receipt.head).is_empty());
        assert!(append(dir.path(), &receipt).is_err());
    }

    #[test]
    fn concurrent_and_repeated_passes_publish_one_complete_event_per_session() {
        use std::sync::Barrier;
        let dir = tempfile::tempdir().unwrap();
        let day = 20_000;
        let barrier = Barrier::new(8);
        std::thread::scope(|scope| {
            for i in 0..8 {
                let barrier = &barrier;
                let dir = dir.path();
                scope.spawn(move || {
                    // Two independent writers attempt each of four sessions.
                    let receipt = example(&format!("{:032x}", i / 2), day);
                    barrier.wait();
                    append(dir, &receipt).unwrap();
                });
            }
        });
        let target = example(&format!("{:032x}", 0), day);
        let receipts = stored(dir.path(), &target.head);
        assert_eq!(receipts.len(), 4);
        let expected_due = schedule::next_date(&receipts[..1], &target, day * 86_400).unwrap();
        assert_eq!(
            schedule::next_date(&receipts, &target, day * 86_400).unwrap(),
            expected_due
        );
        let mut conflicting = target;
        conflicting.last += 1;
        assert!(append(dir.path(), &conflicting).is_err());
        let mut retried = example(&format!("{:032x}", 0), day + 1);
        retried.assertion = Some("changed assertion".into());
        assert!(append(dir.path(), &retried).is_err());
        retried.assertion = None;
        append(dir.path(), &retried).unwrap();
        let prior = stored(dir.path(), &retried.head);
        assert!(prior.iter().all(|r| r.recorded_at == day * 86_400));
        retried.session_id = Some("e".repeat(32));
        append(dir.path(), &retried).unwrap();
        let continued = stored(dir.path(), &retried.head);
        assert_eq!(continued.len(), 5);
        assert_ne!(
            schedule::next_date(&continued, &retried, retried.recorded_at).unwrap(),
            expected_due
        );

        let metadata = fs::read_dir(dir.path())
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .metadata()
            .unwrap();
        println!("One serialized session receipt: {} bytes", metadata.len());
    }
}
