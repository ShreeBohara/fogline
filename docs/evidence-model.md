# Reading the fog

Fogline estimates the strength of evidence that someone engaged with the code in a file. A low score points to a question worth asking. It cannot establish that nobody understands a file. Offline review, pairing, earlier work, aliases, and tools that omit attribution are invisible.

## Inputs and weights

The unit is one text file at the scanned revision. The clock is that revision’s committer date. For review and edit signals, Fogline independently chooses the latest positive author timestamp at or before this clock. The defaults are hypotheses about recorded engagement. They have not been calibrated against people’s understanding.

| Signal | Weight | Source and scope |
|---|---:|---|
| Recorded human authorship | 1.00 per covered line | A human range in a Git AI note or explicitly supplied local Agent Trace at the scanned revision. It identifies specific current lines. Neither record supplies an age for the person’s understanding. |
| Unsigned edit proxy | Up to 0.45 | A non-merge unsigned commit both added and deleted text in this file’s rename-followed history. The unsigned share of current origin commits, measured in lines, scales its weight. While origins load, the viewer uses the unsigned share of historical additions. Explicit AI coverage limits both estimates. Formatting, squashes, later rewrites and unmarked agent work can inflate this proxy. |
| Recorded review trailer | Up to 0.35 | A non-merge commit that added or deleted text has a qualifying review trailer. It records a claim about a change and gives weak evidence for the file as a whole. |
| No qualifying signal in observed history | 0 | An unsigned creation, automation, agent attribution or number of authors alone provides no positive signal. Zero leaves open who wrote, edited, reviewed or understands the code. |
| History unavailable, no observed changing commit, binary or empty file | Unavailable | The map uses its no-data colour and excludes the file from rankings. A shallow clone can omit qualifying changes even when it has enough history to show a score. |

For each dated signal, multiply its weight by `2^(-age_in_days / 365)`. Let `h` be the recorded human fraction. Of the remaining lines, only the fraction without an explicit AI statement can receive unsigned edit credit. Fogline caps the unsigned share at that fraction because the records and the origin totals do not identify their overlap. An explicit AI line can still have review evidence. Fogline resolves overlapping Git AI and Agent Trace ranges before counting. Agreement contributes once. Conflicting claims, mixed contributions and unknowns add nothing to either explicit total.

The score is `h + (1-h) × max(edit proxy, review proxy)`. Taking the larger proxy avoids counting the same change twice. For example, an entirely AI-recorded file with a fresh qualifying review scores 0.35. The same file with only an unsigned edit scores zero. The weights measure relative evidence strength. They cannot estimate a probability that someone understands a file. Verified exercises require receipts bound to the scanned code in a later phase. [Scoring examples in the viewer tests](../packages/viewer/src/evidence.test.ts)

A qualifying review has a single-line `Reviewed-by` or `Approved-by` entry in a final paragraph made entirely of trailer lines, after a blank line. Fogline checks the address and, when available, the name against the author and recorded coauthors. It excludes known agent identities and bot markers. Git trailers are editable text. Aliases or an unrecognized bot can pass these checks, and different people who use the same name can be excluded. A review elsewhere, including a hosting service, stays outside this estimate. [Git trailers](https://git-scm.com/docs/git-interpret-trailers) · [Git AI authorship format](https://github.com/git-ai-project/git-ai/blob/main/specs/git_ai_standard_v3.0.0.md)

## Where to look first

For file evidence score `s`, changing-commit count `c`, and number of distinct locally resolved importing files `d`, priority is `(1-s) × (1+log2(1+c)) × (1+log2(1+d))`. If structure is unavailable, the ranking uses change frequency alone. On a live scan the guide can open before the surviving-line totals arrive. Its first order then uses the historical estimate. The list preserves the current choice while the visitor points at it or uses the keyboard. The list and the risk map use the same scores. Ties follow bundle path order. Generated, vendored, linked and binary entries are excluded from the suggested reading list. Missing parser coverage undercounts centrality. Recently maintained files, older code and framework entry points can all rank highly for different reasons.

## Time and ownership

Playback sums actual monthly additions to paths present in the scanned tree, following the same rename mappings as file history. The viewer fills gaps between recorded months with zero commits and carries the preceding cumulative totals forward. Histories spanning more than a century use labelled active-month steps to keep the picker bounded. At each stop the colour is cumulative marked additions divided by cumulative additions through that month. Before any additions the tile has no data. The present-day geography stays fixed. Deleted files and historical source snapshots are outside this view, and lines removed later still count in the historical additions layer. File source always shows the commit named above it.

The ownership layer is the largest known contributor's share of a file's changing commits, grouped locally by recorded email. It conveys concentration of recorded changes. Names, addresses and cross-file contributor identifiers are discarded. Neither attribution nor the evidence model is a basis for employee assessment.

## Corpus check

Across four pinned repositories, all 5,102 positive file scores came from unsigned edits. None of those checkouts supplied explicit human coverage or a qualifying review date. Changing the unsigned edit weight or half-life preserved three or four of the four root suggestions in every trial, while some rankings changed substantially below the top four. [Coverage, rank sensitivity and reproduction command](../bench/results/2026-12-02/fog-map/evidence.md)
