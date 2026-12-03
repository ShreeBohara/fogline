# Status

Where Fogline stands and what comes next. Whoever finishes a piece of work updates this file in the same pull request. It is written by hand, so check it against git and GitHub (the commands are in `AGENTS.md`). History is not kept here: see the pull requests, `CHANGELOG.md` and `docs/adr/`.

Last updated 2026-12-02.

## Now

[PR 19](https://github.com/ShreeBohara/fogline/pull/19) landed the renderer comparison and ADR-0003 at `32ea04e` after all 16 checks passed. The production viewer is ready for review. Fogline scans into memory, opens the embedded map on loopback and exports the same site to disk. The viewer includes both map layers, a keyboard-accessible file table and scan caveats.

## Next

1. Review the production viewer, local serving and static export.
2. Verify the integrated revision on all five native targets.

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

- Review of the production viewer and the remaining Phase 1 and dependency PRs.
- The release name is Fogline. npm scope setup, bootstrap, the Fogline release tag and repository settings need the maintainer.
- The engine gate requires the maintainer’s Rust review and no-notes walkthrough.

## Open questions

Will all five native runners build, install and scan a fixture with the packaged viewer? Can the maintainer verify the M3 effort and complete the engine walkthrough?
