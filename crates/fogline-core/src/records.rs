//! Local line-level records for the pinned commit's post-image.
//!
//! Supported input formats, checked 2026-12-02: Git AI authorship/3.0.0
//! (https://github.com/git-ai-project/git-ai/blob/main/specs/git_ai_standard_v3.0.0.md)
//! and Agent Trace RFC 0.1.0 (https://agent-trace.dev/, CC BY 4.0).
//! A record describes its own revision's post-image. Supply that revision's
//! file inventory and use historical paths and coordinates for older records.
//! Git AI uses the attached commit and the last attestation covering a line.
//! See https://github.com/git-ai-project/git-ai/blob/main/src/authorship/authorship_log_serialization.rs.
//! An Agent Trace range can override its conversation's contributor. Conflicting
//! overlaps are rejected because the RFC supplies no ordering rule. Both
//! projections discard author identities, prompts, URLs, and other metadata.
//! They return zero-based, half-open intervals grouped by exact Git path.
//! Uncovered lines have no record. A supplied `Unknown` range is retained
//! as an explicit claim and can be distinguished from an uncovered line.

use std::collections::{BTreeMap, BTreeSet};
use std::fs::File;
use std::io::{self, BufRead, BufReader, Read};
use std::ops::Range;
use std::path::Path;
use std::process::{Command, Stdio};

use serde::de::IgnoredAny;
use serde::{Deserialize, Deserializer};

use crate::{files::FileEntry, git, repo::Repository};

const MAX_BYTES: u64 = 8 * 1024 * 1024;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Contributor {
    Ai,
    Human,
    Mixed,
    Unknown,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Interval {
    /// Zero-based, half-open coordinates in the file at the pinned commit.
    pub lines: Range<usize>,
    pub contributor: Contributor,
}

/// Exact Git paths with sorted, disjoint intervals.
pub type Records = BTreeMap<Vec<u8>, Vec<Interval>>;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("could not read local attribution records: {0}")]
    Io(#[from] io::Error),
    #[error("could not read the local Git AI note")]
    Git,
    #[error("local attribution record exceeds the 8 MiB input limit")]
    TooLarge,
    #[error("invalid local attribution record: {0}")]
    Invalid(&'static str),
}

/// Lookup a zero-based line in a projected file's sorted intervals.
pub fn at(spans: &[Interval], line: usize) -> Option<Contributor> {
    spans
        .get(spans.partition_point(|s| s.lines.end <= line))
        .filter(|s| s.lines.contains(&line))
        .map(|s| s.contributor)
}

/// Resolve two records written at the same revision. An explicit unknown
/// yields to specific evidence. Opposed affirmative statements stay unknown.
pub fn combine(
    note: Option<Contributor>,
    trace: Option<Contributor>,
) -> Option<(&'static str, Contributor)> {
    match (note, trace) {
        (None, None) => None,
        (Some(a), Some(b)) if a == b => Some(("both-records", a)),
        (Some(Contributor::Unknown) | None, Some(b)) => Some(("agent-trace", b)),
        (Some(a), Some(Contributor::Unknown) | None) => Some(("git-ai", a)),
        (Some(_), Some(_)) => Some(("conflicting-records", Contributor::Unknown)),
    }
}

/// Read the local Git AI notes mapping once and keep only wanted commit IDs.
/// The result pins each matching note blob for later reads.
pub fn note_index<'a>(
    repo: &Repository,
    wanted: impl IntoIterator<Item = &'a str>,
) -> Result<BTreeMap<String, String>, Error> {
    let wanted: BTreeSet<_> = wanted.into_iter().collect();
    if !wanted
        .iter()
        .all(|id| crate::repo::is_object_id(id.as_bytes(), repo.object_format))
    {
        return Err(Error::Invalid(
            "Git AI note lookup requires full commit IDs",
        ));
    }
    if wanted.is_empty() {
        return Ok(BTreeMap::new());
    }
    let mut child = offline_git(repo)
        .args(["notes", "--ref=refs/notes/ai", "list"])
        .env_remove("GIT_NOTES_REF")
        .stdout(Stdio::piped())
        .spawn()?;
    let reader = BufReader::new(child.stdout.take().expect("piped stdout"));
    let result = read_note_index(repo, &wanted, reader);
    if result.is_err() {
        let _ = child.kill();
    }
    let status = child.wait()?;
    let notes = result?;
    if !status.success() {
        return Err(Error::Git);
    }
    Ok(notes)
}

fn read_note_index(
    repo: &Repository,
    wanted: &BTreeSet<&str>,
    mut reader: impl BufRead,
) -> Result<BTreeMap<String, String>, Error> {
    let mut notes = BTreeMap::new();
    let mut line = Vec::new();
    // Two SHA-256 object IDs, a space, and a newline.
    const MAX_ROW: u64 = 130;
    loop {
        line.clear();
        if reader.by_ref().take(MAX_ROW).read_until(b'\n', &mut line)? == 0 {
            break;
        }
        let row = line.strip_suffix(b"\n").ok_or(Error::Git)?;
        let row = std::str::from_utf8(row).map_err(|_| Error::Git)?;
        let (blob, commit) = row.split_once(' ').ok_or(Error::Git)?;
        for id in [blob, commit] {
            if !crate::repo::is_object_id(id.as_bytes(), repo.object_format) {
                return Err(Error::Git);
            }
        }
        if wanted.contains(commit) && notes.insert(commit.to_owned(), blob.to_owned()).is_some() {
            return Err(Error::Git);
        }
    }
    Ok(notes)
}

/// Read a previously captured local note blob against its attached commit's inventory.
pub fn read_note(
    repo: &Repository,
    blob_id: &str,
    files: &[FileEntry],
    paths: &BTreeSet<&[u8]>,
) -> Result<Records, Error> {
    if !crate::repo::is_object_id(blob_id.as_bytes(), repo.object_format) {
        return Err(Error::Invalid("Git AI note requires a full blob ID"));
    }
    let mut command = offline_git(repo);
    command.args(["cat-file", "blob", blob_id]);
    let bytes = read_git_blob(command)?;
    parse_git_ai(&bytes, files, Some(paths))
}

fn offline_git(repo: &Repository) -> Command {
    let mut command = git::command();
    command
        // Also blocks network transports on old Git without NO_LAZY_FETCH.
        .env("GIT_ALLOW_PROTOCOL", "")
        .current_dir(&repo.root)
        .stderr(Stdio::null());
    command
}

fn read_git_blob(mut command: Command) -> Result<Vec<u8>, Error> {
    let mut child = command.stdout(Stdio::piped()).spawn()?;
    let result = bounded_read(child.stdout.take().expect("piped stdout"));
    if result.is_err() {
        let _ = child.kill();
    }
    let status = child.wait()?;
    let bytes = result?;
    if !status.success() {
        return Err(Error::Git);
    }
    Ok(bytes)
}

fn bounded_read(input: impl Read) -> Result<Vec<u8>, Error> {
    let mut bytes = Vec::new();
    input.take(MAX_BYTES + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(Error::TooLarge);
    }
    Ok(bytes)
}

struct Builder<'a> {
    sizes: BTreeMap<&'a [u8], usize>,
    pending: Records,
}

impl<'a> Builder<'a> {
    fn new(files: &'a [FileEntry]) -> Self {
        let sizes = files
            .iter()
            .filter_map(|file| {
                let lines = usize::try_from(file.lines).ok()?;
                (lines > 0).then_some((file.git_path(), lines))
            })
            .collect();
        Self {
            sizes,
            pending: Records::new(),
        }
    }

    fn add(
        &mut self,
        path: &[u8],
        start: usize,
        end: usize,
        contributor: Contributor,
    ) -> Result<(), Error> {
        let size = self.sizes.get(path).ok_or(Error::Invalid(
            "path is not a text file in the pinned commit",
        ))?;
        if start == 0 || start > end || end > *size {
            return Err(Error::Invalid("line range is outside the pinned file"));
        }
        self.pending
            .entry(path.to_vec())
            .or_default()
            .push(Interval {
                lines: start - 1..end,
                contributor,
            });
        Ok(())
    }

    fn finish(mut self) -> Result<Records, Error> {
        for ranges in self.pending.values_mut() {
            ranges.sort_unstable_by_key(|span| (span.lines.start, span.lines.end));
            let mut merged: Vec<Interval> = Vec::new();
            for span in ranges.drain(..) {
                if let Some(previous) = merged.last_mut() {
                    if span.lines.start <= previous.lines.end
                        && span.contributor == previous.contributor
                    {
                        previous.lines.end = previous.lines.end.max(span.lines.end);
                        continue;
                    }
                    if span.lines.start < previous.lines.end {
                        return Err(Error::Invalid(
                            "overlapping ranges have conflicting contributor classes",
                        ));
                    }
                }
                merged.push(span);
            }
            *ranges = merged;
        }
        Ok(self.pending)
    }
}

#[derive(Deserialize)]
struct GitAiMetadata {
    schema_version: String,
    base_commit_sha: String,
    // Store only opaque keys, even when the value contains an identity or transcript.
    prompts: BTreeMap<String, IgnoredAny>,
    #[serde(default)]
    sessions: BTreeMap<String, IgnoredAny>,
    #[serde(default)]
    humans: BTreeMap<String, IgnoredAny>,
}

fn parse_git_ai(
    bytes: &[u8],
    files: &[FileEntry],
    paths: Option<&BTreeSet<&[u8]>>,
) -> Result<Records, Error> {
    let text =
        std::str::from_utf8(bytes).map_err(|_| Error::Invalid("Git AI note is not UTF-8"))?;
    if text.trim().is_empty() {
        return Ok(Records::new());
    }
    let mut records = Builder::new(files);
    let mut cursor = text;
    let mut path = None;
    let mut attestations = Vec::new();
    // Consume quoted paths as a unit, as the format allows a newline inside
    // a quoted path. The next line break after its closing quote ends it.
    let metadata = loop {
        if let Some(json) = cursor
            .strip_prefix("---\n")
            .or_else(|| cursor.strip_prefix("---\r\n"))
        {
            break serde_json::from_str::<GitAiMetadata>(json)
                .map_err(|_| Error::Invalid("Git AI metadata is malformed"))?;
        }
        let (line, rest) = cursor
            .split_once('\n')
            .ok_or(Error::Invalid("Git AI note is missing its divider"))?;
        let line = line.strip_suffix('\r').unwrap_or(line);
        if let Some(quoted) = cursor.strip_prefix('"')
            && (line.contains([' ', '\t']) || !records.sizes.contains_key(line.as_bytes()))
        {
            let (name, rest) = quoted
                .match_indices('"')
                .find_map(|(i, _)| {
                    let after = &quoted[i + 1..];
                    let rest = after
                        .strip_prefix("\r\n")
                        .or_else(|| after.strip_prefix('\n'))?;
                    Some((&quoted[..i], rest))
                })
                .ok_or(Error::Invalid("unterminated Git AI path"))?;
            path = Some(name.as_bytes());
            cursor = rest;
            continue;
        }
        cursor = rest;
        if let Some(entry) = line.strip_prefix("  ") {
            let name = path.ok_or(Error::Invalid("Git AI range is missing a path"))?;
            if paths.is_some_and(|selected| !selected.contains(name)) {
                continue;
            }
            let (key, ranges) = entry
                .split_once(' ')
                .ok_or(Error::Invalid("malformed Git AI range"))?;
            attestations.push((name, key, ranges));
        } else if !line.is_empty() {
            if line.contains([' ', '\t']) {
                return Err(Error::Invalid("malformed Git AI path"));
            }
            path = Some(line.as_bytes());
        }
    };
    if metadata.schema_version != "authorship/3.0.0" {
        return Err(Error::Invalid("unsupported Git AI schema version"));
    }
    // The base can differ from the attached commit (or be empty at a root).
    // It never selects the inventory used for projection.
    if !metadata.base_commit_sha.is_empty()
        && !hex_id(&metadata.base_commit_sha, 40)
        && !hex_id(&metadata.base_commit_sha, 64)
    {
        return Err(Error::Invalid(
            "Git AI base_commit_sha must be a full Git commit ID",
        ));
    }
    for (path, key, ranges) in attestations {
        let class = git_ai_contributor(&metadata, key)?;
        let mut previous_end = 0;
        for chunk in ranges.split(',') {
            let (start, end) = chunk.split_once('-').unwrap_or((chunk, chunk));
            let start = positive_number(start)?;
            let end = positive_number(end)?;
            if start <= previous_end {
                return Err(Error::Invalid(
                    "Git AI ranges must ascend within an attestation",
                ));
            }
            records.add(path, start, end, class)?;
            previous_end = end;
        }
    }
    for ranges in records.pending.values_mut() {
        *ranges = resolve_last_attestation(ranges);
    }
    Ok(records.pending)
}

/// Visit only interval boundaries. The greatest active index is the last
/// attestation in the note, including when a later range splits an earlier one.
fn resolve_last_attestation(ranges: &[Interval]) -> Vec<Interval> {
    let mut boundaries = Vec::with_capacity(2 * ranges.len());
    for (index, range) in ranges.iter().enumerate() {
        boundaries.push((range.lines.start, index, true));
        boundaries.push((range.lines.end, index, false));
    }
    boundaries.sort_unstable();
    let mut active: BTreeSet<usize> = BTreeSet::new();
    let mut resolved: Vec<Interval> = Vec::new();
    let mut previous = 0;
    for (position, index, begins) in boundaries {
        if previous < position
            && let Some(&last) = active.last()
        {
            let contributor = ranges[last].contributor;
            if let Some(span) = resolved.last_mut()
                && span.contributor == contributor
                && span.lines.end == previous
            {
                span.lines.end = position;
            } else {
                resolved.push(Interval {
                    lines: previous..position,
                    contributor,
                });
            }
        }
        if begins {
            active.insert(index);
        } else {
            active.remove(&index);
        }
        previous = position;
    }
    resolved
}

fn hex_id(text: &str, len: usize) -> bool {
    text.len() == len && text.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn git_ai_contributor(metadata: &GitAiMetadata, key: &str) -> Result<Contributor, Error> {
    if let Some(human) = key.strip_prefix("h_") {
        if hex_id(human, 14) && metadata.humans.contains_key(key) {
            return Ok(Contributor::Human);
        }
    } else if let Some((session, trace)) = key.split_once("::") {
        if session.strip_prefix("s_").is_some_and(|id| hex_id(id, 14))
            && trace.strip_prefix("t_").is_some_and(|id| hex_id(id, 14))
            && metadata.sessions.contains_key(session)
        {
            return Ok(Contributor::Ai);
        }
    } else if (hex_id(key, 16) || hex_id(key, 7)) && metadata.prompts.contains_key(key) {
        return Ok(Contributor::Ai);
    }
    Err(Error::Invalid(
        "Git AI attestation key is unsupported or missing from metadata",
    ))
}

fn positive_number(value: &str) -> Result<usize, Error> {
    if value.bytes().all(|byte| byte.is_ascii_digit())
        && let Ok(number) = value.parse::<usize>()
    {
        return Ok(number);
    }
    Err(Error::Invalid("malformed line number"))
}

/// A validated trace projected down to its commit and per-file ranges.
pub struct AgentTrace {
    revision: String,
    files: Vec<TraceFile>,
}

#[derive(Deserialize)]
struct TraceEnvelope {
    version: String,
    #[serde(rename = "id", deserialize_with = "nonempty_string")]
    _id: (),
    #[serde(rename = "timestamp", deserialize_with = "nonempty_string")]
    _timestamp: (),
    vcs: TraceRevision,
    files: Vec<TraceFile>,
}

#[derive(Deserialize)]
struct TraceRevision {
    #[serde(rename = "type")]
    kind: String,
    revision: String,
}

#[derive(Deserialize)]
struct TraceFile {
    path: String,
    conversations: Vec<TraceConversation>,
}

#[derive(Deserialize)]
struct TraceConversation {
    contributor: Option<TraceContributor>,
    ranges: Vec<TraceRange>,
}

#[derive(Deserialize)]
struct TraceContributor {
    #[serde(rename = "type")]
    kind: Contributor,
}

#[derive(Deserialize)]
struct TraceRange {
    start_line: usize,
    end_line: usize,
    contributor: Option<TraceContributor>,
}

fn nonempty_string<'de, D: Deserializer<'de>>(input: D) -> Result<(), D::Error> {
    let value = String::deserialize(input)?;
    if value.trim().is_empty() {
        return Err(serde::de::Error::custom("empty required string"));
    }
    Ok(())
}

impl AgentTrace {
    /// Read an explicitly supplied, local, regular JSON file. Links are ignored.
    pub fn read(path: &Path) -> Result<Self, Error> {
        if !std::fs::metadata(path)?.is_file() {
            return Err(Error::Invalid("Agent Trace input must be a regular file"));
        }
        Self::parse(&bounded_read(File::open(path)?)?)
    }

    fn parse(bytes: &[u8]) -> Result<Self, Error> {
        let trace = serde_json::from_slice::<TraceEnvelope>(bytes)
            .map_err(|_| Error::Invalid("Agent Trace record is malformed"))?;
        if trace.version != "0.1.0" {
            return Err(Error::Invalid("unsupported Agent Trace version"));
        }
        let revision = trace.vcs.revision;
        if trace.vcs.kind != "git" || !(hex_id(&revision, 40) || hex_id(&revision, 64)) {
            return Err(Error::Invalid(
                "Agent Trace must identify a full Git revision",
            ));
        }
        Ok(Self {
            revision: revision.to_ascii_lowercase(),
            files: trace.files,
        })
    }

    /// The Git commit to use when selecting the file inventory.
    pub fn revision(&self) -> &str {
        &self.revision
    }

    /// Paths the supplied record claims to describe. The map validates all of
    /// them against the record's own revision before publishing a snapshot.
    pub fn paths(&self) -> BTreeSet<&[u8]> {
        self.files.iter().map(|f| f.path.as_bytes()).collect()
    }

    /// Project validated ranges against the inventory at `revision()`.
    pub fn resolve(&self, files: &[FileEntry], paths: &BTreeSet<&[u8]>) -> Result<Records, Error> {
        let mut records = Builder::new(files);
        for file in &self.files {
            if !paths.contains(file.path.as_bytes()) {
                continue;
            }
            for conversation in &file.conversations {
                let fallback = conversation
                    .contributor
                    .as_ref()
                    .map_or(Contributor::Unknown, |class| class.kind);
                for range in &conversation.ranges {
                    let class = range
                        .contributor
                        .as_ref()
                        .map_or(fallback, |class| class.kind);
                    records.add(
                        file.path.as_bytes(),
                        range.start_line,
                        range.end_line,
                        class,
                    )?;
                }
            }
        }
        records.finish()
    }
}

#[cfg(test)]
mod tests;
