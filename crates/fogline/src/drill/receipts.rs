//! Each passed session publishes one immutable receipt. Legacy region-keyed
//! receipts remain valid observations at their last recorded timestamp.
use super::mission::Mission;
use super::schedule;
use fogline_core::{
    files::{FileEntry, Files},
    repo::Repository,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::io::{self, Read, Write};
use std::path::PathBuf;

const MAX_RECEIPT_BYTES: u64 = 65_536;

#[derive(Serialize, Deserialize)]
pub(super) struct Receipt {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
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
    pub passed_tests: u32,
    pub recorded_at: u64,
    pub image: String,
}

#[derive(Serialize)]
pub struct Proof {
    pub file: usize,
    pub first: usize,
    pub last: usize,
}

fn digest(bytes: &[u8]) -> String {
    use std::fmt::Write as _;
    let mut out = String::with_capacity(64);
    for byte in Sha256::digest(bytes) {
        write!(out, "{byte:02x}").expect("write to String");
    }
    out
}

fn directory(repo: &Repository) -> Result<PathBuf, String> {
    let location = std::env::var_os("FOGLINE_STATE_DIR")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("XDG_STATE_HOME").map(|p| PathBuf::from(p).join("fogline")))
        .or_else(|| std::env::var_os("LOCALAPPDATA").map(|p| PathBuf::from(p).join("Fogline")))
        .or_else(|| std::env::var_os("HOME").map(|p| PathBuf::from(p).join(".local/state/fogline")))
        .filter(|p| p.is_absolute())
        .ok_or("An absolute local state directory is required for exercise receipts.")?;
    let physical = repo.root.canonicalize().map_err(|e| e.to_string())?;
    let key = digest(physical.as_os_str().as_encoded_bytes());
    let path = location.join("proofs").join(key).join(&repo.head);
    crate::out::outside_repository(&path, repo).map_err(|e| e.message)
}

pub(super) fn save(
    repo: &Repository,
    files: &Files,
    entry: &FileEntry,
    mission: &Mission,
    passed_tests: u32,
    image: &str,
    session_id: &str,
) -> Result<String, String> {
    let dir = directory(repo)?;
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(&dir).map_err(|e| e.to_string())?;
    let now = schedule::now()?;
    let test = if mission.test.cwd == "." {
        mission.test.path.clone()
    } else {
        format!("{}/{}", mission.test.cwd, mission.test.path)
    };
    let test_blob = files
        .entries
        .binary_search_by(|f| f.git_path().cmp(test.as_bytes()))
        .ok()
        .map(|i| files.entries[i].blob_id.clone())
        .ok_or("The selected test is missing from the pinned tree.")?;
    let receipt = Receipt {
        session_id: Some(session_id.to_owned()),
        head: repo.head.clone(),
        path: entry.path.clone(),
        blob: entry.blob_id.clone(),
        symbol: mission.prompt.symbol.clone(),
        first: mission.prompt.start,
        last: mission.prompt.end,
        kind: mission.prompt.kind.clone(),
        test,
        test_blob: Some(test_blob),
        selector: mission.test.selector.clone(),
        passed_tests,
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
    let name = dir.join(format!("{}.json", digest(id.as_bytes())));
    let bytes = serde_json::to_vec(receipt).map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_RECEIPT_BYTES {
        return Err("Exercise metadata exceeds the local receipt size limit.".into());
    }
    let mut file = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
    file.write_all(&bytes).map_err(|e| e.to_string())?;
    file.flush()
        .and_then(|_| file.as_file().sync_all())
        .map_err(|e| e.to_string())?;
    match file.persist_noclobber(&name) {
        Ok(_) => Ok(()),
        Err(e) if e.error.kind() == io::ErrorKind::AlreadyExists => {
            let old = fs::File::open(name).map_err(|e| e.to_string())?;
            let prior: Receipt = serde_json::from_reader(old.take(MAX_RECEIPT_BYTES + 1))
                .map_err(|e| e.to_string())?;
            if prior.session_id == receipt.session_id
                && prior.head == receipt.head
                && prior.path == receipt.path
                && prior.blob == receipt.blob
                && prior.symbol == receipt.symbol
                && prior.first == receipt.first
                && prior.last == receipt.last
                && prior.kind == receipt.kind
                && prior.test == receipt.test
                && prior.selector == receipt.selector
            {
                Ok(())
            } else {
                Err("Conflicting receipt already exists for this exercise session.".into())
            }
        }
        Err(e) => Err(e.error.to_string()),
    }
}

pub(super) fn read(repo: &Repository) -> Result<Vec<Receipt>, String> {
    let current = directory(repo)?;
    let mut events = read_dir(&current, &repo.head)?;
    let family = current
        .parent()
        .ok_or("Local receipt folder has no parent.")?;
    let revisions = match fs::read_dir(family) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(events),
        Err(e) => return Err(e.to_string()),
    };
    let mut prior = Vec::new();
    for item in revisions {
        let item = item.map_err(|e| e.to_string())?;
        let name = item.file_name();
        let Some(head) = name.to_str() else { continue };
        if head == repo.head
            || head.len() != repo.head.len()
            || !head.bytes().all(|b| b.is_ascii_hexdigit())
            || !item.file_type().map_err(|e| e.to_string())?.is_dir()
        {
            continue;
        }
        let mut records = read_dir(&item.path(), head)?;
        records.retain(|r| r.test_blob.is_some() && super::snapshot::safe_path(&r.test));
        if records.is_empty() {
            continue;
        }
        // A checkout of an older revision should never show evidence learned
        // on a future branch. An unavailable ancestor supplies no credit.
        let ancestor = fogline_core::git::output_in_with(
            &repo.root,
            &[("GIT_ALLOW_PROTOCOL", "")],
            &["merge-base", "--is-ancestor", head, &repo.head],
        )
        .map_err(|e| e.to_string())?;
        if ancestor.status.success() {
            prior.extend(records);
        }
    }
    if !prior.is_empty() {
        let paths: BTreeSet<_> = prior.iter().map(|r| r.test.as_bytes()).collect();
        let files = fogline_core::files::list_paths(repo, &paths).map_err(|e| e.to_string())?;
        let tests: HashMap<_, _> = files
            .entries
            .iter()
            .map(|e| (e.git_path(), e.blob_id.as_str()))
            .collect();
        prior.retain(|r| {
            tests
                .get(r.test.as_bytes())
                .copied()
                .is_some_and(|id| Some(id) == r.test_blob.as_deref())
        });
        events.extend(prior);
    }
    Ok(events)
}

fn read_dir(dir: &std::path::Path, head: &str) -> Result<Vec<Receipt>, String> {
    let entries = match fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e.to_string()),
    };
    let mut result = Vec::new();
    for item in entries {
        let item = item.map_err(|e| e.to_string())?;
        if item.path().extension().is_none_or(|ext| ext != "json")
            || !item.file_type().map_err(|e| e.to_string())?.is_file()
        {
            continue;
        }
        let file = fs::File::open(item.path()).map_err(|e| e.to_string())?;
        if let Ok(receipt) = serde_json::from_reader::<_, Receipt>(file.take(MAX_RECEIPT_BYTES + 1))
            && receipt.head == head
            && receipt.passed_tests > 0
            && receipt.first > 0
            && receipt.last >= receipt.first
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
            });
        }
    }
    proofs.sort_by_key(|p| (p.file, p.first, p.last));
    proofs.dedup_by_key(|p| (p.file, p.first, p.last));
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
            head: "a".repeat(40),
            path: "src/parser.rs".into(),
            blob: "b".repeat(40),
            symbol: "parse".into(),
            first: 2,
            last: 6,
            kind: "parsons".into(),
            test_blob: None,
            test: "tests/parser.rs".into(),
            selector: Some("parses_an_empty_file".into()),
            passed_tests: 1,
            recorded_at: day * 86_400,
            image: "sha256:".to_owned() + &"c".repeat(64),
        }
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
        let stored = read_dir(dir.path(), &target.head).unwrap();
        assert_eq!(stored.len(), 4);
        let expected_due = schedule::next_date(&stored[..1], &target, day * 86_400).unwrap();
        assert_eq!(
            schedule::next_date(&stored, &target, day * 86_400).unwrap(),
            expected_due
        );
        let mut conflicting = target;
        conflicting.last += 1;
        assert!(append(dir.path(), &conflicting).is_err());
        let mut retried = example(&format!("{:032x}", 0), day + 1);
        append(dir.path(), &retried).unwrap();
        let prior = read_dir(dir.path(), &retried.head).unwrap();
        assert!(prior.iter().all(|r| r.recorded_at == day * 86_400));
        retried.session_id = Some("e".repeat(32));
        append(dir.path(), &retried).unwrap();
        let continued = read_dir(dir.path(), &retried.head).unwrap();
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
