//! Read one parent-to-child diff. Git emits a NUL-delimited raw file table,
//! then an ordinary patch in the same order. Only the range headers are
//! retained. Source lines can contain arbitrary bytes.

use std::collections::HashMap;
use std::io::BufRead;
use std::ops::Range;

use super::Error;

pub(super) const ARGS: &[&str] = &[
    // Git 2.25 predates diff.relative and rejects --no-relative.
    "-c",
    "diff.relative=false",
    "diff-tree",
    "--stdin",
    "--always",
    "--no-show-signature",
    "--format=tformat:%H %P",
    "-r",
    "--raw",
    "--no-abbrev",
    "--output-indicator-new=+",
    "--output-indicator-old=-",
    "--output-indicator-context= ",
    "--patch",
    "-z",
    "--diff-filter=AMRT",
    "-M50%",
    "-l1000",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "--text",
    "--submodule=short",
    "--ignore-submodules=none",
    "--diff-algorithm=myers",
    "--indent-heuristic",
    "--inter-hunk-context=0",
    "-U0",
];

pub(super) type Edge = HashMap<Vec<u8>, Delta>;

pub(super) struct Delta {
    pub from: Option<Vec<u8>>,
    pub created: bool,
    pub identical: bool,
    pub hunks: Vec<Hunk>,
}

pub(super) struct Hunk {
    pub old: Range<usize>,
    pub new: Range<usize>,
}

fn field(reader: &mut impl BufRead) -> Result<Vec<u8>, Error> {
    let mut bytes = Vec::new();
    reader.read_until(0, &mut bytes)?;
    if bytes.pop() != Some(0) || bytes.is_empty() {
        return Err(Error::Invalid("truncated raw diff"));
    }
    Ok(bytes)
}

pub(super) fn read_edge(
    reader: &mut impl BufRead,
    child: &str,
    parent: &str,
) -> Result<Edge, Error> {
    // diff-tree --stdin can silently skip an unknown object. Insist on
    // the requested pair even for an empty diff, when there are no paths.
    let header = field(reader)?;
    let mut ids = header.split(|&b| b == b' ');
    if ids.next() != Some(child.as_bytes())
        || ids.next() != Some(parent.as_bytes())
        || ids.next().is_some()
    {
        return Err(Error::Invalid(
            "parent diff did not match requested commits",
        ));
    }
    if reader.fill_buf()?.first() == Some(&b'\n') {
        reader.consume(1);
    }
    let mut records = Vec::new();
    let mut sections = Vec::new();
    while reader.fill_buf()?.first() == Some(&b':') {
        let header = field(reader)?;
        let fields = header.split(|&b| b == b' ').collect::<Vec<_>>();
        let [_, _, old, new, status] = fields.as_slice() else {
            return Err(Error::Invalid("raw diff header"));
        };
        let status = status.first().ok_or(Error::Invalid("empty file status"))?;
        let first = field(reader)?;
        let (path, from) = if *status == b'R' {
            (field(reader)?, Some(first))
        } else {
            (first, None)
        };
        sections.push(records.len());
        if *status == b'T' {
            // A type change appears once in the raw table, then as a
            // deletion and an addition in the patch. It breaks lineage.
            sections.push(records.len());
        }
        records.push((
            path,
            Delta {
                from,
                created: matches!(status, b'A' | b'T'),
                identical: old == new && *status != b'T',
                hunks: Vec::new(),
            },
        ));
    }
    if !records.is_empty() {
        if reader.fill_buf()?.first() != Some(&0) {
            return Err(Error::Invalid("missing raw/patch separator"));
        }
        reader.consume(1);
    }

    let mut sections = sections.into_iter();
    let mut current = None;
    let mut line = Vec::new();
    loop {
        match reader.fill_buf()?.first() {
            None => return Err(Error::Invalid("missing end of parent diff")),
            Some(b'E' | b'd' | b'@') => {
                line.clear();
                reader.read_until(b'\n', &mut line)?;
                if line == b"END\n" {
                    break;
                }
                if line.starts_with(b"diff --git ") {
                    current = Some(
                        sections
                            .next()
                            .ok_or(Error::Invalid("extra patch section"))?,
                    );
                } else if line.starts_with(b"@@ ") {
                    let record = current.ok_or(Error::Invalid("hunk without file"))?;
                    let delta = &mut records[record].1;
                    if !delta.created {
                        let hunk = read_hunk(&line).ok_or(Error::Invalid("hunk coordinates"))?;
                        delta.hunks.push(hunk);
                    }
                }
            }
            _ => {
                // In particular, skip the +/- source records without ever
                // allocating memory for a long generated or binary line.
                reader.skip_until(b'\n')?;
            }
        }
    }
    if sections.next().is_some() {
        return Err(Error::Invalid("missing patch section"));
    }
    Ok(records.into_iter().collect())
}

fn read_hunk(line: &[u8]) -> Option<Hunk> {
    let mut fields = line.strip_prefix(b"@@ ")?.split(|&b| b == b' ');
    let old = range(fields.next()?.strip_prefix(b"-")?)?;
    let new = range(fields.next()?.strip_prefix(b"+")?)?;
    fields
        .next()?
        .starts_with(b"@@")
        .then_some(Hunk { old, new })
}

/// For a zero-length side Git prints the preceding line's number.
/// Otherwise it prints the first line, counting from one.
fn range(field: &[u8]) -> Option<Range<usize>> {
    let field = std::str::from_utf8(field).ok()?;
    let (start, len) = field.split_once(',').unwrap_or((field, "1"));
    let start: usize = start.parse().ok()?;
    let len: usize = len.parse().ok()?;
    let start = start.checked_sub(usize::from(len > 0))?;
    Some(start..start.checked_add(len)?)
}
