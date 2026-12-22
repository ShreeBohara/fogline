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

/// The first commit of the repository's main line, which tells it from every
/// other repository. Linked worktrees and full clones share it, and a squash
/// merge or an amended commit keeps it.
///
/// `None` in a shallow clone whose history does not reach back that far. Git
/// then shows the oldest commit it holds as the first one, and only the
/// network could tell the real one.
pub(super) fn first_commit(repo: &Repository) -> Result<Option<String>, String> {
    type Found = HashMap<(PathBuf, String), Option<String>>;
    static FOUND: OnceLock<Mutex<Found>> = OnceLock::new();
    let cache = FOUND.get_or_init(Default::default);
    let id = (repo.root.clone(), repo.head.clone());
    if let Some(first) = cache.lock().map_err(|_| "state cache stopped")?.get(&id) {
        return Ok(first.clone());
    }
    // Following first parents ends at one root even when a merge brought in
    // an unrelated history.
    let output = fogline_core::git::output_in_with(
        &repo.root,
        &[("GIT_ALLOW_PROTOCOL", "")],
        &["rev-list", "--first-parent", "--max-parents=0", &repo.head],
    )
    .map_err(|e| e.to_string())?;
    let root = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    if !output.status.success()
        || root.len() != repo.head.len()
        || !root.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Err("Git could not identify the repository's first commit.".into());
    }
    // A shallow repository can still hold its whole main line, so the commit
    // itself decides: a real first commit names no parent.
    let cut_off = repo.shallow
        && fogline_core::history::recorded_parents(repo, &root).map_err(|e| e.to_string())? > 0;
    let first = (!cut_off).then_some(root);
    cache
        .lock()
        .map_err(|_| "state cache stopped")?
        .insert(id, first.clone());
    Ok(first)
}

fn checked(path: PathBuf, repo: &Repository) -> Result<PathBuf, String> {
    crate::out::outside_repository(&path, repo).map_err(|e| e.message)
}

/// The name of the folder this checkout writes to: from the first commit or,
/// in a shallow clone, from the checkout's own folder, as all of them were
/// before 2026-12-19. It only keeps writers apart. Readers look into every
/// folder.
fn own_folder(repo: &Repository) -> Result<String, String> {
    Ok(match first_commit(repo)? {
        Some(first) => digest(format!("first-commit\0{first}").as_bytes()),
        None => {
            let folder = repo.root.canonicalize().map_err(|e| e.to_string())?;
            digest(folder.as_os_str().as_encoded_bytes())
        }
    })
}

/// Where new records of one family are written for this revision.
pub(super) fn directory(repo: &Repository, family: &str) -> Result<PathBuf, String> {
    let folder = location()?.join(family).join(own_folder(repo)?);
    checked(folder.join(&repo.head), repo)
}

/// Records of one family that hold at every revision and in every checkout,
/// such as the daily answer limit.
pub(super) fn shared(repo: &Repository, family: &str) -> Result<PathBuf, String> {
    checked(location()?.join(family), repo)
}

/// A folder with records of one family, with one subfolder per revision.
pub(super) struct Folder {
    pub(super) path: PathBuf,
    /// Whether this checkout writes to it.
    pub(super) own: bool,
}

impl Folder {
    /// Decides about a part of the folder that could not be read. In this
    /// checkout's own folder that is an error, or its practice would vanish
    /// without a word. In any other folder only that part is skipped, or one
    /// run with `sudo` in one repository could hide the practice in all.
    pub(super) fn or_skip<T: Default>(&self, read: Result<T, String>) -> Result<T, String> {
        if self.own {
            read
        } else {
            Ok(read.unwrap_or_default())
        }
    }
}

/// Every folder with records of one family. Any of them can hold practice
/// that counts here: its name does not say which repository wrote it, so the
/// records themselves decide.
pub(super) fn folders(repo: &Repository, family: &str) -> Result<Vec<Folder>, String> {
    let own = own_folder(repo)?;
    let entries = match fs::read_dir(checked(location()?.join(family), repo)?) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e.to_string()),
    };
    let mut found = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|e| e.to_string())?;
        if entry.file_type().map_err(|e| e.to_string())?.is_dir() {
            found.push(Folder {
                path: entry.path(),
                own: entry.file_name() == own.as_str(),
            });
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

#[cfg(test)]
mod tests {
    use super::*;
    use fogline_core::repo::discover;
    use fogline_testkit::{Identity, RepoBuilder};

    #[test]
    fn only_a_history_cut_off_on_the_main_line_hides_the_first_commit() {
        let author = Identity {
            name: "Fixture",
            email: "fixture@example.invalid",
        };
        let builder = RepoBuilder::new().unwrap();
        builder.write("a.txt", "a\n").unwrap();
        let root = builder.commit(author, 1_700_000_000, "Start").unwrap();
        builder.start_branch("side").unwrap();
        for (time, text) in [(1_700_000_010, "b\n"), (1_700_000_020, "c\n")] {
            builder.write("side.txt", text).unwrap();
            builder.commit(author, time, "Side work").unwrap();
        }
        builder.switch("main").unwrap();
        builder.write("a.txt", "b\n").unwrap();
        builder.commit(author, 1_700_000_030, "More").unwrap();
        let full = builder.finish().unwrap();
        let first = |checkout: &fogline_testkit::Fixture| {
            let repo = discover(&checkout.path()).unwrap();
            (repo.shallow, first_commit(&repo).unwrap())
        };
        assert_eq!(first(&full), (false, Some(root.clone())));

        let cut_off = full.git_clone(&["--depth", "1", "--no-local"]).unwrap();
        assert_eq!(first(&cut_off), (true, None));

        // Only the other branch is cut off here, and the main line is whole.
        let elsewhere = full.git_clone(&["--single-branch", "--no-local"]).unwrap();
        elsewhere
            .git(["fetch", "--quiet", "--depth", "1", "origin", "side"])
            .unwrap();
        assert_eq!(first(&elsewhere), (true, Some(root)));
    }
}
