# What drives the fog on four repositories

All 5,102 positive file scores in the four pinned checkouts came from unsigned edits. The local notes supplied zero explicit human or AI lines at the scanned commits, and the engine found zero qualifying review trailers on eligible text changes. This corpus can show how unsigned edit weight and age affect the map. It cannot calibrate the human or review weights or say whether a person understands any of the files.

## Evidence coverage

Counts below cover every file at HEAD. A positive score uses unrounded model values. A zero means the file has observed history and no qualifying positive signal. Unavailable includes files with no observed changing commit, binary files and empty files. Disabling history in a separate export made every file unavailable and produced an empty suggestions list in every repository.

| Repository | All files | Positive | Zero | Unavailable | Files with an eligible edit date | Median positive score |
|---|---:|---:|---:|---:|---:|---:|
| CodebaseQA | 244 | 91 | 138 | 15 | 91 | 0.315 |
| codegraph | 1,942 | 270 | 1,633 | 39 | 272 | 0.077 |
| Graphify | 1,272 | 402 | 861 | 9 | 402 | 0.310 |
| Django | 7,102 | 4,339 | 747 | 2,016 | 4,339 | 0.026 |

Two codegraph files had qualifying historical edits but no unsigned share in the final surviving lines. Their edit dates remained visible and contributed zero points. The current-line record and review cases have synthetic fixtures. Local notes can differ between clones of the same commit. [Model and fixtures](../../../../docs/evidence-model.md)

## Reading-order sensitivity

Each trial changes one default and holds the other two, the repository, structure and file filters fixed. Spearman’s ρ compares all eligible files’ priority ranks, averaging positions for files with exactly equal scores. A value of 1 means their rank ordering including ties is unchanged. The top-four result counts the same files appearing in the root guide. Like the guide, it breaks ties in bundle path order. The machine-readable results also include the top ten. [All trials and revision pins](evidence-sensitivity.json)

| Repository | Ranked / distinct priority scores | ρ with edit 0.25 / 0.65 | ρ with decay 180 / 730 days | Fewest of the default top four retained |
|---|---:|---:|---:|---:|
| CodebaseQA | 224 / 82 | 0.899 / 0.821 | 0.899 / 0.935 | 4 |
| codegraph | 1,868 / 353 | 0.992 / 0.986 | 0.997 / 0.996 | 3 |
| Graphify | 1,255 / 310 | 0.938 / 0.913 | 0.980 / 0.993 | 3 |
| Django | 5,006 / 2,527 | 0.979 / 0.966 | 0.991 / 0.993 | 4 |

The baseline uses an edit weight of 0.45, a review weight of 0.35 and a 365-day half-life. Setting review weight to 0.15 or 0.55 had no effect because there were no qualifying review dates. CodebaseQA kept all four suggestions across the trials even as its broader ranking shifted. Stability measures repeatability under these parameter choices. No external comprehension labels were available for measuring accuracy.

## Reproduce

Use Node 26, the pinned Rust toolchain and the full copies in `bench/repos`. From the project root run

```sh
pnpm --filter @fogline/viewer run build
FOGLINE_REQUIRE_VIEWER=1 cargo build --locked --release -p fogline
node bench/evidence-sensitivity.mjs
```

The script builds two temporary source-free exports for each repository and verifies HEAD, history mode and the manifest’s checksums. It calls the viewer’s production scorer with completed surviving-line columns and distinct importer counts. It emits aggregate JSON and removes its temporary exports. The optional positional arguments are the binary and corpus directory.
