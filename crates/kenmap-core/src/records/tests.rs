#![allow(clippy::unwrap_used)]

use super::*;
use crate::{files, repo};
use fogline_testkit::{Identity, RepoBuilder};
use serde_json::json;

const WHO: Identity = Identity {
    name: "Fixture",
    email: "fixture@example.test",
};
const T: i64 = 1_767_603_600;
const SHA: &str = "0123456789abcdef0123456789abcdef01234567";

fn entry(path: &str, lines: i64) -> FileEntry {
    FileEntry {
        path: path.to_owned(),
        raw_path: None,
        blob_id: String::new(),
        bytes: 100,
        lines,
        language: None,
        flags: Default::default(),
    }
}

#[test]
fn git_ai_reads_all_key_forms_and_quoted_paths() {
    let records = parse_git_ai(
        br#""folder/line
break"
  0123456789abcdef 1-4
  h_0123456789abcd 2-3
  s_0123456789abcd::t_0123456789abcd 3
path"with-quote
  0123456 1
---
{"schema_version":"authorship/3.0.0","base_commit_sha":"","humans":{"h_0123456789abcd":{"author":"ignored"}},"sessions":{"s_0123456789abcd":{"id":"ignored"}},"prompts":{"0123456789abcdef":{"messages":["ignored"]},"0123456":{}}}"#,
        &[entry("folder/line\nbreak", 5), entry("path\"with-quote", 1)],
        None,
    )
    .unwrap();
    assert_eq!(
        records[b"folder/line\nbreak".as_slice()],
        [
            Interval {
                lines: 0..1,
                contributor: Contributor::Ai
            },
            Interval {
                lines: 1..2,
                contributor: Contributor::Human
            },
            Interval {
                lines: 2..4,
                contributor: Contributor::Ai
            },
        ]
    );
    assert_eq!(
        records[b"path\"with-quote".as_slice()],
        [Interval {
            lines: 0..1,
            contributor: Contributor::Ai
        }]
    );
}

#[test]
fn git_ai_reads_only_the_note_for_the_pinned_object() {
    let b = RepoBuilder::new().unwrap();
    b.write("file", "one\ntwo\n").unwrap();
    let old = b.commit(WHO, T, "older").unwrap();
    b.write("file", "one\ntwo\nthree\n").unwrap();
    let pinned = b.commit(WHO, T + 1, "pinned").unwrap();
    let f = b.finish().unwrap();
    let repository = repo::discover(&f.path()).unwrap();
    let inventory = files::list(&repository).unwrap();
    let entries = &inventory.entries;
    assert!(
        note_index(&repository, [pinned.as_str()])
            .unwrap()
            .is_empty()
    );

    let note = |line: u8| {
        format!(
            "file\n  0123456789abcdef {line}\n---\n{}",
            json!({
                "schema_version": "authorship/3.0.0",
                "base_commit_sha": old,
                "prompts": {"0123456789abcdef": {}}
            })
        )
    };
    let add = |id: &str, line: u8| {
        f.git([
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.test",
            "notes",
            "--ref=refs/notes/ai",
            "add",
            "-m",
            &note(line),
            id,
        ])
        .unwrap();
    };
    add(&old, 2);
    assert!(
        note_index(&repository, [pinned.as_str()])
            .unwrap()
            .is_empty()
    );
    add(&pinned, 3);
    let notes = note_index(&repository, [pinned.as_str()]).unwrap();
    assert_eq!(notes.len(), 1);
    assert_eq!(
        read_note(
            &repository,
            &notes[&pinned],
            entries,
            &BTreeSet::from([b"file".as_slice()])
        )
        .unwrap()[b"file".as_slice()],
        [Interval {
            lines: 2..3,
            contributor: Contributor::Ai
        }]
    );
}

#[test]
fn agent_trace_uses_range_overrides_without_reading_links() {
    let json = json!({
        "version": "0.1.0",
        "id": "550e8400-e29b-41d4-a716-446655440000",
        "timestamp": "2026-01-25T10:00:00Z",
        "vcs": {"type": "git", "revision": SHA},
        "files": [
            {"path":"file", "conversations":[
                {"url":"https://unused.invalid/private", "contributor":{"type":"ai"}, "ranges":[
                    {"start_line":1, "end_line":1},
                    {"start_line":2, "end_line":3, "contributor":{"type":"mixed"}}
                ]},
                {"ranges":[{"start_line":4, "end_line":4}]}
            ]}
        ]
    });
    let input = serde_json::to_vec(&json).unwrap();
    let local = tempfile::NamedTempFile::new().unwrap();
    std::fs::write(local.path(), &input).unwrap();
    let trace = AgentTrace::read(local.path()).unwrap();
    assert_eq!(trace.revision(), SHA);
    let files = [entry("file", 4)];
    assert_eq!(
        trace
            .resolve(&files, &BTreeSet::from([b"file".as_slice()]))
            .unwrap()[b"file".as_slice()],
        [
            Interval {
                lines: 0..1,
                contributor: Contributor::Ai
            },
            Interval {
                lines: 1..3,
                contributor: Contributor::Mixed
            },
            Interval {
                lines: 3..4,
                contributor: Contributor::Unknown
            },
        ]
    );
}

#[test]
fn rejects_conflicts_bad_bounds_and_oversized_inputs() {
    let files = [entry("file", 3)];
    let mut builder = Builder::new(&files);
    builder.add(b"file", 1, 2, Contributor::Ai).unwrap();
    builder.add(b"file", 2, 2, Contributor::Human).unwrap();
    assert!(builder.finish().is_err());
    let mut builder = Builder::new(&files);
    assert!(builder.add(b"file", 0, 1, Contributor::Ai).is_err());
    assert!(builder.add(b"file", 2, 4, Contributor::Ai).is_err());
    assert!(builder.add(b"../file", 1, 1, Contributor::Ai).is_err());
    assert!(matches!(
        bounded_read(io::repeat(0).take(MAX_BYTES + 1)),
        Err(Error::TooLarge)
    ));
}

#[test]
fn validates_envelopes_and_accepts_crlf_and_empty_notes() {
    let entry = [entry("file with space", 1)];
    let valid = "\"file with space\"\r\n  0123456 1\r\n---\r\n{\"schema_version\":\"authorship/3.0.0\",\"base_commit_sha\":\"\",\"prompts\":{\"0123456\":{}}}\r\n";
    assert!(parse_git_ai(valid.as_bytes(), &entry, None).is_ok());
    let invalid = valid.replace(
        "\"base_commit_sha\":\"\"",
        "\"base_commit_sha\":\"not-a-sha\"",
    );
    assert!(parse_git_ai(invalid.as_bytes(), &entry, None).is_err());
    let missing = valid.replace("\"base_commit_sha\":\"\",", "");
    assert!(parse_git_ai(missing.as_bytes(), &entry, None).is_err());
    assert!(parse_git_ai(b" \r\n", &entry, None).unwrap().is_empty());

    let valid = json!({
        "version": "0.1.0", "id": "550e8400-e29b-41d4-a716-446655440000",
        "timestamp": "2026-01-25T10:00:00Z",
        "vcs": {"type": "git", "revision": SHA}, "files": []
    });
    for field in ["id", "timestamp"] {
        let mut missing = valid.clone();
        missing.as_object_mut().unwrap().remove(field);
        assert!(AgentTrace::parse(&serde_json::to_vec(&missing).unwrap()).is_err());
        let mut wrong_type = valid.clone();
        wrong_type[field] = json!(12);
        assert!(AgentTrace::parse(&serde_json::to_vec(&wrong_type).unwrap()).is_err());
    }
}

#[test]
fn projections_ignore_unrelated_claims_and_validate_selected_paths() {
    let entries = [entry("wanted", 1)];
    let selected = BTreeSet::from([b"wanted".as_slice()]);
    let note = br#"wanted
  0123456 1
other
  broken unrelated range
---
{"schema_version":"authorship/3.0.0","base_commit_sha":"","prompts":{"0123456":{}}}"#;
    assert!(parse_git_ai(note, &entries, Some(&selected)).is_ok());
    assert!(parse_git_ai(note, &entries, None).is_err());
    assert!(parse_git_ai(note, &[], Some(&selected)).is_err());

    let trace = json!({
        "version":"0.1.0", "id":"fixture", "timestamp":"2026-12-02T16:00:00Z",
        "vcs":{"type":"git", "revision":SHA},
        "files":[
            {"path":"wanted", "conversations":[{"ranges":[{"start_line":1, "end_line":1}]}]},
            {"path":"other", "conversations":[{"ranges":[{"start_line":2, "end_line":1}]}]}
        ]
    });
    let trace = AgentTrace::parse(&serde_json::to_vec(&trace).unwrap()).unwrap();
    assert_eq!(trace.resolve(&entries, &selected).unwrap().len(), 1);
    assert!(trace.resolve(&[], &selected).is_err());
}
