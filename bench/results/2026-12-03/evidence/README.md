# Fogline evidence checks, December 3

The maintainer confirmed that zero recorded evidence before a drill matches their firsthand knowledge of Fogline’s `packages/viewer/src/App.tsx`. At the tested revision, 749 of the file’s 765 line origins were unsigned. The code reader showed those origins as unsigned. The earlier rule had given recent unsigned replacements positive engagement credit. When asked about the codegraph and Django examples, the maintainer said they could vouch only for Fogline. Their confirmation applies to this file and baseline.

## Repository results

Each row counts all text files for which the scanner could compute an engagement score. None of the five checkouts supplied a human range at HEAD or a qualifying review trailer, so every recorded baseline was zero. The score says what the scanner could establish. The codegraph and Django maintainers did not supply individual judgments for this check.

| Repository | Files with scores | Agent-attributed commits | Current lines with agent-attributed origins |
|---|---:|---:|---:|
| Fogline | 262 | 20 | 18,211 |
| codegraph | 1,903 | 1,517 | 3,264,093 |
| Django | 5,086 | 0 | 0 |
| graphify | 1,263 | 1,529 | 176,747 |
| codebaseqa | 229 | 17 | 8,426 |

Codegraph’s query parser had 184 agent-attributed line origins. Django’s queryset module had 3,143 unsigned origins. Both scored zero. On Django, a zero conveys the absence of the model’s evidence in the checkout. Historical authors, their edit counts and project age cannot establish who understands that module today.

For all scored files the viewer applied the v2 formula to a copy of the bundle with its model ID and Rust score removed. Its result matched the score emitted by Rust. The four benchmark repositories previously had 5,102 files with positive scores solely from unsigned replacements. Adjusting the weights produced no ranking changes in the December 3 corpus run because it contains no positively weighted input signals. The shared tests supply positive, overlapping and time-decayed cases. [Corpus results and exact revisions](corpus.json) · [Shared test cases](../../../../tests/evidence-v2.json)

## Live file reports

The check opens each repository through the real local server, fetches its source reader, then runs the CLI for the same file. It compares every source range, revision, class and baseline score. One timed Django queryset report took 1.566 seconds with warm local objects on this machine. This includes history, co-changes, ownership and evidence. The run records each elapsed duration. [Live results](live.json)

From the checkout root, with the four repositories pinned as in `bench/corpus.toml` and the Fogline checkout at `2791aa77cba9b8f1aea652135d21965c3fff393c`, run the following commands. The last argument selects the Fogline checkout to inspect. Replacing the pin produces results for a different snapshot.

```sh
pnpm --filter @fogline/viewer run build
cargo build --release -p fogline
node bench/evidence-sensitivity.mjs target/release/fogline bench/repos .
node bench/live-evidence.mjs target/release/fogline bench/repos .
```

The checked-in results contain aggregate counts, paths and revisions. Loopback URL capabilities and repository source stay in memory.
