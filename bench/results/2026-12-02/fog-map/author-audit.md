# Source text and anonymous author colours

Across 80 files in the four pinned repositories, every source response matched its Git blob byte for byte. The origin commit and anonymous author number agreed with Git for all 32,845 physical lines. A missing usable identity on one Django line produced the expected unavailable label in the response.

| Repository | Files | Physical lines | Files with multiple recorded authors | Most authors in one sampled file |
|---|---:|---:|---:|---:|
| CodebaseQA | 20 | 4,503 | 0 | 1 |
| Codegraph | 20 | 8,496 | 9 | 10 |
| Graphify | 20 | 9,386 | 15 | 34 |
| Django | 20 | 10,460 | 19 | 477 |

Each repository supplied its ten most frequently changed eligible files and ten further files selected by SHA-256 of the path. Eligibility required an unflagged text file of 1–1,500 physical lines and at most 200,000 bytes. The first stratum deliberately favours files likely to have several contributors. These results describe this sample.

The oracle reads each pinned blob, expands default Git incremental blame into final line positions and retrieves the raw author address of each origin commit. It numbers distinct usable addresses by first appearance within that file. A changed address can split one person between two numbers. A shared address can group multiple people. It also checks range coverage independently. Source, addresses and private server URLs stay in process memory. The [aggregate results](author-audit.json) include the pinned commits.

## Rendered rows

For each repository, the browser opened the sampled file with the most distinct authors at 1280 × 800 CSS pixels. It scrolled through the reader in both colour schemes, comparing every fully visible line’s accessible author label with the oracle and collecting computed gutter colours. All 3,211 physical lines in those four files were visited in each theme across a total of 462 scroll positions.

In Django’s pinned `AUTHORS` file, adjacent lines 341 and 342 belong to author numbers 148 and 4. An earlier build drew them in the same colour. That build represented 477 authors with 144 distinct colours, and 11 of 85 scroll positions showed a collision in each theme. The revised reader rendered 477 distinct colours in both themes. The other three representative files also had a distinct computed colour for every displayed ordinal. The numerical labels remain available when colours are difficult to distinguish. A numerical difference between RGB values does not establish perceptual distinguishability.

The [browser regression](../../../../packages/viewer/test/author-colours.mjs) exercises a synthetic file with the same author count in Chromium, Firefox and WebKit. It checks both schemes and the colour consistency of returning authors across wrapped pages. The real-repository audit used packaged Chromium on an Apple M3 Pro with Git 2.52.0 and a release executable with SHA-256 `144a22c060620bf5904af6006dca0f017d4fa3a3110e4d510543f6fbadce5a85`.

## Reproduce

From the Fogline checkout, with the full pinned histories in `bench/repos`, run

```sh
pnpm --filter @fogline/viewer exec playwright install chromium
pnpm --filter @fogline/viewer run build
FOGLINE_REQUIRE_VIEWER=1 cargo build --locked --release -p fogline
node bench/author-audit.mjs
```

The [audit](../../../author-audit.mjs) starts and stops a private server for each repository, checks that every response uses the pinned revision and prints aggregate JSON. An optional `--bin` selects another release binary.
