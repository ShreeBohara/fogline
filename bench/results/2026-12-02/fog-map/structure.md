# Structure in the four pinned repositories

The map indexed 5,406 of 10,560 tracked entries and found 74,983 named declarations. The four inventories contain 5,088 entries outside the supported languages and 66 flagged JavaScript entries excluded from parsing. Of the indexed files, 32 have a partial outline. The checked-in result breaks every count down by repository, language and pinned commit. [Raw counts](structure.json) · [Index contract](../../../../docs/specs/structure.md)

| Repository | Tracked entries | Python | TypeScript | JavaScript | Go | Rust | Java |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| CodebaseQA | 244 | 92 | 44 | 4 | 7 | 0 | 0 |
| codegraph | 1,942 | 4 | 1,421 | 51 | 20 | 29 | 2 |
| Django | 7,102 | 2,943 | 0 | 45 | 0 | 0 | 0 |
| Graphify | 1,272 | 728 | 10 | 1 | 1 | 3 | 1 |

Each language column counts indexed files. TypeScript includes TSX and JavaScript includes JSX.

| Language | Indexed / language inventory | Partial | Symbols | Import sites | No target | One target | Multiple targets |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Python | 3,767 / 3,767 | 1 | 58,856 | 18,269 | 6,325 | 10,509 | 1,435 |
| TypeScript | 1,475 / 1,475 | 29 | 13,923 | 8,413 | 4,389 | 4,024 | 0 |
| JavaScript | 101 / 167 | 2 | 412 | 172 | 146 | 26 | 0 |
| Go | 28 / 28 | 0 | 386 | 103 | 89 | 10 | 4 |
| Rust | 32 / 32 | 0 | 1,346 | 456 | 128 | 328 | 0 |
| Java | 3 / 3 | 0 | 60 | 9 | 9 | 0 | 0 |

A site can have no local target because its dependency is external, unavailable or unsupported. A Go package can contain several files. Python can import both a package and its child modules at one site. Thus the count of multi-target sites includes valid dependencies. A target always names a different tracked file.

## Independent checks

The sample takes up to 128 unflagged files of at most 1 MiB per repository and language, ordered by SHA-256 of the pin, a colon and the path. Files enter the sample before the harness inspects their imports. The Rust check uses the conventional module roots described below. All code comes from Git blob IDs. Native tools operate on a temporary tree and their diagnostics stay out of the report.

| Native check | Sampled files | Unscored files | Native local destinations | Matched | Extra source destinations | Missed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| CPython, import line and target file | 352 | 0 | 1,123 | 1,123 | 0 | 0 |
| TypeScript compiler, TypeScript source/target pairs | 182 | 0 | 467 | 467 | 0 | 0 |
| TypeScript compiler, JavaScript source/target pairs | 101 | 2 | 10 | 10 | 0 | 0 |
| Go, import line and active package file | 28 | 0 | 20 | 20 | 0 | 0 |
| rustfmt, root/direct file-module pairs | 5 | 0 | 26 | 26 | 0 | 0 |
| JDK, import line and declaring file | 3 | 0 | 0 | 0 | 0 | 0 |

- CPython 3.12.8 supplied the AST, relative-name resolver and `FileFinder`. The harness presented pinned filenames as inert modules and tested the nearest project, its `src/` and the enclosing regular package root. Of 2,127 scored import spellings, 1,114 found no local module. Two additional relative imports lacked a conventional package anchor and were excluded. One exceeded the package depth and had no valid destination. Zero scored lines had distinct declarations of the same module spelling under competing roots. All 5,045 sampled class and function names and inclusive line ranges agreed with the AST. [Python module lookup](https://docs.python.org/3/library/importlib.html#importlib.machinery.FileFinder)
- TypeScript 7.0.2 traced bundler resolution with JavaScript enabled. The harness supplies only strict JSON `paths` from the nearest tracked config. The compiler sees sampled Git blobs and inert tracked source and JSON filenames. The harness leaves out repository package metadata, installed packages, project plugins and inherited configs. The compiler left 480 of 947 TypeScript probes and 145 of 155 JavaScript probes unresolved. Two JavaScript files had syntax diagnostics and contributed no comparisons. Fogline also followed one literal CSS import to its tracked stylesheet. The compiler supplied no source-module target for that asset. [Compiler resolution tracing](https://www.typescriptlang.org/tsconfig/traceResolution.html)
- Go 1.27.4 parsed all 28 Go files, including two test files. Its AST matched all 386 function, method and type names and line ranges. The harness read the two pinned module declarations with `go mod edit -json`, placed their source files under those import paths in a temporary GOPATH, and asked `go/build` to resolve every import. Of 103 sites, 70 resolved to the standard library, 19 had no available package, and 14 resolved to tracked packages. Those 14 sites named 20 file destinations, four in CodebaseQA and 16 in codegraph. **Go local-file precision was 20/20 and recall was 20/20** for Linux/amd64 v1, cgo disabled and no custom build tags. All 28 source files were active in this configuration. Test-only files cannot be package targets. The comparison excludes Go workspace replacements, vendored dependencies and downloaded modules. [Go parser](https://pkg.go.dev/go/parser#ParseFile) · [Go package resolution](https://pkg.go.dev/go/build#Context.Import)
- rustfmt 1.11.0 read one pinned `lib.rs`, `main.rs` or `mod.rs` at a time. All other source paths were empty files, so the parser could discover only direct file modules of the input. The comparison covers 26 single-line `mod` declarations. Rust item imports, conditional compilation and macro expansions remain outside this check.
- OpenJDK 19.0.2 parsed all three Java files, with annotation processors disabled and an empty classpath and source path. Its syntax tree confirmed all 60 declaration names and line ranges. All nine imports lacked a corpus-local declaring file, so the corpus supplies no positive Java import sample. The integration fixture exercises a local static Java import.

These checks measure file destinations and selected declaration ranges. They do not measure symbol references across a workspace, production build configurations or the Phase 2 SCIP target.

## Changes from the first pass

The Python audit found 71 missing sampled line/destination pairs in CodebaseQA's nested project and three declarations ending on trailing comments. The TypeScript compiler found 54 missing sampled source-file pairs involving local path aliases. The JDK found a compact record constructor and an annotation method missing from the outline. The fixes added 67 Python and 87 JavaScript/TypeScript sites with a local target across the complete inventories. The index records both Java declarations and ends all three Python ranges on their last syntax token. [Regression fixture](../../../../crates/fogline-core/tests/structure.rs)

## Reproduce

Use the corpus pins, workspace viewer dependencies, the pinned Rust toolchain, Python 3.11+, a JDK 17+ and Go 1.27.4. The recorded run used the official Darwin/arm64 SDK in a temporary directory after checking archive SHA-256 `91a44a2b8a716600ad94a4f143e156116620db8828086a6e3602291be9bd0bb4`. Supply the extracted `bin/go` to `--go`, or use the command below with Go on `PATH`. Without a Go SDK, omit `--go` to run the other checks. The JSON records that Go was skipped. [Official SDK downloads and checksums](https://go.dev/dl/)

The audit prints only aggregate counts and tool versions. Two consecutive runs on the recorded tool versions must produce identical JSON.

```sh
cargo build --locked --release -p fogline
python3 bench/structure-audit.py --rustfmt "$(rustup which rustfmt)" --go "$(command -v go)" > /tmp/fogline-structure.json
diff -u bench/results/2026-12-02/fog-map/structure.json /tmp/fogline-structure.json
cargo test --locked -p fogline-core --test structure
```
