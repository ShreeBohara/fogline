//! Exact-revision test reachability. These records contain no learner outcome.
use super::{
    mission::{self, Mission, Runner, Starter},
    state::{self, Folder},
};
use fogline_core::{
    files::{self, Files},
    repo::{self, Repository},
    structure,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeSet,
    fs,
    io::{self, Read},
    path::Path,
};

const LIMIT: u64 = 65536;

#[derive(Serialize, Deserialize, PartialEq)]
struct Edge {
    head: String,
    test: String,
    test_blob: String,
    selector: String,
    runner: Runner,
    case: String,
    path: String,
    blob: String,
    symbol: String,
    first: usize,
    last: usize,
    image: String,
    guide_selectable: bool,
}

fn index(files: &Files, path: &str) -> Option<usize> {
    files
        .entries
        .binary_search_by(|e| e.git_path().cmp(path.as_bytes()))
        .ok()
}

impl Edge {
    fn valid_at(&self, head: &str) -> bool {
        let digest = |s: &str| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit());
        self.head == head
            && digest(&self.case)
            && self.image.strip_prefix("sha256:").is_some_and(digest)
            && !self.selector.is_empty()
            && !self.symbol.is_empty()
            && super::snapshot::safe_path(&self.path)
            && super::snapshot::safe_path(&self.test)
    }

    fn function(&self, files: &Files) -> Option<usize> {
        let id = index(files, &self.path)?;
        let entry = &files.entries[id];
        let test = &files.entries[index(files, &self.test)?];
        (entry.blob_id == self.blob
            && self.test_blob == test.blob_id
            && self.first > 0
            && self.first <= self.last
            && self.last <= usize::try_from(entry.lines).ok()?)
        .then_some(id)
    }
}

pub(super) fn observe(
    repo: &Repository,
    files: &Files,
    file: usize,
    m: &Mission,
    case: &str,
    image: &str,
) -> Result<(), String> {
    let entry = &files.entries[file];
    let test = m.test.pinned_test(files)?;
    // The guide resolves the first declaration of a name in a file. An edge
    // to a later overload/method remains available at its exact range via CLI.
    let subset = Files {
        entries: vec![entry.clone()],
        submodules_skipped: 0,
        lossy_paths: false,
        attributes_from_commit: files.attributes_from_commit,
    };
    let guide_selectable = structure::index(repo, &subset)
        .ok()
        .and_then(|s| {
            s.files
                .into_iter()
                .next()?
                .symbols
                .into_iter()
                .find(|s| s.name == m.prompt.symbol)
        })
        .is_some_and(|s| s.start == m.prompt.start && s.end == m.prompt.end);
    let edge = Edge {
        head: repo.head.clone(),
        test: test.path.clone(),
        test_blob: test.blob_id.clone(),
        selector: m
            .test
            .selector
            .clone()
            .ok_or("Missing confirmed test selector.")?,
        runner: m.test.runner,
        case: case.into(),
        path: entry.path.clone(),
        blob: entry.blob_id.clone(),
        symbol: m.prompt.symbol.clone(),
        first: m.prompt.start,
        last: m.prompt.end,
        image: image.into(),
        guide_selectable,
    };
    let bytes = serde_json::to_vec(&edge).map_err(|e| e.to_string())?;
    if bytes.len() as u64 > LIMIT {
        return Err("Coverage observation exceeds the metadata limit.".into());
    }
    let path = state::directory(repo, "coverage")?.join(format!("{}.json", state::digest(&bytes)));
    if !state::publish(&path, &bytes)? {
        if !fs::symlink_metadata(&path)
            .map_err(|e| e.to_string())?
            .is_file()
        {
            return Err("The existing coverage observation is not a regular file.".into());
        }
        let mut previous = Vec::new();
        fs::File::open(&path)
            .and_then(|f| f.take(LIMIT + 1).read_to_end(&mut previous))
            .map_err(|e| e.to_string())?;
        if previous != bytes {
            return Err("The existing coverage observation is damaged.".into());
        }
    }
    Ok(())
}

fn read(repo: &Repository) -> Result<Vec<Edge>, String> {
    // The same commit is the same repository, so an observation at this
    // revision holds whichever checkout wrote it.
    let mut edges = Vec::new();
    for folder in state::folders(repo, "coverage")? {
        edges.append(&mut folder.or_skip(read_folder(&folder, repo))?);
    }
    edges.sort_by(|a, b| {
        (
            &a.test,
            &a.selector,
            &a.path,
            a.first,
            a.last,
            &a.case,
            &a.image,
        )
            .cmp(&(
                &b.test,
                &b.selector,
                &b.path,
                b.first,
                b.last,
                &b.case,
                &b.image,
            ))
    });
    edges.dedup();
    Ok(edges)
}

/// The observations of this revision in one folder.
fn read_folder(folder: &Folder, repo: &Repository) -> Result<Vec<Edge>, String> {
    let mut edges = Vec::new();
    let entries = match fs::read_dir(folder.path.join(&repo.head)) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(edges),
        Err(e) => return Err(e.to_string()),
    };
    for entry in entries {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        if path.extension().and_then(|s| s.to_str()) != Some("json")
            || !entry.file_type().map_err(|e| e.to_string())?.is_file()
        {
            continue;
        }
        let bytes = folder.or_skip(contents(&path))?;
        if bytes.len() as u64 > LIMIT
            || path.file_stem().and_then(|s| s.to_str()) != Some(state::digest(&bytes).as_str())
        {
            continue;
        }
        if let Ok(edge) = serde_json::from_slice::<Edge>(&bytes)
            && edge.valid_at(&repo.head)
        {
            edges.push(edge);
        }
    }
    Ok(edges)
}

/// The start of a file, one byte past the limit so that a longer one shows.
fn contents(path: &Path) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    fs::File::open(path)
        .and_then(|f| f.take(LIMIT + 1).read_to_end(&mut bytes))
        .map_err(|e| e.to_string())?;
    Ok(bytes)
}

pub(super) fn starters(repo: &Repository, files: &Files) -> Result<Vec<Starter>, String> {
    Ok(guide_items(read(repo)?, files))
}

fn guide_items(observed: Vec<Edge>, files: &Files) -> Vec<Starter> {
    let mut seen = BTreeSet::new();
    let found = observed.into_iter().filter_map(|e| {
        if !e.guide_selectable {
            return None;
        }
        Some(Starter {
            file: e.function(files)?,
            symbol: e.symbol,
        })
    });
    found
        .chain(mission::starters(files))
        .filter(|s| seen.insert((s.file, s.symbol.clone())))
        .collect()
}

pub(crate) fn run(path: &Path, json: bool) -> Result<(), String> {
    let repo = repo::discover(path).map_err(|e| e.to_string())?;
    let mut edges = read(&repo)?;
    if !edges.is_empty() {
        let paths = edges
            .iter()
            .flat_map(|e| [e.path.as_bytes(), e.test.as_bytes()])
            .collect();
        let files = files::list_paths(&repo, &paths).map_err(|e| e.to_string())?;
        edges.retain(|e| e.function(&files).is_some());
    }
    // Paths, test names and selectors are repository text.
    use super::terminal::{inert_json, terminal_text};
    if json {
        println!(
            "{}",
            inert_json(&serde_json::json!({"head":repo.head,"edges":edges}))?
        );
    } else if edges.is_empty() {
        println!("No confirmed project tests at {}.", repo.head);
    } else {
        println!("Confirmed project tests at {}", repo.head);
        for e in edges {
            let line = format!(
                "{} [{}] → {}:{}–{} ({})",
                e.test.escape_debug(),
                e.selector.escape_debug(),
                e.path.escape_debug(),
                e.first,
                e.last,
                e.symbol.escape_debug()
            );
            println!("{}", terminal_text(&line));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use fogline_testkit::{Identity, RepoBuilder};

    #[test]
    fn observed_guide_entries_are_verified_deduplicated_and_precede_catalog_examples() {
        let b = RepoBuilder::new().unwrap();
        for (name, text) in [
            ("calc.py", "def total():\n    return 1\n"),
            ("test_calc.py", "def test_total():\n    pass\n"),
            (
                "packages/viewer/src/source.ts",
                "export function readSource() {}\n",
            ),
            (
                "packages/viewer/src/source.test.ts",
                "test('reads', () => {});\n",
            ),
        ] {
            b.write(name, text).unwrap();
        }
        b.commit(
            Identity {
                name: "Fixture",
                email: "fixture@example.invalid",
            },
            1700000000,
            "Add functions",
        )
        .unwrap();
        let fixture = b.finish().unwrap();
        let repo = repo::discover(&fixture.path()).unwrap();
        let files = files::list(&repo).unwrap();
        let file = index(&files, "calc.py").unwrap();
        let test = index(&files, "test_calc.py").unwrap();
        let edge = |symbol: &str, include: bool| Edge {
            head: repo.head.clone(),
            test: "test_calc.py".into(),
            test_blob: files.entries[test].blob_id.clone(),
            selector: "test_total".into(),
            runner: Runner::Pytest,
            case: "a".repeat(64),
            path: "calc.py".into(),
            blob: files.entries[file].blob_id.clone(),
            symbol: symbol.into(),
            first: 1,
            last: 2,
            image: "sha256:fixture".into(),
            guide_selectable: include,
        };
        let starters = guide_items(
            vec![
                edge("total", true),
                edge("total", true),
                edge("ambiguous", false),
            ],
            &files,
        );
        let items = serde_json::to_value(&starters).unwrap();
        assert_eq!(items.as_array().unwrap().len(), 2);
        assert_eq!(items[0], serde_json::json!({"file":file,"symbol":"total"}));
        assert_eq!(items[1]["symbol"], "readSource");
    }
}
