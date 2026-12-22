//! Source-free outlines and local import edges for one Git tree.
//! File IDs match the immutable file listing that accompanies the map.
mod exercises;
mod parse;
pub use exercises::{
    Callable, Expectation, Link, Step, TestCase, blocks, callables, local_callers, test_cases,
};
mod resolve;

use std::io::{self, BufRead, BufReader, Read, Write};
use std::process::{Child, ChildStdin, ChildStdout, Stdio};

use serde::Serialize;

use crate::files::{FileEntry, Files};
use crate::git;
use crate::repo::{self, Repository};
use parse::{Grammar, Parsed};
use resolve::Resolver;

/// Bounds the syntax tree held in memory for one file.
const MAX_PARSE_BYTES: u64 = 1024 * 1024;

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "bundle-schema", derive(schemars::JsonSchema))]
pub struct Structure {
    pub head: String,
    pub files: Vec<FileStructure>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "bundle-schema", derive(schemars::JsonSchema))]
pub struct FileStructure {
    pub id: usize,
    pub symbols: Vec<Symbol>,
    pub imports: Vec<Import>,
    /// Syntax recovery was needed, the text was not UTF-8, or the size limit applied.
    pub partial: bool,
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "bundle-schema", derive(schemars::JsonSchema))]
pub struct Symbol {
    pub name: String,
    pub kind: &'static str,
    pub start: usize,
    pub end: usize,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "bundle-schema", derive(schemars::JsonSchema))]
pub struct Import {
    pub line: usize,
    /// Local candidates the resolver can identify. Empty for external or unresolved imports.
    pub targets: Vec<usize>,
}

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("could not read pinned structure input: {0}")]
    Io(#[from] io::Error),
    #[error("git returned an unexpected blob while reading structure")]
    Blob,
    #[error("tree-sitter grammar is incompatible with this build")]
    Grammar,
}

/// Indexes only the files in the pinned listing. A partial or unsupported file
/// cannot contribute invented nodes or edges.
pub fn index(repo: &Repository, files: &Files) -> Result<Structure, Error> {
    let mut reader = Blobs::open(repo)?;
    let mut parser = tree_sitter::Parser::new();
    let mut parsed: Vec<(usize, Grammar, Parsed)> = Vec::new();
    let mut resolver = Resolver::new(files);
    for (id, file) in files.entries.iter().enumerate() {
        if file.flags.bits() != 0 || file.raw_path.is_some() {
            continue;
        }
        let name = file.path.rsplit('/').next();
        if matches!(name, Some("go.mod" | "tsconfig.json")) && file.bytes <= MAX_PARSE_BYTES {
            let bytes = reader.read(repo, file)?;
            if let Ok(text) = std::str::from_utf8(&bytes) {
                if name == Some("go.mod") {
                    resolver.add_go_module(&file.path, text);
                } else {
                    resolver.add_ts_config(&file.path, text);
                }
            }
        }
        let Some(grammar) = Grammar::for_file(file) else {
            continue;
        };
        // Equal Git blobs have identical syntax under the same grammar. Many
        // fixture and generated trees repeat one small file. Reuse the last
        // parse without retaining source or building a second repository index.
        let result = if let Some((previous, old_grammar, facts)) = parsed.last()
            && old_grammar == &grammar
            && files.entries[*previous].blob_id == file.blob_id
        {
            facts.clone()
        } else if file.bytes <= MAX_PARSE_BYTES {
            let bytes = reader.read(repo, file)?;
            match std::str::from_utf8(&bytes) {
                Ok(text) => parse::parse(&mut parser, grammar, text)?,
                Err(_) => Parsed::default(),
            }
        } else {
            Parsed::default()
        };
        resolver.record(id, grammar, &result);
        parsed.push((id, grammar, result));
    }
    let mut indexed = Vec::with_capacity(parsed.len());
    for (id, grammar, parsed) in parsed {
        let path = &files.entries[id].path;
        let imports = parsed
            .imports
            .iter()
            .map(|request| {
                let mut targets = resolver.targets(path, grammar, request);
                targets.retain(|target| *target != id);
                targets.sort_unstable();
                targets.dedup();
                Import {
                    line: request.line,
                    targets,
                }
            })
            .collect();
        indexed.push(FileStructure {
            id,
            symbols: parsed.symbols,
            imports,
            partial: parsed.partial,
        });
    }
    Ok(Structure {
        head: repo.head.clone(),
        files: indexed,
    })
}

/// One git process serves all pinned input. Requests contain only object IDs,
/// so line breaks and other unusual characters in file names are harmless.
struct Blobs {
    child: Child,
    input: ChildStdin,
    output: BufReader<ChildStdout>,
}

impl Blobs {
    fn open(repo: &Repository) -> Result<Self, Error> {
        let mut child = git::command()
            .current_dir(&repo.root)
            .env("GIT_ALLOW_PROTOCOL", "")
            .args(["cat-file", "--batch"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()?;
        let input = child.stdin.take().expect("piped stdin");
        let output = BufReader::new(child.stdout.take().expect("piped stdout"));
        Ok(Self {
            child,
            input,
            output,
        })
    }

    fn read(&mut self, repo: &Repository, file: &FileEntry) -> Result<Vec<u8>, Error> {
        if !repo::is_object_id(file.blob_id.as_bytes(), repo.object_format)
            || file.bytes > MAX_PARSE_BYTES
        {
            return Err(Error::Blob);
        }
        writeln!(self.input, "{}", file.blob_id)?;
        let mut header = String::new();
        self.output.by_ref().take(100).read_line(&mut header)?;
        if header != format!("{} blob {}\n", file.blob_id, file.bytes) {
            return Err(Error::Blob);
        }
        let mut body = vec![0; file.bytes as usize];
        self.output.read_exact(&mut body)?;
        let mut newline = [0_u8];
        self.output.read_exact(&mut newline)?;
        if newline[0] != b'\n' {
            return Err(Error::Blob);
        }
        Ok(body)
    }
}

impl Drop for Blobs {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
