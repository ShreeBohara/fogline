//! Private, revision-scoped storage shared by coverage observations and learner receipts.
use fogline_core::repo::Repository;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
};

pub(super) fn digest(bytes: &[u8]) -> String {
    use std::fmt::Write as _;
    let mut out = String::with_capacity(64);
    for byte in Sha256::digest(bytes) {
        write!(out, "{byte:02x}").expect("write to String");
    }
    out
}

pub(super) fn directory(repo: &Repository, family: &str) -> Result<PathBuf, String> {
    let location = std::env::var_os("FOGLINE_STATE_DIR")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("XDG_STATE_HOME").map(|p| PathBuf::from(p).join("fogline")))
        .or_else(|| std::env::var_os("LOCALAPPDATA").map(|p| PathBuf::from(p).join("Fogline")))
        .or_else(|| std::env::var_os("HOME").map(|p| PathBuf::from(p).join(".local/state/fogline")))
        .filter(|p| p.is_absolute())
        .ok_or("An absolute local state directory is required for local exercise state.")?;
    let physical = repo.root.canonicalize().map_err(|e| e.to_string())?;
    let key = digest(physical.as_os_str().as_encoded_bytes());
    let path = location.join(family).join(key).join(&repo.head);
    crate::out::outside_repository(&path, repo).map_err(|e| e.message)
}

fn create(dir: &Path) -> Result<(), String> {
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
