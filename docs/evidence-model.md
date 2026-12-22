# Reading the fog

Fog measures what the local records establish about a file at the scanned revision. An unsigned edit has no identifying signal. Signed agent work, older code and frequent edits all describe project history. A person who knows that code may never have left a record of it.

## Signals in model v2

| Evidence | Credit | Scope |
|---|---:|---|
| Passed exercise | 1 | Line range of a function named by a locally verified receipt for this repository, source and test. A receipt from any revision of the same repository applies if both files are byte-identical at the same paths. In a shallow clone, or for a receipt that names no repository, the identical files decide alone. Repeated or overlapping receipts count each line once. |
| Recorded human authorship | 0.55 | Current lines explicitly marked human in a Git AI note or an imported Agent Trace. Writing code is indirect evidence of engagement. |
| Separate review | Up to 0.35 | A qualifying review trailer on a text change in the file's rename-followed history. Its weight halves every 365 days as measured at the scanned revision. |
| Unsigned changes, commit signatures and authorship dates alone | 0 | These support the provenance and activity views. They supply no evidence of current understanding. |

These weights are hypotheses. A score of 0.55 does not predict a 55% chance that someone understands the file. The monitor's clock and the order the viewer loads its data have no effect on a score.

For a file with `n` lines, let `p` be the number of distinct lines in practiced functions. Let `h` be the number of explicitly recorded human lines beyond possible overlap with those passes. Current bundles hold the number of human lines, so the conservative value is `max(0, human_lines − p)`. Let `r` be the review weight after decay, or zero when there is no eligible review. The file score is `(p + 0.55h + r(n − p − h)) / n`. Binary and empty files have no denominator. Scans without history or recorded changes show unavailable unless a receipt covers current lines. Conflicting, mixed and unknown line records contribute zero to human coverage.

Rust emits the baseline score with model ID `fogline.evidence/2` in viewer bundles. File reports include both the baseline and the score after local receipts, plus the number of lines in the union of practiced ranges (`verified_lines` in JSON). Older maps retain their provenance columns and use the same v2 scoring rule in the viewer. Private exercise coverage is applied locally. Shared cases cover expired and future reviews, conflicting evidence and exact line counts. [Rust model](../crates/fogline-core/src/evidence.rs) · [Viewer model](../packages/viewer/src/evidence.ts) · [Shared cases](../tests/evidence-v2.json)

A qualifying review has a single-line `Reviewed-by` or `Approved-by` entry in a final paragraph made entirely of trailer lines, after a blank line. Fogline checks the address and, when available, the name against the author and recorded coauthors. It excludes known agent identities and bot markers. Git trailers are editable text. Aliases or an unrecognized bot can pass these checks, and different people who use the same name can be excluded. A review elsewhere, including a hosting service, stays outside this estimate. [Git trailers](https://git-scm.com/docs/git-interpret-trailers) · [Git AI authorship format](https://github.com/git-ai-project/git-ai/blob/main/specs/git_ai_standard_v3.0.0.md)

The Agent Trace RFC and Git AI v3 both attach contribution claims to revision-specific ranges. Fogline uses the existing local formats for authorship. A date can help a person interpret the history. Matching a line against private agent transcripts can also select unrelated, repeated code. Neither is a verified exercise. The scanner leaves private transcripts alone. An importer would need opt-in, revision-anchored edit replay and measured false matches before its output could support line attribution. [Agent Trace RFC](https://agent-trace.dev/) · [Git AI v3](https://github.com/git-ai-project/git-ai/blob/main/specs/git_ai_standard_v3.0.0.md)

An exercise checks one behavior of one function. Its receipt highlights the function’s source interval so the map can represent its area. A pass does not establish that every branch ran or that the learner understands every behavior.

A local pass also schedules the next practice for its function. `fogline reviews --repo DIR` shows due functions and `--all` includes future dates. [Scheduling policy](adr/0009-local-review-schedule.md)

## Where to look first

For file score `s`, changing-commit count `c` and distinct locally resolved importers `d`, priority is `(1−s) × (1+log₂(1+c)) × (1+log₂(1+d))`. When the structure index is unavailable the risk calculation uses change frequency. Generated, vendored, binary and linked files are excluded from suggestions. Missing parser coverage can understate centrality. Ties follow the path order in the bundle.

## Time and ownership

Playback sums actual monthly additions to paths present in the scanned tree, following the same rename mappings as file history. The viewer fills gaps between recorded months with zero commits and carries the preceding cumulative totals forward. Histories spanning more than a century use labelled active-month steps to keep the picker bounded. At each stop the colour is cumulative marked additions divided by cumulative additions through that month. Before any additions the tile has no data. The present-day geography stays fixed. Deleted files and historical source snapshots are outside this view, and lines removed later still count in the historical additions layer. File source always shows the commit named above it.

The ownership layer is the largest known contributor's share of a file's changing commits, grouped locally by recorded email. It conveys concentration of recorded changes. Names, addresses and cross-file contributor identifiers are discarded. Neither attribution nor the evidence model is a basis for employee assessment.

## Corpus checks

The earlier model awarded positive scores to 5,102 files solely from unsigned replacements. The current corpus run checks every file under both the Rust scores and a legacy bundle without persisted scores. It also asserts that every file lacking human records and a qualifying review has zero baseline credit. [December 2 comparison](../bench/results/2026-12-02/fog-map/evidence.md) · [December 3 results](../bench/results/2026-12-03/evidence/)
