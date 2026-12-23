//! Keep the result of a line trace for the next time the same commit is
//! mapped. The file on disk is `land.json` without its shapes: a class and a
//! date for each commit, and runs of lines. It holds no file name, no commit
//! id, no person, and nothing of the source.
use kenmap_core::{
    attribution::Class,
    files::Files,
    git,
    land::{self, Land},
    repo::Repository,
    surviving::CommitIndex,
};
use sha2::{Digest, Sha256};
use std::{
    env, fs,
    io::{Read, Write},
    path::{Path, PathBuf},
};

// Bump when the replay or cache format changes. Release builds also key the
// exact build commit; development builds fingerprint the actual class results.
const FORMAT: &[u8] = b"kenmap-line-origins-v2";

fn digest(field: &[u8]) -> String {
    Sha256::digest(field)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn cache_root() -> Option<PathBuf> {
    env::var_os("KENMAP_CACHE_DIR")
        .map(PathBuf::from)
        .or_else(|| env::var_os("XDG_CACHE_HOME").map(|p| PathBuf::from(p).join("kenmap")))
        .or_else(|| env::var_os("LOCALAPPDATA").map(|p| PathBuf::from(p).join("Kenmap/cache")))
        .or_else(|| env::var_os("HOME").map(|p| PathBuf::from(p).join(".cache/kenmap")))
}

fn location(repo: &Repository, root: &Path) -> Option<PathBuf> {
    if !root.is_absolute() {
        return None;
    }
    // The folder's name is from when this held only two counts per file. A
    // new name would leave the old files behind for good.
    let dir = crate::out::outside_repository(&root.join("line-counts"), repo).ok()?;
    let checkout = repo.root.canonicalize().ok()?;
    Some(dir.join(digest(checkout.as_os_str().as_encoded_bytes())))
}

fn add(hash: &mut Sha256, field: &[u8]) {
    hash.update((field.len() as u64).to_be_bytes());
    hash.update(field);
}

// The listing and class index are rebuilt every time. In particular, this
// never reuses a note, trace, exercise, author identity or review result.
fn snapshot(repo: &Repository, files: &Files, classes: &CommitIndex) -> Sha256 {
    let mut hash = Sha256::new();
    add(&mut hash, FORMAT);
    add(&mut hash, env!("CARGO_PKG_VERSION").as_bytes());
    add(
        &mut hash,
        option_env!("KENMAP_BUILD_COMMIT")
            .unwrap_or_default()
            .as_bytes(),
    );
    add(&mut hash, repo.git.to_string().as_bytes());
    add(&mut hash, repo.head.as_bytes());
    for file in &files.entries {
        add(&mut hash, file.git_path());
        add(&mut hash, file.blob_id.as_bytes());
        hash.update(file.lines.to_be_bytes());
    }
    let mut commits: Vec<_> = classes.iter().collect();
    commits.sort_unstable_by_key(|(id, _)| id.as_str());
    for (id, commit) in commits {
        add(&mut hash, id.as_bytes());
        hash.update([match commit.class {
            Class::AgentAttributed => 1,
            Class::Automation => 2,
            Class::Unsigned => 0,
        }]);
        hash.update(commit.at.to_be_bytes());
    }
    hash
}

fn external_key(repo: &Repository, mut hash: Sha256) -> Option<[u8; 32]> {
    // These Git inputs can point at mutable files outside the commit graph.
    // Skip reuse where their contents cannot be pinned to an object ID.
    if ["GIT_GRAFT_FILE", "GIT_SHALLOW_FILE"]
        .iter()
        .any(|v| env::var_os(v).is_some())
    {
        return None;
    }
    for folder in repo.folders().ok()?.iter().skip(1) {
        for relative in ["info/grafts", "info/attributes"] {
            match fs::symlink_metadata(folder.join(relative)) {
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
                _ => return None,
            }
        }
    }
    let args = [
        "config",
        "--null",
        "--includes",
        "--get-regexp",
        r"^(diff\.|core\.|extensions\.|merge\.|log\.|format\.|i18n\.)",
    ];
    let config = git::succeeded(&args, git::output_in(&repo.root, &args).ok()?).ok()?;
    if config
        .stdout
        .split(|&b| b == 0)
        .any(|line| line.starts_with(b"diff.orderfile\n"))
    {
        return None;
    }
    add(&mut hash, &config.stdout);
    Some(hash.finalize().into())
}

struct Cache {
    root: PathBuf,
    path: PathBuf,
    input: Sha256,
    key: [u8; 32],
}

impl Cache {
    fn prepare(
        repo: &Repository,
        files: &Files,
        classes: &CommitIndex,
        root: PathBuf,
    ) -> Option<Self> {
        if repo.shallow || repo.partial_clone || !files.attributes_from_commit {
            return None;
        }
        let path = location(repo, &root)?;
        let input = snapshot(repo, files, classes);
        let key = external_key(repo, input.clone())?;
        Some(Self {
            root,
            path,
            input,
            key,
        })
    }

    fn load(&self, files: &Files) -> Option<Land> {
        // More than any result can need: at most one run and one commit for
        // each line, and each of them is at most 64 bytes of JSON.
        let max = [files.entries.len() as u64, files.lines()]
            .iter()
            .fold(1024u64, |sum, n| sum.saturating_add(n.saturating_mul(64)));
        let info = fs::symlink_metadata(&self.path).ok()?;
        if !info.is_file() || info.len() > max {
            return None;
        }
        let mut file = fs::File::open(&self.path).ok()?.take(max + 1);
        let mut key = [0; 32];
        let mut checksum = [0; 32];
        file.read_exact(&mut key).ok()?;
        if key != self.key {
            return None;
        }
        file.read_exact(&mut checksum).ok()?;
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes).ok()?;
        if Sha256::digest(&bytes)[..] != checksum {
            return None;
        }
        let land: Land = serde_json::from_slice(&bytes).ok()?;
        land.fits(files).then_some(land)
    }

    fn save(&self, repo: &Repository, land: &Land) -> Option<()> {
        let bytes = serde_json::to_vec(land).ok()?;
        // A config edit during a cold replay invalidates publication as well.
        if external_key(repo, self.input.clone())? != self.key
            || location(repo, &self.root)? != self.path
        {
            return None;
        }
        let dir = self.path.parent()?;
        create_private(dir).ok()?;
        let mut temp = tempfile::NamedTempFile::new_in(dir).ok()?;
        temp.write_all(&self.key).ok()?;
        temp.write_all(&Sha256::digest(&bytes)).ok()?;
        temp.write_all(&bytes).ok()?;
        temp.flush().ok()?;
        temp.persist(&self.path).ok()?;
        Some(())
    }
}

fn create_private(path: &Path) -> std::io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(path)
}

/// The origin of every line, without shapes: from an earlier run when
/// nothing that decides it has changed, and otherwise from a new trace.
pub(super) fn read(
    repo: &Repository,
    files: &Files,
    classes: &CommitIndex,
    jobs: usize,
) -> Result<Land, String> {
    let cache = cache_root().and_then(|root| Cache::prepare(repo, files, classes, root));
    if let Some(land) = cache.as_ref().and_then(|cache| cache.load(files)) {
        return Ok(land);
    }
    let land = land::trace(repo, files, classes, jobs).map_err(|err| err.to_string())?;
    if let Some(cache) = cache {
        cache.save(repo, &land);
    }
    Ok(land)
}

#[cfg(test)]
mod tests {
    use super::*;
    use kenmap_core::{files, history, repo, surviving};
    use kenmap_testkit::{Identity, RepoBuilder};

    #[test]
    fn reuse_uses_pinned_classes_and_config_and_recovers_from_corruption() {
        let fixture = RepoBuilder::new().unwrap();
        let person = Identity {
            name: "Fixture",
            email: "fixture@example.invalid",
        };
        fixture.write("sample.py", "a\nb\n").unwrap();
        fixture.commit(person, 1_700_000_000, "Initial").unwrap();
        fixture.write("sample.py", "a\nc\n").unwrap();
        fixture
            .commit(
                person,
                1_700_000_001,
                "Change\n\nCo-authored-by: Codex <codex@openai.com>",
            )
            .unwrap();
        let fixture = fixture.finish().unwrap();
        let repo = repo::discover(&fixture.path()).unwrap();
        let files = files::list(&repo).unwrap();
        let classes = surviving::commit_index(&history::read(&repo, 1).unwrap());
        if !files.attributes_from_commit {
            assert!(Cache::prepare(&repo, &files, &classes, std::env::temp_dir()).is_none());
            return;
        }

        let external = tempfile::tempdir().unwrap();
        let cache_root = || external.path().to_owned();
        let prepare = || Cache::prepare(&repo, &files, &classes, cache_root());
        let cache = prepare().unwrap();
        assert!(Cache::prepare(&repo, &files, &classes, repo.root.join("cache-here")).is_none());
        let before = fixture.snapshot().unwrap();
        let land = land::trace(&repo, &files, &classes, 1).unwrap();
        // The whole text, so that nothing else can end up on disk unseen.
        let json = r#"{"schema":"kenmap.land/0","before":1624924800,"commits":{"at":[1700000000,1700000001],"class":[0,2]},"files":[{"spans":[1,0,1,1]}]}"#;
        assert_eq!(serde_json::to_string(&land).unwrap(), json);
        assert!(cache.load(&files).is_none());
        cache.save(&repo, &land).unwrap();
        assert_eq!(cache.load(&files).unwrap(), land);
        fixture.assert_unchanged(&before);

        let mut copy = fs::read(&cache.path).unwrap();
        assert_eq!(&copy[64..], json.as_bytes());
        copy[64] ^= 1;
        fs::write(&cache.path, copy).unwrap();
        assert!(prepare().unwrap().load(&files).is_none());
        cache.save(&repo, &land).unwrap();
        fixture
            .git(["config", "diff.algorithm", "histogram"])
            .unwrap();
        let changed = prepare().unwrap();
        assert_ne!(changed.key, cache.key);
        assert!(changed.load(&files).is_none());
        assert!(cache.save(&repo, &land).is_none());
        changed.save(&repo, &land).unwrap();
        assert_eq!(
            fs::read_dir(cache.path.parent().unwrap()).unwrap().count(),
            1
        );
        // These note refs contribute to evidence, outside the cached result.
        fixture
            .git(["update-ref", "refs/notes/ai", &repo.head])
            .unwrap();
        assert_eq!(prepare().unwrap().load(&files).unwrap(), land);
        fs::write(fixture.path().join(".git/info/attributes"), "*.py -diff\n").unwrap();
        assert!(prepare().is_none());
        let mut shallow = repo.clone();
        shallow.shallow = true;
        assert!(Cache::prepare(&shallow, &files, &classes, cache_root()).is_none());
        let mut partial = repo.clone();
        partial.partial_clone = true;
        assert!(Cache::prepare(&partial, &files, &classes, cache_root()).is_none());
    }
}
