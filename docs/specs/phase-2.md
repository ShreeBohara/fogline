# Phase 2 · Lines at the scanned commit

A file can have thousands of agent-attributed additions in its history and none left today. The new layer answers a narrower question. Of the text lines present at the scanned commit, how many trace to a commit carrying a recognized agent signature?

## Decisions

- Pin the commit when the scan starts. Trace each surviving line through available parents, including merges and detected renames. A shallow boundary can receive credit for an older line. Compare exact commit IDs before grouping them into classes. Comparing only classes would hide errors in repositories with little marked activity.
- Use Git for tree comparisons and line boundaries. Walk the commit graph once for all requested files, carrying the ranges of final lines that each parent can explain. Walking backwards avoids storing line maps for historical files that have since disappeared. Git blame and gitoxide both expose a per-file operation. Keep Git blame as an independent reference. [Git blame](https://git-scm.com/docs/git-blame) · [git diff-tree](https://git-scm.com/docs/git-diff-tree) · [gitoxide blame](https://docs.rs/gix-blame/latest/gix_blame/)
- Apply the existing signature table to the origin commit. An agent signature takes precedence over a bot mark. Remaining lines count as unsigned. A person can contribute to a marked commit and an agent can contribute to an unsigned one. Blank lines and an unterminated final line count. Empty files, binary blobs and symbolic links have no share. Submodules are outside the scanned tree.
- Keep the full origin IDs inside the engine for validation and later analyses. Ship two optional per-file columns, one for agent-attributed lines and one for bot lines. Subtract both from the text line count to get unsigned lines. This keeps startup data proportional to file count. Older bundles and scans without history can still open.
- Serve the local map as soon as its original data is ready. The live viewer requests line counts separately for the same pinned snapshot. A static export finishes the calculation before writing its bundle. The historical additions and churn layers remain available.
- Defer a persistent cache to the incremental-rescan milestone. It needs an invalidation policy for history boundaries, attributes and signature rules. A cold replay benchmark alone cannot establish the plan's single-new-commit timing target.

## Tasks and checks

| Piece | Check |
|---|---|
| Classify current text lines | Exercise edits, deleted lines, renames, merges, shallow boundaries and mixed signature classes. Require one origin per surviving line. |
| Compare with the oracle | Draw 1,000 deterministic text files across all four pinned repositories. Compare every sampled line by full commit ID, reach 99% overall and investigate every disagreement category. |
| Extend the bundle | Verify sums, generated schemas, deterministic bytes across worker counts, no-history output and the read-only scan contract. |
| Add the layer | Exercise current, legacy and no-history bundles, keyboard controls, empty denominators and late or failed live results. Measure startup against the original viewer. |
| Teach and review | Walk a beginner through the engine with worked questions. Have an independent agent review each piece and run full local CI. The maintainer owns the no-notes G3 walkthrough. |

## What the comparison found

Git and Fogline agreed on the full origin commit for all 284,722 lines in the pinned 1,000-file sample. An additional fixture deletes a file and adds two identical successors. Git blame can reuse the deleted source for each destination. The repository-wide diff pairs one successor with the deleted path and treats the other as newly added. Either pairing fits the snapshots. The map follows the repository-wide pairing. [Sampling method, results and reproduction commands](../../bench/README.md#december-2-exact-sha-result) · [Map startup measurements](../../bench/results/2026-12-02/viewer-startup.md)
