# Reopening a repository and loading 100,000 files

## Repeated opens

Each sample started a fresh release process on macOS arm64 with Git 2.52. The first process used a new, empty cache directory. All three opens of each repository returned the same SHA-256 for the surviving-line response. Timings include other concurrent development work on this machine. Server startup and the subsequent local HTTP request are timed separately.

| Repository | Open | Time until listening | Fetch surviving counts | Cache on disk |
|---|---|---:|---:|---:|
| codegraph | First | 23.638 s | 11.722 s | 10,832 bytes |
| codegraph | Second | 4.327 s | 34 ms | 10,832 bytes |
| codegraph | Third | 4.435 s | 35 ms | 10,832 bytes |
| Django | First | 6.582 s | 23 ms | 0 bytes |
| Django | Second | 5.671 s | 2 ms | 0 bytes |
| Django | Third | 8.544 s | 5 ms | 0 bytes |

Codegraph has mixed agent-attributed and unsigned commits. The first request traced the surviving lines. Later requests validated a checksum and read the two count columns. Django at its pinned revision has a single commit class, so the line counts follow directly from the inventory. The engine skipped both replay and cache. All six processes read the current history, notes, and file inventory before listening. [Codegraph samples](codegraph.json) · [Django samples](django.json)

Fogline stores at most one count snapshot per checkout, under a digest of its physical path. Its contents are a 32-byte input fingerprint, a 32-byte checksum and JSON containing two arrays of nonnegative counts. Names of people, addresses, source, paths, commit messages, note bodies and exercise results stay out of this cache. The reuse location defaults to the user cache directory. Set `FOGLINE_CACHE_DIR` to an absolute directory to move it or an empty value to disable it. The same physical containment check used for exports protects the checkout and its Git directories. A failed read or write falls back to computing the requested result.

The fingerprint includes HEAD, file order, raw path, blob, line count, current classification of every reachable commit, Git version, replay format and relevant effective Git configuration. Release builds also include the build commit. Reuse requires a complete repository and commit-pinned attributes (Git 2.41 or newer). Old Git, partial or shallow history, local attributes, grafts, an external diff order file, and overridden shallow/graft files bypass this cache. Changing a Git AI note or supplied Agent Trace changes the fresh evidence projection independently of the cached origin classes. The cache writer rechecks its inputs and publishes with an atomic rename. Readers verify the checksum, both column lengths, and each file’s upper bound. [Cache code and regression](../../../../crates/fogline/src/scan/line_cache.rs)

The remaining startup cost includes listing files, reading commit metadata and rebuilding current evidence. A full history cache would retain commit messages and contributor identities. A portable map cache would also need a fresh binding for current branch metadata, local records, optional trace input and practice state. The measured implementation reuses the expensive lineage calculation and keeps these other inputs live. Incremental replay across changed revisions remains open.

## 100,000 three-line files

A temporary bare repository contains 100,000 Python files in 1,000 directories. Each file has the same three-line function. This tests per-file metadata costs and duplicate content. It is a synthetic case with entirely compressible source and history. The script removes the fixture and state on exit.

| Live JSON | Decoded bytes | Bytes transferred with gzip available | Requested when |
|---|---:|---:|---|
| Manifest | 964 | 964 | Opening the map |
| Files | 7,200,206 | 294,357 | Opening the map |
| Timeline | 9,500,154 | 81,946 | Opening the map |
| Structure | 10,688,951 | 323,070 | Guide, search, file reader, Files table or risk layer |
| Surviving counts | 400,046 | 1,936 | After core map load |

The initial live map transfers **377,267 bytes** of metadata and decodes **16,701,324 bytes**. With the guide visible, all five responses total 702,273 bytes on the wire. A 390 × 844 phone overview requested neither structure nor source in Chromium, Firefox or WebKit. Entering Files in each engine produced one successful structure request. File text is still loaded one selected file at a time. Playback now allocates per-file cumulative history only when a month is selected. [Live requests](100k-live.json) · [Browser regression](../../../../packages/viewer/test/browser.mjs)

Structure initially took 54.912 s on this fixture. Consecutive identical Git blobs under one grammar now share parsed syntax while relative imports still resolve separately for each file. The same 10,688,951-byte structure JSON then took 32 ms and matched the previous SHA-256. Distinct source blobs still need parsing. Concurrent work and disk pressure differed between the two samples. The server itself took 10.874 s to start in the later sample. [Before parse reuse](100k-live-before-parse-reuse.json) · [After parse reuse](100k-live.json) · [Import resolution regression](../../../../crates/fogline-core/tests/structure.rs)

Exports include completed origin counts inside their file columns. This fixture’s plain export contains 17,101,335 bytes in the manifest, files and timeline and another 10,688,951 bytes in structure. Static hosting controls HTTP compression for those files. The live server negotiates gzip for immutable metadata of at least 32 KiB, emits the selected representation’s length for GET and HEAD, varies on Accept-Encoding and preserves no-store. Its raw fallback and the decoded gzip response are byte-identical. Each compressed representation is created on demand once in memory. Published manifest checksums still cover the original JSON. Browser parsing and decoded memory remain proportional to file count. [Export measurements](100k-export.json) · [HTTP encoder](../../../../crates/fogline/src/viewer/encoding.rs) · [flate2](https://docs.rs/flate2/latest/flate2/)

## Reproduce

Run from the checkout root. Replace CORPUS with the directory containing the pinned repositories.

```sh
pnpm --filter @fogline/viewer build
cargo build --release --locked -p fogline
python3 bench/scale-open.py --repo CORPUS/codegraph --runs 3
python3 bench/scale-open.py --repo CORPUS/django --runs 3
python3 bench/scale-payload.py
python3 bench/scale-open.py --synthetic-files 100000 --runs 1
cargo test --locked -p fogline --bin fogline reuse_uses_pinned_classes
cargo test --locked -p fogline --bin fogline coding_priorities
cargo test --locked -p fogline-core --test structure identical_blobs_reuse_syntax
node packages/viewer/test/browser.mjs tests/contract/f2
```
