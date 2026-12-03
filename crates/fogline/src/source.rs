//! Private source reader shared by the live map and an explicit source export.
//! The client supplies only an ordinal. Both text and provenance use the same
//! pinned Git objects as the inventory, never paths in the working directory.

use std::borrow::Cow;
use std::collections::{BTreeMap, HashMap};
use std::fmt::Write as _;
use std::fs;
use std::io;
use std::path::Path;
use std::process::Stdio;
use std::sync::Arc;
use std::thread;

use fogline_core::classify::Flags;
use fogline_core::surviving::CommitIndex;
use fogline_core::{files::Files, git, origins, repo::Repository};
use serde::Serialize;

use crate::{trace::PinnedTrace, who};

pub struct SourceReader {
    repo: Arc<Repository>,
    files: Arc<Files>,
    classes: Option<Arc<CommitIndex>>,
    notes: BTreeMap<String, String>,
    trace: Option<PinnedTrace>,
}

#[derive(Serialize)]
struct Run<'a> {
    first: usize,
    last: usize,
    commit: &'a str,
    origin_class: &'static str,
    author: Option<usize>,
    class: &'static str,
    evidence: &'static str,
    revision: &'a str,
}

#[derive(Serialize)]
struct Document<'a> {
    head: &'a str,
    id: usize,
    text: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    encoding: Option<&'static str>,
    ranges: Vec<Run<'a>>,
}

impl SourceReader {
    pub fn new(
        repo: Arc<Repository>,
        files: Arc<Files>,
        classes: Option<Arc<CommitIndex>>,
        notes: BTreeMap<String, String>,
        trace: Option<PinnedTrace>,
    ) -> Self {
        Self {
            repo,
            files,
            classes,
            notes,
            trace,
        }
    }

    pub fn len(&self) -> usize {
        self.files.entries.len()
    }

    pub fn read(&self, index: usize) -> io::Result<Vec<u8>> {
        let entry = self
            .files
            .entries
            .get(index)
            .ok_or(io::ErrorKind::NotFound)?;
        let reason = if entry.flags.contains(Flags::SYMLINK) {
            Some("This entry is a symbolic link.")
        } else if entry.lines < 0 {
            Some("Git classified this file as binary.")
        } else {
            None
        };
        if let Some(reason) = reason {
            return serde_json::to_vec(&serde_json::json!({
                "head": self.repo.head, "id": index, "reason": reason,
            }))
            .map_err(io::Error::other);
        }
        let blob = git::command()
            .current_dir(&self.repo.root)
            // Objects can disappear after the initial inventory. Older Git
            // versions do not honor NO_LAZY_FETCH; deny their transports too.
            .env("GIT_ALLOW_PROTOCOL", "")
            .args(["cat-file", "blob", &entry.blob_id])
            .stderr(Stdio::null())
            .output()?;
        if !blob.status.success() || blob.stdout.len() as u64 != entry.bytes {
            return Err(io::Error::other("could not read the pinned source blob"));
        }
        let text = display_text(&blob.stdout);
        let encoding = matches!(text, Cow::Owned(_)).then_some("escaped-bytes");
        let traced;
        let ranges = if let Some(classes) = &self.classes {
            traced = origins::blame_file(&self.repo, entry).map_err(io::Error::other)?;
            let mut authors = HashMap::new();
            who::viewer_ranges(
                &self.repo,
                entry,
                &traced,
                classes,
                &self.notes,
                self.trace.as_ref(),
            )
            .map_err(|e| io::Error::other(e.message))?
            .into_iter()
            .map(|r| Run {
                first: r.first_line,
                last: r.last_line,
                commit: r.origin_commit,
                origin_class: r.origin_class,
                author: classes[r.origin_commit].author_group.map(|group| {
                    let next = authors.len() + 1;
                    *authors.entry(group).or_insert(next)
                }),
                class: r.attribution.class,
                evidence: r.attribution.source,
                revision: r.attribution.revision,
            })
            .collect()
        } else {
            Vec::new()
        };
        serde_json::to_vec(&Document {
            head: &self.repo.head,
            id: index,
            text: &text,
            ranges,
            encoding,
        })
        .map_err(io::Error::other)
    }

    /// Names are generated numbers inside the private staging directory.
    /// A failed blob read or write aborts publication of the entire export.
    pub fn write_all(&self, dir: &Path, jobs: usize) -> io::Result<()> {
        fs::create_dir(dir)?;
        let workers = jobs.min(self.len()).max(1);
        thread::scope(|scope| {
            let threads: Vec<_> = (0..workers)
                .map(|worker| {
                    scope.spawn(move || -> io::Result<()> {
                        for index in (worker..self.len()).step_by(workers) {
                            fs::write(dir.join(format!("{index}.json")), self.read(index)?)?;
                        }
                        Ok(())
                    })
                })
                .collect();
            for worker in threads {
                worker.join().expect("source export worker panicked")?;
            }
            Ok(())
        })
    }
}

/// Git can classify a non-UTF-8 blob as text. Keep valid UTF-8 readable and
/// preserve every byte and line boundary. In this mode a doubled backslash
/// denotes a literal backslash, so an escaped byte cannot be mistaken for one.
fn display_text(bytes: &[u8]) -> Cow<'_, str> {
    if let Ok(text) = std::str::from_utf8(bytes) {
        return Cow::Borrowed(text);
    }
    let mut display = String::with_capacity(bytes.len());
    for chunk in bytes.utf8_chunks() {
        for ch in chunk.valid().chars() {
            if ch == '\\' {
                display.push('\\');
            }
            display.push(ch);
        }
        for byte in chunk.invalid() {
            write!(display, "\\x{byte:02X}").expect("writing to a String");
        }
    }
    Cow::Owned(display)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]
    use super::*;
    use fogline_core::{bundle, files, history, repo};
    use fogline_testkit::{Identity, RepoBuilder};
    use serde_json::{Value, json};

    #[test]
    fn reads_pinned_blobs_and_preserves_record_coordinates_after_a_rename() {
        let b = RepoBuilder::new().unwrap();
        let author = Identity {
            name: "Test Contributor",
            email: "private@example.invalid",
        };
        b.write("old.rs", "one old source line\ntwo old source lines\n")
            .unwrap();
        let old = b.commit(author, 1_700_000_000, "original").unwrap();
        b.rename("old.rs", "renamed.rs").unwrap();
        b.write(
            "renamed.rs",
            "inserted source line\none old source line\ntwo old source lines\n",
        )
        .unwrap();
        let head = b
            .commit(
                author,
                1_700_100_000,
                "change\n\nCo-authored-by: Claude <noreply@anthropic.com>",
            )
            .unwrap();
        let f = b.finish().unwrap();
        let note = format!(
            "old.rs\n  0123456789abcdef 1\n---\n{}",
            json!({
                "schema_version":"authorship/3.0.0","base_commit_sha":old,"prompts":{"0123456789abcdef":{}}
            })
        );
        f.git([
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.invalid",
            "notes",
            "--ref=refs/notes/ai",
            "add",
            "-m",
            &note,
            &old,
        ])
        .unwrap();
        let repo = Arc::new(repo::discover(&f.path()).unwrap());
        let files = Arc::new(files::list(&repo).unwrap());
        let history = history::read(&repo, 1).unwrap();
        let notes =
            fogline_core::records::note_index(&repo, history.commits.iter().map(|c| c.id.as_str()))
                .unwrap();
        let classes = Arc::new(fogline_core::surviving::commit_index(&history));
        let trace_dir = tempfile::tempdir().unwrap();
        let trace_path = trace_dir.path().join("trace.json");
        let json = json!({
          "version":"0.1.0","id":"test","timestamp":"2026-01-01T00:00:00Z",
          "vcs":{"type":"git","revision":old},
          "files":[{"path":"old.rs","conversations":[{"url":"https://private.invalid/session",
            "ranges":[{"start_line":1,"end_line":1,"contributor":{"type":"human"}},
                      {"start_line":2,"end_line":2,"contributor":{"type":"mixed"}}]}]}]
        });
        fs::write(&trace_path, json.to_string()).unwrap();
        let explicit =
            PinnedTrace::for_map(&trace_path, &repo, &files.entries, Some(&history)).unwrap();
        let traced_reader = SourceReader::new(
            Arc::clone(&repo),
            Arc::clone(&files),
            Some(Arc::clone(&classes)),
            notes.clone(),
            Some(explicit),
        );
        fs::write(&trace_path, "ignored after opening").unwrap();
        let reader = SourceReader::new(
            Arc::clone(&repo),
            Arc::clone(&files),
            Some(classes),
            notes,
            None,
        );
        // Neither changing notes nor editing the working tree may change an
        // already-open map's source or attribution.
        f.git([
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.invalid",
            "notes",
            "--ref=refs/notes/ai",
            "remove",
            &old,
        ])
        .unwrap();
        fs::write(f.path().join("renamed.rs"), "working tree secret").unwrap();
        let baseline = f.snapshot().unwrap();
        let trace_bytes = traced_reader.read(0).unwrap();
        assert!(
            !std::str::from_utf8(&trace_bytes)
                .unwrap()
                .contains("private.invalid")
        );
        let explicit: Value = serde_json::from_slice(&trace_bytes).unwrap();
        assert_eq!(explicit["ranges"][0]["evidence"], "commit");
        assert_eq!(explicit["ranges"][1]["class"], "unknown");
        assert_eq!(explicit["ranges"][1]["evidence"], "conflicting-records");
        assert_eq!(explicit["ranges"][2]["class"], "mixed");
        assert_eq!(explicit["ranges"][2]["evidence"], "agent-trace");
        assert_eq!(explicit["ranges"][2]["revision"], old);
        let bytes = reader.read(0).unwrap();
        let doc: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(
            doc["text"],
            "inserted source line\none old source line\ntwo old source lines\n"
        );
        assert_eq!(doc["ranges"][0]["class"], "agent-attributed");
        assert_eq!(doc["ranges"][0]["commit"], head);
        assert_eq!(doc["ranges"][1]["commit"], old);
        assert_eq!(doc["ranges"][1]["class"], "agent-attributed");
        assert_eq!(doc["ranges"][1]["evidence"], "git-ai");
        assert_eq!(doc["ranges"][2]["class"], "unsigned");
        assert!(reader.read(1).is_err());
        assert!(
            !std::str::from_utf8(&bytes)
                .unwrap()
                .contains("private@example.invalid")
        );
        let export = tempfile::tempdir().unwrap();
        let bundle = bundle::build(&repo, &files, None, bundle::LineLayer::Unavailable);
        let plain = export.path().join("plain");
        crate::out::write_export(&plain, &bundle, b"{}", b"{}", None, 1).unwrap();
        assert!(!plain.join("bundle/source").exists());
        let full = export.path().join("source");
        crate::out::write_export(&full, &bundle, b"{}", b"{}", Some(&reader), 2).unwrap();
        assert_eq!(fs::read(full.join("bundle/source/0.json")).unwrap(), bytes);
        assert_eq!(f.snapshot().unwrap(), baseline);
    }

    #[test]
    fn anonymous_authors_are_numbered_by_first_surviving_line_in_each_file() {
        let b = RepoBuilder::new().unwrap();
        b.write("a", "original\n").unwrap();
        b.write("b", "original\n").unwrap();
        let one = Identity {
            name: "First fixture contributor",
            email: "one@example.invalid",
        };
        let two = Identity {
            name: "Second fixture contributor",
            email: "two@example.invalid",
        };
        let root = b.commit(one, 1_700_000_000, "original").unwrap();
        b.write("a", "original\nadded\n").unwrap();
        b.write("b", "added\noriginal\n").unwrap();
        let head = b.commit(two, 1_700_000_001, "edit").unwrap();
        let f = b.finish().unwrap();
        let repo = Arc::new(repo::discover(&f.path()).unwrap());
        let files = Arc::new(files::list(&repo).unwrap());
        let mut history = history::read(&repo, 1).unwrap();
        let read = |h: &history::History, i| {
            let reader = SourceReader::new(
                Arc::clone(&repo),
                Arc::clone(&files),
                Some(Arc::new(fogline_core::surviving::commit_index(h))),
                BTreeMap::new(),
                None,
            );
            let bytes = reader.read(i).unwrap();
            let text = std::str::from_utf8(&bytes).unwrap();
            for private in [one.name, one.email, two.name, two.email] {
                assert!(!text.contains(private));
            }
            serde_json::from_slice::<Value>(&bytes).unwrap()
        };
        let a = read(&history, 0);
        let b = read(&history, 1);
        assert_eq!(a["ranges"][0]["commit"], root);
        assert_eq!(b["ranges"][0]["commit"], head);
        for doc in [&a, &b] {
            assert_eq!(doc["ranges"][0]["author"], 1);
            assert_eq!(doc["ranges"][1]["author"], 2);
        }
        history.commits[0].author_email.clear();
        let b = read(&history, 1);
        assert!(b["ranges"][0]["author"].is_null());
        assert_eq!(b["ranges"][1]["author"], 1);
    }

    #[test]
    fn no_history_returns_text_without_claiming_origins_and_opaque_files_explain_why() {
        let mut b = RepoBuilder::new().unwrap();
        b.write_bytes("binary", &[0, 1, 2]).unwrap();
        b.write("empty", "").unwrap();
        b.symlink("link", "../../outside").unwrap();
        b.write("text", "last line without a newline").unwrap();
        b.write_bytes("unknown-encoding", &[0xfe, 0xff]).unwrap();
        b.commit(
            Identity {
                name: "Fixture",
                email: "test@example.invalid",
            },
            1_700_000_000,
            "files",
        )
        .unwrap();
        let f = b.finish().unwrap();
        let repo = Arc::new(repo::discover(&f.path()).unwrap());
        let files = Arc::new(files::list(&repo).unwrap());
        let head = repo.head.clone();
        let reader = SourceReader::new(repo, files, None, BTreeMap::new(), None);
        let doc = |i| serde_json::from_slice::<Value>(&reader.read(i).unwrap()).unwrap();
        for i in 0..reader.len() {
            assert_eq!(doc(i)["head"], head);
            assert_eq!(doc(i)["id"], i);
        }
        assert!(doc(0)["reason"].as_str().unwrap().contains("binary"));
        assert_eq!(doc(1), json!({"head":head,"id":1,"text":"","ranges":[]}));
        assert!(doc(2)["reason"].as_str().unwrap().contains("symbolic link"));
        assert_eq!(
            doc(3),
            json!({"head":head,"id":3,"text":"last line without a newline","ranges":[]})
        );
        assert_eq!(
            doc(4),
            json!({"head":head,"id":4,"text":r"\xFE\xFF","encoding":"escaped-bytes","ranges":[]})
        );
        assert_eq!(display_text(b"\xff\\xFF\n\xc3\xa9\n"), "\\xFF\\\\xFF\né\n");
    }
}
