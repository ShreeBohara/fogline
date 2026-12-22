//! A private, length-framed stream of pinned regular Git blobs. The container
//! reconstructs it on tmpfs. The scanned worktree is never mounted or copied.
use std::io::{self, BufRead, BufReader, Read, Seek, Write};
use std::path::{Component, Path};
use std::process::Stdio;
use std::thread;

use flate2::{Compression, write::GzEncoder};
use fogline_core::{classify::Flags, files::Files, git, repo::Repository};
use std::sync::Mutex;

pub(super) struct Snapshot(Mutex<std::fs::File>);

const MAX_BYTES: u64 = 480 * 1024 * 1024;

impl Snapshot {
    pub fn new(repo: &Repository, files: &Files) -> Result<Self, String> {
        let temp =
            crate::out::outside_repository(&std::env::temp_dir(), repo).map_err(|e| e.message)?;
        let mut snapshot = tempfile::tempfile_in(temp).map_err(|e| e.to_string())?;
        // A name the sandbox cannot represent (not UTF-8, a backslash, a
        // `.git` part, a part longer than Linux allows) is left out instead
        // of refusing the whole tree. No
        // exercise can target such a file, since the runner checks the test
        // and the edited file are present. A test that reads one fails its
        // baseline run and is not offered.
        let regular: Vec<_> = files
            .entries
            .iter()
            .filter(|f| {
                !f.flags.contains(Flags::SYMLINK) && f.raw_path.is_none() && safe_path(&f.path)
            })
            .collect();
        let mut total = 0u64;
        for f in &regular {
            total = total.checked_add(f.bytes).ok_or("Snapshot size overflow")?;
            if total > MAX_BYTES || f.bytes > 256 * 1024 * 1024 || regular.len() > 100_000 {
                return Err("The pinned tree exceeds the offline grader's snapshot limit.".into());
            }
        }
        let mut child = git::command()
            .current_dir(&repo.root)
            .env("GIT_ALLOW_PROTOCOL", "")
            .args(["cat-file", "--batch"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| e.to_string())?;
        let mut requests = child.stdin.take().expect("piped Git input");
        let mut blobs = BufReader::new(child.stdout.take().expect("piped Git output"));
        let result = thread::scope(|scope| {
            let sender = scope.spawn(|| -> io::Result<()> {
                let mut writer = io::BufWriter::new(&mut requests);
                for f in &regular {
                    writeln!(writer, "{}", f.blob_id)?;
                }
                writer.flush()
            });
            let result = (|| -> io::Result<()> {
                let mut header = String::new();
                // Transfer this immutable member for every control and answer.
                // Compressing it once keeps large repeated trees off the Docker pipe.
                let mut output =
                    GzEncoder::new(io::BufWriter::new(&mut snapshot), Compression::fast());
                for f in &regular {
                    header.clear();
                    blobs.by_ref().take(128).read_line(&mut header)?;
                    if header != format!("{} blob {}\n", f.blob_id, f.bytes) {
                        return Err(io::Error::other("Git could not provide the pinned blob"));
                    }
                    output.write_all(&(f.path.len() as u32).to_be_bytes())?;
                    output.write_all(&f.bytes.to_be_bytes())?;
                    output.write_all(f.path.as_bytes())?;
                    if io::copy(&mut blobs.by_ref().take(f.bytes), &mut output)? != f.bytes {
                        return Err(io::Error::other("incomplete Git blob"));
                    }
                    let mut newline = [0];
                    blobs.read_exact(&mut newline)?;
                    if newline != *b"\n" {
                        return Err(io::Error::other("invalid Git blob framing"));
                    }
                }
                output.write_all(&[0; 12])?;
                output.finish()?.flush()
            })();
            if result.is_err() {
                let _ = child.kill();
            }
            result.and(sender.join().expect("blob request worker"))
        });
        drop(requests);
        drop(blobs);
        let status = child.wait().map_err(|e| e.to_string())?;
        result.map_err(|e| e.to_string())?;
        if !status.success() {
            return Err("Git could not finish reading the pinned snapshot.".into());
        }
        Ok(Self(Mutex::new(snapshot)))
    }

    pub fn copy_gzip_to(&self, output: &mut impl Write) -> io::Result<()> {
        // Anonymous storage is removed by the OS even after a crash or Ctrl-C.
        let mut file = self
            .0
            .lock()
            .map_err(|_| io::Error::other("snapshot reader stopped"))?;
        file.rewind()?;
        io::copy(&mut *file, output)?;
        Ok(())
    }
}

/// Whether the grader can write this tracked path in its container: a
/// relative path short enough for Linux, each part a name Linux accepts
/// (at most 255 bytes) other than `.`, `..` and `.git`.
pub(super) fn safe_path(path: &str) -> bool {
    !path.is_empty()
        && path.len() <= 4000
        && !path.contains(['\\', '\0'])
        && path.split('/').all(|p| {
            !matches!(p, "" | "." | "..") && p.len() <= 255 && !p.eq_ignore_ascii_case(".git")
        })
        // On Windows, `C:/x.py` is not relative: Git takes it for a file
        // outside the repository and stops.
        && Path::new(path)
            .components()
            .all(|part| matches!(part, Component::Normal(_)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::read::GzDecoder;
    use fogline_testkit::{Identity, RepoBuilder};

    /// Reads the stream back into (path, contents) pairs, as the grader does.
    fn decode(snapshot: &Snapshot) -> Vec<(String, Vec<u8>)> {
        let mut bytes = Vec::new();
        snapshot.copy_gzip_to(&mut bytes).unwrap();
        let mut stream = Vec::new();
        GzDecoder::new(&bytes[..]).read_to_end(&mut stream).unwrap();
        let mut files = Vec::new();
        let mut at = 0;
        loop {
            let name = u32::from_be_bytes(stream[at..at + 4].try_into().unwrap()) as usize;
            let size = u64::from_be_bytes(stream[at + 4..at + 12].try_into().unwrap()) as usize;
            at += 12;
            if name == 0 && size == 0 {
                assert_eq!(at, stream.len(), "nothing follows the end marker");
                return files;
            }
            let path = String::from_utf8(stream[at..at + name].to_vec()).unwrap();
            files.push((path, stream[at + name..at + name + size].to_vec()));
            at += name + size;
        }
    }

    #[test]
    fn one_unrepresentable_name_is_left_out_instead_of_refusing_the_tree() {
        let builder = RepoBuilder::new().unwrap();
        builder
            .write("total.py", "def total(a, b):\n    return a + b\n")
            .unwrap();
        builder
            .write(
                "test_total.py",
                "def test_total():\n    assert total(2, 3) == 5\n",
            )
            .unwrap();
        builder
            .commit(
                Identity {
                    name: "Fixture",
                    email: "fixture@example.invalid",
                },
                1_700_000_000,
                "Add total",
            )
            .unwrap();
        let fixture = builder.finish().unwrap();
        // A backslash is an ordinary byte in a Git path, and Windows cannot
        // write it, so the name goes straight into Git's index. There, Git
        // for Windows accepts it only with this protection off.
        let blob = fixture.git(["hash-object", "-w", "total.py"]).unwrap();
        fixture
            .git([
                "-c",
                "core.protectNTFS=false",
                "update-index",
                "--add",
                "--cacheinfo",
                &format!("100644,{blob},docs/a\\b.txt"),
            ])
            .unwrap();
        // Linux allows at most 255 bytes in one part of a path.
        let longest = format!("docs/{}", "a".repeat(255));
        let too_long = format!("docs/{}.txt", "b".repeat(256));
        for name in [&longest, &too_long] {
            fixture
                .git([
                    "update-index",
                    "--add",
                    "--cacheinfo",
                    &format!("100644,{blob},{name}"),
                ])
                .unwrap();
        }
        fixture
            .git([
                "-c",
                "user.name=Fixture",
                "-c",
                "user.email=fixture@example.invalid",
                "commit",
                "--quiet",
                "-m",
                "Add odd names",
            ])
            .unwrap();
        let repo = fogline_core::repo::discover(&fixture.path()).unwrap();
        let files = fogline_core::files::list(&repo).unwrap();
        assert!(files.entries.iter().any(|f| f.path == "docs/a\\b.txt"));
        assert!(files.entries.iter().any(|f| f.path == too_long));
        let snapshot = Snapshot::new(&repo, &files).unwrap();
        let paths: Vec<_> = decode(&snapshot).into_iter().map(|(p, _)| p).collect();
        assert_eq!(paths, [longest.as_str(), "test_total.py", "total.py"]);
    }
}
