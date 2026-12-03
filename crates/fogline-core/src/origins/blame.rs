//! Trace a single file on demand. Git's incremental format reports contiguous
//! runs without source lines. Only the run header and its final filename matter
//! here. All personal metadata between those two records is discarded.
use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::process::Stdio;
use std::sync::Arc;

use super::{Error, FileOrigins, LineOrigins, OriginSpan};
use crate::files::{FileEntry, path_argument};
use crate::git;
use crate::repo::{ObjectFormat, Repository, is_object_id};

/// Call with a regular text entry from the pinned inventory, after the history
/// check for missing objects. Explicit HEAD and literal path keep edits and
/// pathspec metacharacters out of the result.
pub fn blame_file(repo: &Repository, file: &FileEntry) -> Result<FileOrigins, Error> {
    let len = usize::try_from(file.lines).map_err(|_| Error::Invalid("non-text file"))?;
    if len == 0 {
        return Ok(FileOrigins {
            origins: LineOrigins {
                commits: Vec::new(),
                lines: vec![Vec::new()],
            },
            positions: Vec::new(),
        });
    }
    let path = path_argument(file.git_path()).ok_or(Error::Invalid("unrepresentable path"))?;
    let mut child = git::command()
        .current_dir(&repo.root)
        .env("GIT_ALLOW_PROTOCOL", "")
        .env("GIT_ATTR_SOURCE", &repo.head)
        .env_remove("GIT_DIFF_OPTS")
        .args([
            "-c",
            "blame.ignoreRevsFile=",
            "-c",
            "diff.renameLimit=0",
            "--literal-pathspecs",
            "blame",
            "--incremental",
            "--root",
            "--no-textconv",
            "--no-ext-diff",
            "--diff-algorithm=myers",
            &repo.head,
            "--",
        ])
        .arg(path)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|err| git::could_not_start(err, &repo.root))?;
    let result = parse(
        BufReader::new(child.stdout.take().expect("piped blame")),
        len,
        repo.object_format,
    );
    if result.is_err() {
        let _ = child.kill();
    }
    let status = child.wait()?;
    if !status.success() {
        return Err(Error::Git(git::Error::Failed {
            stderr: format!("blame exited with {status}"),
        }));
    }
    result
}

fn parse(mut reader: impl BufRead, len: usize, format: ObjectFormat) -> Result<FileOrigins, Error> {
    let mut commits = Vec::new();
    let mut ids = HashMap::new();
    let mut lines = vec![u32::MAX; len];
    let mut positions = Vec::new();
    let mut record = Vec::new();
    while reader.read_until(b'\n', &mut record)? != 0 {
        let header = std::str::from_utf8(&record).map_err(|_| Error::Invalid("blame header"))?;
        let mut fields = header.split_ascii_whitespace();
        let id = fields
            .next()
            .filter(|id| is_object_id(id.as_bytes(), format))
            .ok_or(Error::Invalid("blame commit ID"))?;
        let mut number = || {
            fields
                .next()
                .and_then(|s| s.parse::<usize>().ok())
                .filter(|&n| n != 0)
                .ok_or(Error::Invalid("blame coordinate"))
        };
        let start = number()? - 1;
        let first = number()? - 1;
        let count = number()?;
        let end = first
            .checked_add(count)
            .filter(|&end| end <= len)
            .ok_or(Error::Invalid("blame lines outside the file"))?;
        if fields.next().is_some()
            || start.checked_add(count).is_none()
            || lines[first..end].iter().any(|&n| n != u32::MAX)
        {
            return Err(Error::Invalid("invalid blame run"));
        }
        let index = match ids.get(id) {
            Some(&i) => i,
            None => {
                let i = u32::try_from(commits.len())
                    .map_err(|_| Error::Invalid("too many origin commits"))?;
                ids.insert(id.to_owned(), i);
                commits.push(id.to_owned());
                i
            }
        };
        lines[first..end].fill(index);
        loop {
            record.clear();
            if reader.read_until(b'\n', &mut record)? == 0 {
                return Err(Error::Invalid("missing blame filename"));
            }
            if let Some(encoded) = record.strip_prefix(b"filename ") {
                let raw = encoded
                    .strip_suffix(b"\n")
                    .ok_or(Error::Invalid("truncated filename"))?;
                let path = decode_path(raw).ok_or(Error::Invalid("invalid quoted Git path"))?;
                positions.push(OriginSpan {
                    head: first..end,
                    path: Arc::from(path),
                    start,
                });
                break;
            }
        }
        record.clear();
    }
    if lines.contains(&u32::MAX) {
        return Err(Error::Invalid("blame left a line without an origin"));
    }
    positions.sort_unstable_by_key(|span| span.head.start);
    Ok(FileOrigins {
        origins: LineOrigins {
            commits,
            lines: vec![lines],
        },
        positions,
    })
}

// Git C-quotes control characters even with core.quotepath=false. Paths can
// contain tabs, quotes, newlines and arbitrary non-UTF-8 bytes on Unix.
fn decode_path(raw: &[u8]) -> Option<Vec<u8>> {
    let Some(tail) = raw.strip_prefix(b"\"") else {
        return Some(raw.to_vec());
    };
    let mut chars = tail.strip_suffix(b"\"")?.iter().copied();
    let mut out = Vec::new();
    while let Some(c) = chars.next() {
        out.push(if c != b'\\' {
            c
        } else {
            match chars.next()? {
                b'\\' => b'\\',
                b'"' => b'"',
                b'a' => 7,
                b'b' => 8,
                b't' => b'\t',
                b'n' => b'\n',
                b'v' => 11,
                b'f' => 12,
                b'r' => b'\r',
                a @ b'0'..=b'3' => {
                    let octal = |c: u8| (b'0'..=b'7').contains(&c).then(|| c - b'0');
                    (a - b'0') * 64 + octal(chars.next()?)? * 8 + octal(chars.next()?)?
                }
                _ => return None,
            }
        });
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn c_quoted_historical_paths_keep_their_bytes() {
        assert_eq!(
            decode_path(br#""dir/a\t\042\377\\.rs""#),
            Some(b"dir/a\t\"\xff\\.rs".to_vec())
        );
        assert_eq!(
            decode_path(b"ordinary path"),
            Some(b"ordinary path".to_vec())
        );
        assert_eq!(decode_path(br#""bad\400""#), None);
    }
}
