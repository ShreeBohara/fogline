//! `land.json`: the facts per line that the map draws as land.
//!
//! For every line of every text file it says from which kind of commit the
//! line comes, and from which day, and where the text of the line starts and
//! ends. What the map makes of them (fog, haze, clear ground) is decided in
//! the viewer; `docs/adr/0011-four-kinds-of-ground.md` says why.
//!
//! The commits have no ids, names, messages or times of day here. An export
//! can be published, and the map does not need them.
//!
//! Two steps make the file. [`trace`] finds the commit of every line, which
//! can take seconds, so the result is kept between runs. [`Land::add_shapes`]
//! reads the files at HEAD, which takes a fraction of a second. The shapes
//! show the outline of the source, so an export has them only when it was
//! asked for source, and the kept result never has them.

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};

use crate::attribution::Class;
use crate::blobs;
use crate::bundle::SurvivingCounts;
use crate::classify::Flags;
use crate::files::{FileEntry, Files};
use crate::git;
use crate::origins;
use crate::repo::Repository;
use crate::surviving::{CommitIndex, OriginCommit};

pub const SCHEMA: &str = "kenmap.land/0";

/// 2021-06-29T00:00:00Z, the day GitHub announced the preview of Copilot.
pub const BEFORE: i64 = 1_624_924_800;

const DAY: i64 = 24 * 60 * 60;

/// A file with more lines gets no shapes: on the map its lines would be far
/// thinner than a pixel.
const MOST_SHAPED_LINES: i64 = 20_000;

/// The numbers in [`LandCommits::class`]. They are part of the format.
const NO_MARK: u8 = 0;
const BOT: u8 = 1;
const AGENT: u8 = 2;
const UNKNOWN: u8 = 3;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "bundle-schema", derive(schemars::JsonSchema))]
pub struct Land {
    /// The name and version of this format.
    #[cfg_attr(feature = "bundle-schema", schemars(schema_with = "schema_id"))]
    pub schema: String,
    /// 2021-06-29T00:00:00Z in seconds since 1970, the day of the preview of
    /// GitHub Copilot.
    pub before: i64,
    pub commits: LandCommits,
    /// One entry per file, in the order of files.json. Null for a file
    /// without lines: binary, empty, or a symbolic link.
    pub files: Vec<Option<LandFile>>,
}

/// One entry for each day and class of the commits that still own a line at
/// HEAD, oldest first. Commits of one class on one day share an entry.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "bundle-schema", derive(schemars::JsonSchema))]
pub struct LandCommits {
    /// The start of the committer's day in UTC, in seconds since 1970, or 0
    /// when git cannot read the date. No time of day, because an export can
    /// be published and would show when people work.
    pub at: Vec<i64>,
    /// 0 no mark, 1 bot, 2 agent-attributed, 3 unknown: the line is from a
    /// commit of this day or an older one that a shallow clone does not hold.
    pub class: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "bundle-schema", derive(schemars::JsonSchema))]
pub struct LandFile {
    /// Pairs: a number of lines, and an index into the commits. The numbers
    /// of lines add up to the file's lines.
    pub spans: Vec<u32>,
    /// Base64 of two bytes per line: the first column with text, and the
    /// column after the last one. A tab counts as 4 columns, both numbers
    /// stop at 255, and a line without text is 0, 0. Missing in an export
    /// without source, for generated and vendored files, and above 20,000
    /// lines.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "bundle-schema", schemars(with = "String"))]
    pub shape: Option<String>,
}

#[cfg(feature = "bundle-schema")]
fn schema_id(_: &mut schemars::SchemaGenerator) -> schemars::Schema {
    schemars::json_schema!({ "const": SCHEMA })
}

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error(transparent)]
    Replay(#[from] origins::Error),
    #[error(transparent)]
    Git(#[from] git::Error),
    #[error("line origins disagree with the pinned history or file listing")]
    InconsistentSnapshot,
}

/// Finds the commit behind every line at HEAD. `commits` must come from the
/// same pinned repository as `files`.
pub fn trace(
    repo: &Repository,
    files: &Files,
    commits: &CommitIndex,
    jobs: usize,
) -> Result<Land, Error> {
    let origins = origins::replay(repo, &files.entries, jobs)?;
    let mut owns_a_line = vec![false; origins.commits.len()];
    for &commit in origins.lines.iter().flatten() {
        owns_a_line[commit as usize] = true;
    }

    // The day and the class of each commit that owns a line. The set sorts
    // them and holds each pair once.
    let mut facts = vec![(0, NO_MARK); origins.commits.len()];
    let mut entries = BTreeSet::new();
    for (index, id) in origins.commits.iter().enumerate() {
        if owns_a_line[index] {
            let commit = commits.get(id).ok_or(Error::InconsistentSnapshot)?;
            facts[index] = (start_of_day(commit.at), class_of(commit));
            entries.insert(facts[index]);
        }
    }
    let entries: Vec<(i64, u8)> = entries.into_iter().collect();
    // From the number of a commit to the number of its entry.
    let entry: Vec<u32> = facts
        .iter()
        .map(|facts| entries.binary_search(facts).unwrap_or_default() as u32)
        .collect();

    let land = Land {
        schema: SCHEMA.to_owned(),
        before: BEFORE,
        commits: LandCommits {
            at: entries.iter().map(|entry| entry.0).collect(),
            class: entries.iter().map(|entry| entry.1).collect(),
        },
        files: origins
            .lines
            .iter()
            .map(|lines| {
                (!lines.is_empty()).then(|| LandFile {
                    spans: lines
                        .chunk_by(|&a, &b| entry[a as usize] == entry[b as usize])
                        .flat_map(|run| [run.len() as u32, entry[run[0] as usize]])
                        .collect(),
                    shape: None,
                })
            })
            .collect(),
    };
    if land.fits(files) {
        Ok(land)
    } else {
        Err(Error::InconsistentSnapshot)
    }
}

/// The unreadable date, 0, stays 0.
fn start_of_day(at: i64) -> i64 {
    at.div_euclid(DAY) * DAY
}

fn class_of(commit: &OriginCommit) -> u8 {
    if commit.shallow_boundary {
        // Git shows every line that is older than this clone's history as
        // if it came from the oldest commit it holds.
        return UNKNOWN;
    }
    match commit.class {
        Class::Unsigned => NO_MARK,
        Class::Automation => BOT,
        Class::AgentAttributed => AGENT,
    }
}

impl Land {
    /// True when this describes exactly these files, with every index in
    /// range. A result that was kept on disk is checked with it too.
    pub fn fits(&self, files: &Files) -> bool {
        let commits = self.commits.at.len();
        self.schema == SCHEMA
            && self.before == BEFORE
            && self.commits.class.len() == commits
            && self.commits.class.iter().all(|&class| class <= UNKNOWN)
            && self.commits.at.iter().all(|&at| start_of_day(at) == at)
            && self.files.len() == files.entries.len()
            && self.files.iter().zip(&files.entries).all(|(land, file)| {
                let (pairs, left_over) = land
                    .as_ref()
                    .map_or(&[][..], |land| &land.spans)
                    .as_chunks::<2>();
                let lines: u64 = pairs.iter().map(|&[lines, _]| u64::from(lines)).sum();
                left_over.is_empty()
                    && land.is_some() == (file.lines > 0)
                    && lines == file.lines.max(0) as u64
                    && pairs.iter().all(|&[_, commit]| (commit as usize) < commits)
            })
    }

    /// The lines of each file that belong to agents and to bots.
    pub fn counts(&self) -> SurvivingCounts {
        let of_class = |wanted: u8| {
            self.files
                .iter()
                .map(|file| {
                    let spans = file.as_ref().map_or(&[][..], |file| &file.spans);
                    spans
                        .as_chunks::<2>()
                        .0
                        .iter()
                        .filter(|&&[_, commit]| self.commits.class[commit as usize] == wanted)
                        .map(|&[lines, _]| u64::from(lines))
                        .sum()
                })
                .collect()
        };
        SurvivingCounts {
            surviving_agent: of_class(AGENT),
            surviving_automation: of_class(BOT),
        }
    }

    /// Adds where the text of each line starts and ends.
    pub fn add_shapes(&mut self, repo: &Repository, files: &Files) -> Result<(), Error> {
        let wanted = |file: &FileEntry| {
            (1..=MOST_SHAPED_LINES).contains(&file.lines)
                && !file.flags.contains(Flags::GENERATED)
                && !file.flags.contains(Flags::VENDORED)
        };
        let mut fits = true;
        blobs::read_each(repo, &files.entries, wanted, |index, content| {
            let shape = shape(content);
            match &mut self.files[index] {
                Some(file) if shape.len() as i64 == 2 * files.entries[index].lines => {
                    file.shape = Some(base64(&shape));
                }
                _ => fits = false,
            }
        })?;
        if fits {
            Ok(())
        } else {
            Err(Error::InconsistentSnapshot)
        }
    }
}

/// Two bytes for each line, as [`LandFile::shape`] describes them.
fn shape(content: &[u8]) -> Vec<u8> {
    content
        .split_inclusive(|&byte| byte == b'\n')
        .flat_map(text_columns)
        .collect()
}

/// The first column of a line that has text, and the column after the last
/// one. A character is one column wide, as in an editor for most scripts,
/// and so is a byte that is not valid UTF-8. The line break is white space,
/// so Windows line ends add nothing.
fn text_columns(line: &[u8]) -> [u8; 2] {
    let mut column: usize = 0;
    let mut text = None;
    'line: for chunk in line.utf8_chunks() {
        let invalid = chunk.invalid().iter().map(|_| char::REPLACEMENT_CHARACTER);
        for character in chunk.valid().chars().chain(invalid) {
            let next = column + if character == '\t' { 4 } else { 1 };
            if !character.is_whitespace() {
                let (start, _) = text.unwrap_or((column, next));
                text = Some((start, next));
                if next >= 255 {
                    // Both numbers are known. A minified file can go on for
                    // megabytes.
                    break 'line;
                }
            }
            column = next;
        }
    }
    let (start, end) = text.unwrap_or((0, 0));
    [start.min(255) as u8, end.min(255) as u8]
}

/// Standard base64 with padding, which `atob` in a browser reads. These few
/// lines save a dependency.
fn base64(bytes: &[u8]) -> String {
    const DIGITS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut text = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for group in bytes.chunks(3) {
        // Three bytes are 24 bits, which are four digits of 6 bits.
        let bits = group
            .iter()
            .chain(&[0, 0])
            .take(3)
            .fold(0, |bits, &byte| bits << 8 | usize::from(byte));
        for digit in 0..4 {
            text.push(if digit <= group.len() {
                char::from(DIGITS[bits >> (18 - 6 * digit) & 63])
            } else {
                '='
            });
        }
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn columns_run_from_the_first_to_the_last_character_with_text() {
        for (line, expected) in [
            (&b"text\n"[..], [0, 4]),
            (b"  text  \n", [2, 6]),
            (b"no line break", [0, 13]),
            (b"\ttab\n", [4, 7]),
            // Always 4, wherever the tab stands.
            (b" \t a\tb\n", [6, 12]),
            (b"windows\r\n", [0, 7]),
            (b"\n", [0, 0]),
            (b"\r\n", [0, 0]),
            (b" \t \n", [0, 0]),
            ("  \u{e9}t\u{e9} \u{4f60}\n".as_bytes(), [2, 7]),
            // Latin-1, which is not valid UTF-8.
            (b" caf\xe9 \xff\xfe\n", [1, 8]),
        ] {
            assert_eq!(text_columns(line), expected, "{:?}", line.escape_ascii());
        }
    }

    #[test]
    fn columns_stop_at_255() {
        let line = |spaces, letters| " ".repeat(spaces) + &"x".repeat(letters);
        assert_eq!(text_columns(line(0, 254).as_bytes()), [0, 254]);
        assert_eq!(text_columns(line(0, 255).as_bytes()), [0, 255]);
        assert_eq!(text_columns(line(3, 1_000_000).as_bytes()), [3, 255]);
        assert_eq!(text_columns(line(254, 1).as_bytes()), [254, 255]);
        assert_eq!(text_columns(line(70_000, 1).as_bytes()), [255, 255]);
    }

    #[test]
    fn a_shape_has_two_bytes_for_each_line_git_counts() {
        assert!(shape(b"").is_empty());
        assert_eq!(shape(b"a\n\n  b"), [0, 1, 0, 0, 2, 3]);
        assert_eq!(shape(b"a\n\n  b\n"), [0, 1, 0, 0, 2, 3]);
        // An old Mac line end is no line break to git either.
        assert_eq!(shape(b"a\rb\n"), [0, 3]);
    }

    #[test]
    fn base64_matches_the_examples_of_rfc_4648() {
        for (bytes, text) in [
            (&b""[..], ""),
            (b"f", "Zg=="),
            (b"fo", "Zm8="),
            (b"foo", "Zm9v"),
            (b"foob", "Zm9vYg=="),
            (b"fooba", "Zm9vYmE="),
            (b"foobar", "Zm9vYmFy"),
            (b"\xfb\xff\xfe", "+//+"),
        ] {
            assert_eq!(base64(bytes), text);
        }
    }
}
