# Status

Where Fogline stands and what comes next. Whoever finishes a piece of work updates this file in the same pull request. It is written by hand, so check it against git and GitHub (the commands are in `AGENTS.md`). History is not kept here: see the pull requests, `CHANGELOG.md` and `docs/adr/`.

Last updated 2026-11-30.

## Now

Phase 1 has a working Git scan through task 3.5 on main. PR 15 adds the first part of 3.6, writing the four bundle files for a completed scan. The revised writer stages the files beside the destination and accepts a new or empty directory outside the repository. For a non-bare repository, a scan that writes a bundle must start in the work tree.

PR 15 now incorporates the maintainer handoff from main. PRs 12–14 are independent dependency updates. PR 13 resolves clap and clap_builder to 4.6.10; its seven-day dependency window ends December 1 at 1:41 p.m. Pacific.

## Next

1. Verify all hosted checks on the revised PR 15 head, then seek its squash-merge approval.
2. Review the separate changes for CLI output, bundle schemas and drift checks.
3. Record the pinned Django scan and viewer measurements in the phase report.

## Later: the ten phases

| # | Phase | Release | State |
|---|---|---|---|
| 1 | Reset and tracer bullet: scan, bundle, a first map through `npx fogline` | | in progress |
| 2 | Engine: line-level history, provenance, structure | | |
| 3 | Evidence model, CLI report, first study | Alpha 1 | |
| 4 | The map: visual identity, semantic zoom, layers, a gallery | Alpha 2 | |
| 5 | Prove: exercises graded by the repository's own tests | Beta | |
| 6 | Agent-native depth: hooks, live mode, MCP app, PR action | | |
| 7 | Retrieval and evals | | |
| 8 | The guide: ask, tours, why | | |
| 9 | Contributor readiness, teams, more exercise types | | |
| 10 | Hardening, pilot study, launch | 1.0 | |

Goals, effort and the stop-and-check rule at each release: `docs/plan.md`, section 8.

## Waiting on the maintainer

- PR-specific merge decisions, starting with the corrected writer after its CI completes.
- The final package name, npm bootstrap and trusted publishers, repository settings, and v1 tags.
- The engine gate requires the maintainer’s Rust review and no-notes walkthrough.

## Open questions

Can the M3 effort and release evidence satisfy the mandatory engine gates? The pinned Django timings will inform the performance review.
