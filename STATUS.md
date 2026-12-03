# Status

Where Fogline stands and what comes next. Whoever finishes a piece of work updates this file in the same pull request. It is written by hand, so check it against git and GitHub (the commands are in `AGENTS.md`). History is not kept here: see the pull requests, `CHANGELOG.md` and `docs/adr/`.

Last updated 2026-12-02.

## Now

Phase 1's production viewer landed in PR 21. [Draft PR 23](https://github.com/ShreeBohara/fogline/pull/23) adds a surviving-line layer and a beginner’s walkthrough. The follow-on file report resolves local Git AI and Agent Trace records at their recorded revisions and reports ownership, co-change and age. Replay matched Git blame on all 284,722 lines in the 1,000-file sample. On pinned Django the initial map was ready in 6.9 s and the current-line layer painted at 30.5 s in one measured run. [Accuracy](bench/README.md) · [Startup](bench/results/2026-12-02/viewer-startup.md) · [Engine guide](docs/engine-guide.md)

## Next

Review the Phase 2 draft, including the duplicate-rename limitation and startup measurements. Check the integrated build on the native CI targets.

## Later: the ten phases

| # | Phase | Release | State |
|---|---|---|---|
| 1 | Reset and tracer bullet: scan, bundle, a first map through `npx fogline` | | in progress |
| 2 | Engine: line-level history, provenance, structure | | current-line tracking in review |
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

- Review the Phase 2 change and perform the G3 no-notes walkthrough before confirming Rust.
- Decide on the Phase 1 engine-evidence and release-hardening submissions, dependency PRs, npm bootstrap and release settings.

## Open questions

Can a cached incremental rescan meet the Phase 2 latency target? Will the production renderer reach the first-paint budget on the larger scenes? [Performance evidence](bench/results/2026-12-02/viewer-startup.md)
