//! Private storage shared by coverage observations, learner receipts and the
//! daily answer limit. It always lives outside the scanned repository.
use fogline_core::repo::Repository;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
};

pub(super) fn digest(bytes: &[u8]) -> String {
    use std::fmt::Write as _;
    let mut out = String::with_capacity(64);
    for byte in Sha256::digest(bytes) {
        write!(out, "{byte:02x}").expect("write to String");
    }
    out
}

fn location() -> Result<PathBuf, String> {
    std::env::var_os("FOGLINE_STATE_DIR")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("XDG_STATE_HOME").map(|p| PathBuf::from(p).join("fogline")))
        .or_else(|| std::env::var_os("LOCALAPPDATA").map(|p| PathBuf::from(p).join("Fogline")))
        .or_else(|| std::env::var_os("HOME").map(|p| PathBuf::from(p).join(".local/state/fogline")))
        .filter(|p| p.is_absolute())
        .ok_or_else(|| {
            "An absolute local state directory is required for local exercise state.".into()
        })
}

/// Practice belongs to code, not to one folder or one commit. Linked
/// worktrees and fresh clones of a repository share the first commit of its
/// main line, so they share one key. A squash merge or an amended commit
/// keeps it too. Every receipt still names exact source and test blobs, so a
/// shared key never credits code that differs.
pub(super) fn repository_key(repo: &Repository) -> Result<String, String> {
    static KEYS: OnceLock<Mutex<HashMap<(PathBuf, String), String>>> = OnceLock::new();
    let cache = KEYS.get_or_init(Default::default);
    let id = (repo.root.clone(), repo.head.clone());
    if let Some(key) = cache.lock().map_err(|_| "state cache stopped")?.get(&id) {
        return Ok(key.clone());
    }
    // Following first parents ends at one root even when a merge brought in
    // an unrelated history. In a shallow clone it ends at the boundary.
    let output = fogline_core::git::output_in_with(
        &repo.root,
        &[("GIT_ALLOW_PROTOCOL", "")],
        &["rev-list", "--first-parent", "--max-parents=0", &repo.head],
    )
    .map_err(|e| e.to_string())?;
    let roots = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    if !output.status.success()
        || roots.len() != repo.head.len()
        || !roots.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Err("Git could not identify the repository's first commit.".into());
    }
    let key = digest(format!("first-commit\0{roots}").as_bytes());
    cache
        .lock()
        .map_err(|_| "state cache stopped")?
        .insert(id, key.clone());
    Ok(key)
}

/// Before December 2026 records were keyed by the checkout's folder. They
/// are still read, so earlier practice keeps counting, and never written.
fn legacy_key(repo: &Repository) -> Result<String, String> {
    let physical = repo.root.canonicalize().map_err(|e| e.to_string())?;
    Ok(digest(physical.as_os_str().as_encoded_bytes()))
}

fn checked(path: PathBuf, repo: &Repository) -> Result<PathBuf, String> {
    crate::out::outside_repository(&path, repo).map_err(|e| e.message)
}

/// Where new records of one family are written for this revision.
pub(super) fn directory(repo: &Repository, family: &str) -> Result<PathBuf, String> {
    let path = location()?
        .join(family)
        .join(repository_key(repo)?)
        .join(&repo.head);
    checked(path, repo)
}

/// Records of one family that do not depend on the revision, such as the
/// daily answer limit, which must hold across commits.
pub(super) fn shared(repo: &Repository, family: &str) -> Result<PathBuf, String> {
    checked(location()?.join(family).join(repository_key(repo)?), repo)
}

/// Every folder that can hold this repository's records of one family, each
/// with one subfolder per revision: the current key first, then the legacy one.
pub(super) fn families(repo: &Repository, family: &str) -> Result<Vec<PathBuf>, String> {
    let base = location()?.join(family);
    let mut found = Vec::new();
    for key in [repository_key(repo)?, legacy_key(repo)?] {
        let path = checked(base.join(key), repo)?;
        if !found.contains(&path) {
            found.push(path);
        }
    }
    Ok(found)
}

pub(super) fn create(dir: &Path) -> Result<(), String> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(dir).map_err(|e| e.to_string())
}

/// Returns false when a concurrent or previous writer already published this key.
pub(super) fn publish(path: &Path, bytes: &[u8]) -> Result<bool, String> {
    let dir = path.parent().ok_or("Missing private state directory.")?;
    create(dir)?;
    let mut file = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
    file.write_all(bytes).map_err(|e| e.to_string())?;
    file.flush()
        .and_then(|_| file.as_file().sync_all())
        .map_err(|e| e.to_string())?;
    let created = match file.persist_noclobber(path) {
        Ok(_) => true,
        Err(e) if e.error.kind() == io::ErrorKind::AlreadyExists => false,
        Err(e) => return Err(e.error.to_string()),
    };
    // The entry is separate from the file data. Also sync on a retry, since a
    // previous writer may have stopped just after publishing the name. Windows
    // does not offer this directory operation through std::fs::File.
    #[cfg(unix)]
    fs::File::open(dir)
        .and_then(|directory| directory.sync_all())
        .map_err(|e| e.to_string())?;
    Ok(created)
}
