# Status

Where Fogline stands and what comes next. Whoever finishes a piece of work updates this file in the same pull request. It is written by hand, so check it against git and GitHub (the commands are in `AGENTS.md`). History is not kept here: see the pull requests, `CHANGELOG.md` and `docs/adr/`.

Last updated 2026-12-02.

## Now

PR 15 landed the bundle writer at `c6b34a8` after all 15 hosted checks passed. The task 3.6 follow-up adds `scan --json`, `--timings`, and the schemas and TypeScript types generated from the Rust bundle types. The black-box writer and CLI tests and `cargo xtask schema --check` passed locally.

## Next

1. Review the CLI output, generated schemas and hosted checks for this follow-up.
2. Review the pinned scan benchmark and scan semantics ADR, then the renderer comparison and local viewer.
3. Verify the integrated candidate before the first release.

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

- Approval to merge the CLI/schema PR after hosted CI passes. Review the dependency PRs separately.
- The final package name, npm bootstrap and trusted publishers, repository settings, and v1 tags.
- The engine gate requires the maintainer’s Rust review and no-notes walkthrough.

## Open questions

Can the maintainer verify the M3 effort and complete the no-notes walkthrough?
