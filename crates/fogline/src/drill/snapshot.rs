//! A private, length-framed stream of pinned regular Git blobs. The container
//! reconstructs it on tmpfs. The scanned worktree is never mounted or copied.
use std::io::{self, BufRead, BufReader, Read, Seek, Write};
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
        let regular: Vec<_> = files
            .entries
            .iter()
            .filter(|f| !f.flags.contains(Flags::SYMLINK))
            .collect();
        let mut total = 0u64;
        for f in &regular {
            total = total.checked_add(f.bytes).ok_or("Snapshot size overflow")?;
            if total > MAX_BYTES || f.bytes > 256 * 1024 * 1024 || regular.len() > 100_000 {
                return Err("The pinned tree exceeds the offline grader's snapshot limit.".into());
            }
            if f.raw_path.is_some() || !safe_path(&f.path) {
                return Err(
                    "The pinned tree contains a path the exercise sandbox cannot represent.".into(),
                );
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

pub(super) fn safe_path(path: &str) -> bool {
    !path.is_empty()
        && path.len() <= 8192
        && !path.contains(['\\', '\0'])
        && path
            .split('/')
            .all(|p| !matches!(p, "" | "." | "..") && !p.eq_ignore_ascii_case(".git"))
}
