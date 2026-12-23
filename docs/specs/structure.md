# Map structure at a Git revision

The map uses tree-sitter to outline named declarations and find static import sites in TypeScript (including TSX), JavaScript (including JSX), Python, Go, Rust and Java. Each file is read by its pinned Git blob ID through one local `git cat-file --batch` process. Uncommitted edits, the current working directory and package registries play no part in resolution. The parsers execute no repository code.

The Rust runtime and official grammar crates are locked in Cargo.lock. These ship in the same binary as the scanner. The user needs neither a language server nor a working copy. A native C compiler is needed when building Kenmap. The release workflows install musl’s native compiler for their statically linked Linux binaries. [Tree-sitter Rust parser](https://docs.rs/tree-sitter/0.27.2/tree_sitter/struct.Parser.html)

## Map data

The optional `bundle/structure.json` sidecar has a `head` commit ID and a `files` array. Every entry has its index in `files.json`, a `symbols` list, an `imports` list and a `partial` flag. Scalars named `start`, `end` and `line` are one-based, inclusive line numbers in the pinned file.

- A symbol records an identifier, a declaration kind and its line range. The scope includes types, functions, methods, modules and named arrow functions.
- An import records the import line and a sorted list of local candidate file IDs. An empty list means the scanner found no local target. Multiple sites can name the same target. The viewer counts distinct importing files for centrality.
- Exports can include these facts without including source. Signatures, bodies, comments, literals, original import strings and commit identities are absent. Computed names containing code or strings are skipped.
- Binary, generated, vendored, symlink and unsupported-language entries have no outline. Paths requiring UTF-8 replacement are omitted. Supported text larger than 1 MiB, or with invalid UTF-8, gets an empty partial outline. A syntax recovery marks the file partial but allows intact declarations to appear.
- The file inventory marks a tracked `parser.c` as generated when the same directory contains a regular `tree_sitter/parser.h`. This detects the common tree-sitter output layout while retaining handwritten C parsers elsewhere. It also applies to single-file reports. A file whose [first lines say that a tool wrote it](phase-1.md#52-what-the-scan-computes) has the same label, so it has no outline and no import connections either.

## How imports resolve

| Grammar | Local candidates |
| --- | --- |
| JavaScript / TypeScript | Literal ES imports and re-exports, `require()`, `import()`, and TypeScript import-equals. Resolve relative paths and exact or single-wildcard `compilerOptions.paths` in the nearest plain-JSON `tsconfig.json`, including a local `baseUrl`. Try the exact file, source equivalents of emitted JS extensions, then conventional extensions and directory index files. Config inheritance, JSONC, and equally specific wildcard matches are outside this resolver. |
| Python | Plain and aliased imports, `from` lists, relative levels, `__init__.py`, and importable child modules. Absolute imports use the nearest `pyproject.toml` or `setup.py` directory (the repository root by default), its `src/`, and the parent of the enclosing regular package. A package initializer takes precedence over a same-named file at the same root. If roots disagree on a spelling, Kenmap omits that target. |
| Go | A literal package import is matched to the longest local `module` directive in a tracked `go.mod`. Package edges point to that directory’s non-test Go files. Conditional build tags can narrow the actual set. |
| Rust | `mod` declarations and static `use` paths, including brace lists, renamed items, globs, `crate`, `self`, `super` and inline module scopes. Match conventional `src/` file modules shared under a Cargo manifest. |
| Java | Match declared packages and top-level types, including a type declared in a differently named file. A static or nested import can resolve through its declaring type. A package wildcard returns package members. |

The lists describe possible dependencies visible in the tree. They do not execute dynamic import expressions, resolve package manager aliases, evaluate conditional compilation, inspect build-generated modules, or search the machine outside the scanned commit.

## Reproduce

`cargo test -p kenmap-core --test structure` checks names and ranges, local and external imports, a malformed file, an uncommitted edit, generated parser tables and a source-free serialized result. To inspect an entire pinned corpus checkout, run this from the workspace root.

```sh
KENMAP_STRUCTURE_REPO="$PWD/bench/repos/django" cargo test --release -p kenmap-core --test structure -- --ignored --nocapture
```

The command prints the revision, parsed file count, partial file count, symbol count, resolved and total import sites, generated parser table count and structure indexing time after the file listing.

The four-repository audit reports parser coverage across every supported language. Native tools check Python, Go and Java declaration ranges and local imports, JavaScript and TypeScript file destinations, and direct Rust file modules. [Results, scope and reproduction](../../bench/results/2026-12-02/fog-map/structure.md)

## Distribution notices

Linux, macOS and Windows binary archives and platform npm packages carry `PARSER-NOTICES.txt`. It preserves the parser, runtime, Unicode header and runtime dependency notices for the locked crates. The Java and TypeScript release crates omit their license file, so their notices come from the exact revisions in their crates’ `.cargo_vcs_info.json`. The runtime declares `serde_json/preserve_order` as a build dependency, which pulls in Zlib-licensed `foldhash`. The license exception is scoped to the locked `foldhash` release. [Java grammar notice](https://github.com/tree-sitter/tree-sitter-java/blob/94703d5a6bed02b98e438d7cad1136c01a60ba2c/LICENSE) · [TypeScript grammar notice](https://github.com/tree-sitter/tree-sitter-typescript/blob/f975a621f4e7f532fe322e13c4f79495e0a7b2e7/LICENSE)
