# ADR-0005: Scan semantics and bundle v0

Status: accepted · 2026-12-02

## Context

The first map needs a stable view of a committed repository and a clearly defined estimate of agent-attributed churn. The scan must work offline and leave the repository alone. A saved bundle must carry enough context for a reader to understand how the numbers were made. [Phase 1 spec §§5.1–5.5](../specs/phase-1.md#5-contracts)

## Decision

- **Snapshot.** Read the discovered commit ID throughout the scan. List blobs at that commit, label binary, generated, vendored and symbolic-link files, and count skipped submodule entries. A shallow scan reports the history it has. A partial clone with missing required objects exits with an explanation before Git would fetch them.
- **History.** Read metadata in Git's topological order. Split non-merge commits into adjacent batches for `git diff-tree` workers, validate that each worker returns the requested commits in order, and combine batches in their original order. Use Git's default Myers diff and its 50% similarity rule to carry history through detected renames. Include merges in commit counts and attribution. Line statistics come from non-merge commits. The documented limits cover path reuse, rename detection and changes on merged branches.
- **Attribution.** Match the versioned signature table at commit level. A commit with matching agent marks counts once even when the marks name several agents. Bots without agent marks count separately. Each file's share is the fraction of added lines that came from agent-attributed commits. Label shares as estimates and counts as lower bounds. Export a distinct-author count per file, while keeping author identities and remote URLs out of the bundle.
- **Bundle.** Use compact JSON with fixed field order and a final newline. The manifest gives the commit, checkout name, options and totals, plus checksums for the file columns and monthly timeline. Paths are in byte order, and timeline rows are in UTC month order. `run.json` holds elapsed time and machine class. Equal effective inputs give identical bytes in the other files. `--jobs` changes scheduling without changing those bytes. Git capabilities, available history and checkout identity can affect effective inputs.
- **Output.** Send the manifest bytes to stdout when requested. Stage disk output beside its destination and publish the whole directory to a new or empty location outside the scanned work tree and Git directories. Require a work-tree path for disk output from a non-bare repository. Keep older bundles intact. Derive JSON Schema and viewer types from the Rust bundle types, and check them for drift in CI.

## Options considered

| Option | Trade-off |
|---|---|
| Git's default diff | Matches the usual Git numstat reference and limits work on large rewrites. It can count more lines than the minimal diff. |
| Minimal diff | Minimizes changed-line counts. The Phase 1 measurements show a large slowdown on generated rewrites. |
| Line-level attribution | Would answer a different question about provenance on lines that survive. It requires the Phase 2 tracker and does not belong in the v0 estimate. |
| Columnar JSON | Small, inspectable and usable from static hosting. Consumers must validate equal column lengths as well as the JSON shape. A database can serve later query needs. |

## Evidence

- The contract suite compares golden F1–F3 bundles and checks identical bytes with different worker counts, partial-clone handling, output boundaries, and stderr/stdout behavior. Run `cargo test -p fogline --test contract --test scan_output`. [Contract tests](../../crates/fogline/tests/)
- The history suite compares one Git process with the worker implementation and checks rename history independently. Run `FOGLINE_HISTORY_REPO=/path/to/local-copy cargo test --release -p fogline-core --test history -- --ignored --nocapture`. The Phase 1 corpus measurements record at least 17 agent-attributed commits out of 51 on pinned CodebaseQA. [History check](../../crates/fogline-core/tests/history.rs) · [Pinned scan benchmark](../../bench/README.md)
- On the full Django pin, the November 20 engine run agreed with sequential Git and the independent rename replay at 1, 4 and 11 workers. It counted 3,426,961 additions and 2,301,419 deletions across 154,174 changes, including 2,398 renames. [Phase 1 measurements](../specs/phase-1.md#11-measurements-and-budgets)
- `cargo xtask schema --check` checks the generated files. [Schema generator](../../xtask/src/schema.rs)

## Consequences

The map describes whole commits and their effects over history. Review new estimates against that meaning. Preserve the caveat about work-tree attributes on Git older than 2.41, and document the known old-Git rename-pairing difference. Keep the manifest and golden files as the compatibility boundary when evolving attribution or adding a richer schema.
