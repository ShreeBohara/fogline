# Status

Where Fogline stands and what comes next. Whoever finishes a piece of work updates this file in the same pull request. It is written by hand, so check it against git and GitHub (the commands are in `AGENTS.md`). History is not kept here: see the pull requests, `CHANGELOG.md` and `docs/adr/`.

Last updated 2026-12-02.

## Now

The bundle writer, JSON output, timings and generated schemas are on main. PR 17 landed at `fc7136c` after all 16 hosted checks passed. This change adds the [pinned scan benchmark](bench/README.md) and records [ADR-0005](docs/adr/0005-scan-semantics-bundle-v0.md). On pinned CodebaseQA the benchmark reproduced at least 17 agent-attributed commits out of 51.

## Next

1. Review the scan benchmark, historical samples and scan semantics ADR.
2. Review the renderer comparison and local viewer.
3. Verify the integrated release candidate on all five native targets.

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

- Review decisions for the remaining Phase 1 changes and the dependency PRs.
- The final package name, npm bootstrap and trusted publishers, repository settings, and v1 tags.
- The engine gate requires the maintainer’s Rust review and no-notes walkthrough.

## Open questions

Can the integrated release candidate meet the warm Django scan target on a quiet reference machine? Can the maintainer verify the M3 effort and complete the no-notes walkthrough?
