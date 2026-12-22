//! The same API supplies the live loopback endpoint and the static export.
#![allow(clippy::unwrap_used)]
use std::collections::BTreeSet;
use std::path::Path;

use fogline_core::classify::Flags;
use fogline_core::{files, repo, structure};
use fogline_testkit::{Identity, RepoBuilder};

const WHO: Identity = Identity {
    name: "Fixture",
    email: "fixture@example.test",
};

#[test]
fn pinned_symbols_and_local_imports_across_grammars() {
    let mut builder = RepoBuilder::new().unwrap();
    for (path, source) in [
        (
            "app/start.tsx",
            "import { Router } from './router.js';\nexport const Start = () => <Router />;\n",
        ),
        (
            "app/router.ts",
            "import * as ext from 'external';\ninterface Route { open(): void }\nexport class Router implements Route { open() {} }\n",
        ),
        (
            "app/main.jsx",
            "export { start } from './legacy.cjs';\nconst View = (x) => <b>{x}</b>;\nconst hidden = require('./router');\n",
        ),
        ("app/legacy.cjs", "exports.start = () => 1;\n"),
        (
            "app/tsconfig.json",
            r#"{"compilerOptions":{"paths":{"~/*":["./absent/*","./*"],"~/api/*":["./legacy.cjs"],"~/route":["./router.ts"],"unsafe":["../../outside.ts"]}}}"#,
        ),
        (
            "app/alias.ts",
            "import '~/route';\nimport '~/router';\nimport '~/api/entry';\nimport 'unsafe';\n",
        ),
        (
            "app/nested/tsconfig.json",
            r#"{"extends":"../tsconfig.json"}"#,
        ),
        ("app/nested/separate.ts", "import '~/route';\n"),
        ("pkg/__init__.py", ""),
        (
            "pkg/core.py",
            "import os\nfrom . import helpers\nclass Ready:\n    def start(self):\n        return 'DO_NOT_EXPORT_BODY'\n        # trailing comment\nfrom .. import escape\n",
        ),
        ("pkg/helpers.py", "def onboard():\n    pass\n"),
        ("escape.py", ""),
        ("services/api/pyproject.toml", ""),
        ("services/api/src/core/__init__.py", ""),
        ("services/api/src/core.py", ""),
        ("services/api/core.py", ""),
        ("services/api/src/storage.py", ""),
        ("services/api/src/storage/unused.py", ""),
        ("services/api/src/wire.py", ""),
        ("services/api/src/wire/__init__.py", ""),
        (
            "services/api/tests/unit.py",
            "import storage\nimport core\nimport storage.unused\nimport wire\n",
        ),
        ("go.mod", "module example.test/local\n"),
        (
            "cmd/main.go",
            "package main\nimport (\n \"fmt\"\n util \"example.test/local/logic\"\n)\nfunc main() {}\n",
        ),
        (
            "logic/ops.go",
            "package logic\ntype Engine struct {}\nfunc (e Engine) Run() {}\n",
        ),
        ("logic/ops_test.go", "package logic_test\n"),
        ("Cargo.toml", "[package]\nname='test'\n"),
        (
            "src/lib.rs",
            "mod send;\nmod inner { pub use crate::send::{Packet, transmit as tx}; }\n",
        ),
        ("src/send.rs", "pub struct Packet;\npub fn transmit() {}\n"),
        (
            "server/src/main/java/Entry.java",
            "package internal;\nimport static other.Model.open;\npublic class Entry { void start(){} }\n",
        ),
        (
            "server/manual/Models.java",
            "package other;\nclass Model { static void open(){} }\n",
        ),
        ("ffi/raw.txt", "this is only prose"),
        ("vendor/drop.py", "def hidden(): pass"),
        ("assets/app.min.js", "function minified() {}"),
        ("app/broken.py", "class Valid: pass\n:~~"),
        (
            "server/EntryTypes.java",
            "record Point(int x) { Point { } }\n@interface Label { String value(); }\n",
        ),
        ("codegen/src/parser.c", "int table[] = {1,2,3};"),
        ("codegen/src/tree_sitter/parser.h", "/* grammar header */"),
        ("handwritten/parser.c", "int parse(void) {return 1;}"),
    ] {
        builder.write(path, source).unwrap();
    }
    builder.symlink("link.py", "pkg/core.py").unwrap();
    builder
        .write_bytes("pkg/latin.py", b"# latin\xe9\ndef opaque(): pass")
        .unwrap();
    builder.commit(WHO, 1_700_000_000, "seed files").unwrap();
    let fixture = builder.finish().unwrap();
    let repository = repo::discover(&fixture.path()).unwrap();
    // The visible checkout is allowed to change while a map remains open.
    std::fs::write(fixture.path().join("pkg/core.py"), "def dirty_only(): pass").unwrap();
    let before = fixture.snapshot().unwrap();
    let listing = files::list(&repository).unwrap();
    let indexed = structure::index(&repository, &listing).unwrap();
    assert_eq!(indexed.head, repository.head);
    let paths: Vec<_> = listing
        .entries
        .iter()
        .map(|entry| entry.path.as_str())
        .collect();
    let file = |path: &str| {
        indexed
            .files
            .iter()
            .find(|entry| paths[entry.id] == path)
            .unwrap()
    };
    let names = |path: &str| {
        file(path)
            .symbols
            .iter()
            .map(|symbol| symbol.name.as_str())
            .collect::<Vec<_>>()
    };
    assert_eq!(names("app/start.tsx"), ["Start"]);
    assert_eq!(names("app/router.ts"), ["Route", "open", "Router", "open"]);
    assert_eq!(names("app/main.jsx"), ["View"]);
    assert_eq!(names("pkg/core.py"), ["Ready", "start"]);
    assert_eq!(
        (
            file("pkg/core.py").symbols[0].start,
            file("pkg/core.py").symbols[0].end
        ),
        (3, 5)
    );
    assert_eq!(names("logic/ops.go"), ["Engine", "Run"]);
    assert_eq!(file("pkg/core.py").symbols[1].end, 5);
    assert_eq!(names("src/send.rs"), ["Packet", "transmit"]);
    assert_eq!(names("server/src/main/java/Entry.java"), ["Entry", "start"]);
    assert_eq!(
        names("server/EntryTypes.java"),
        ["Point", "Point", "Label", "value"]
    );
    let edges = |path: &str| {
        file(path)
            .imports
            .iter()
            .map(|import| {
                (
                    import.line,
                    import
                        .targets
                        .iter()
                        .map(|id| paths[*id])
                        .collect::<Vec<_>>(),
                )
            })
            .collect::<Vec<_>>()
    };
    assert_eq!(edges("app/start.tsx"), [(1, vec!["app/router.ts"])]);
    assert_eq!(
        edges("app/main.jsx"),
        [(1, vec!["app/legacy.cjs"]), (3, vec!["app/router.ts"])]
    );
    assert_eq!(edges("app/router.ts"), [(1, vec![])]);
    assert_eq!(
        edges("app/alias.ts"),
        [
            (1, vec!["app/router.ts"]),
            (2, vec!["app/router.ts"]),
            (3, vec!["app/legacy.cjs"]),
            (4, vec![])
        ]
    );
    assert_eq!(edges("app/nested/separate.ts"), [(1, vec![])]);
    assert_eq!(
        edges("services/api/tests/unit.py"),
        [
            (1, vec!["services/api/src/storage.py"]),
            (2, vec![]),
            (3, vec![]),
            (4, vec!["services/api/src/wire/__init__.py"])
        ]
    );
    assert_eq!(
        edges("pkg/core.py"),
        [
            (1, vec![]),
            (2, vec!["pkg/__init__.py", "pkg/helpers.py"]),
            (7, vec![])
        ]
    );
    assert_eq!(
        edges("cmd/main.go"),
        [(3, vec![]), (4, vec!["logic/ops.go"])]
    );
    assert_eq!(
        edges("src/lib.rs"),
        [
            (1, vec!["src/send.rs"]),
            (2, vec!["src/send.rs"]),
            (2, vec!["src/send.rs"])
        ]
    );
    assert_eq!(
        edges("server/src/main/java/Entry.java"),
        [(2, vec!["server/manual/Models.java"])]
    );
    assert!(file("pkg/latin.py").partial && file("app/broken.py").partial);
    assert!(!file("src/send.rs").partial);
    for omitted in [
        "link.py",
        "vendor/drop.py",
        "assets/app.min.js",
        "ffi/raw.txt",
    ] {
        assert!(indexed.files.iter().all(|file| paths[file.id] != omitted));
    }
    let serialized = serde_json::to_string(&indexed).unwrap();
    for hidden in [
        "DO_NOT_EXPORT_BODY",
        "external",
        "example.test",
        "import ",
        "exports.start",
        "dirty_only",
    ] {
        assert!(!serialized.contains(hidden));
    }
    let projection = files::list_paths(
        &repository,
        &BTreeSet::from([b"codegen/src/parser.c".as_slice(), b"handwritten/parser.c"]),
    )
    .unwrap();
    assert!(projection.entries[0].flags.contains(Flags::GENERATED));
    assert!(!projection.entries[1].flags.contains(Flags::GENERATED));
    for entry in projection.entries {
        assert_eq!(
            listing.entries.iter().find(|e| e.path == entry.path),
            Some(&entry)
        );
    }
    assert_eq!(fixture.snapshot().unwrap(), before);
}

#[test]
#[ignore = "read-only check of a real repository"]
fn repository_structure() {
    let path = std::env::var("FOGLINE_STRUCTURE_REPO").expect("set FOGLINE_STRUCTURE_REPO");
    let repository = repo::discover(Path::new(&path)).unwrap();
    let listing = files::list(&repository).unwrap();
    let start = std::time::Instant::now();
    let structure = structure::index(&repository, &listing).unwrap();
    let elapsed = start.elapsed();
    let symbols: usize = structure.files.iter().map(|f| f.symbols.len()).sum();
    let imports: usize = structure.files.iter().map(|f| f.imports.len()).sum();
    let local: usize = structure
        .files
        .iter()
        .flat_map(|f| &f.imports)
        .filter(|i| !i.targets.is_empty())
        .count();
    let partial = structure.files.iter().filter(|f| f.partial).count();
    let generated_tables = listing
        .entries
        .iter()
        .filter(|f| f.path.ends_with("/parser.c") && f.flags.contains(Flags::GENERATED))
        .count();
    eprintln!(
        "{} {}: {} parsed entries, {partial} partial, {symbols} symbols, {local}/{imports} imports with local targets, {generated_tables} generated parser tables, {} ms",
        repository.name,
        repository.head,
        structure.files.len(),
        elapsed.as_millis()
    );
    assert!(symbols > 0 && local > 0);
}

#[test]
fn identical_blobs_reuse_syntax_but_resolve_imports_from_each_directory() {
    let builder = RepoBuilder::new().unwrap();
    let same = "import './reference.js';\nexport function read() {}\n";
    for (path, text) in [
        ("a/reference.js", "export const example = 1;\n"),
        ("a/z.js", same),
        ("b/a.js", same),
        ("b/a.py", same),
        ("b/reference.js", "export const example = 2;\n"),
    ] {
        builder.write(path, text).unwrap();
    }
    builder.commit(WHO, 1_700_000_000, "Initial").unwrap();
    let fixture = builder.finish().unwrap();
    let repo = repo::discover(&fixture.path()).unwrap();
    let files = files::list(&repo).unwrap();
    let index = structure::index(&repo, &files).unwrap();
    assert_eq!(files.entries[1].blob_id, files.entries[2].blob_id);
    assert_eq!(files.entries[2].blob_id, files.entries[3].blob_id);
    assert_eq!(index.files[1].symbols[0].name, "read");
    assert_eq!(index.files[2].symbols[0].name, "read");
    assert_eq!(index.files[1].imports[0].targets, [0]);
    assert_eq!(index.files[2].imports[0].targets, [4]);
    assert!(index.files[3].partial, "Python needs its own grammar");
}
