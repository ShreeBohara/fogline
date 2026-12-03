# Status

Where Fogline stands and what comes next. Whoever finishes a piece of work updates this file in the same pull request. It is written by hand, so check it against git and GitHub (the commands are in `AGENTS.md`). History is not kept here: see the pull requests, `CHANGELOG.md` and `docs/adr/`.

Last updated 2026-12-03.

## Now

The directory atlas in [draft PR 24](https://github.com/ShreeBohara/fogline/pull/24) builds on [draft PR 23](https://github.com/ShreeBohara/fogline/pull/23). It opens on evidence of human engagement, ranks files to read, and connects folder navigation, symbol search, source provenance, imports and historical additions. Tree-sitter supports five language families. Source is opt-in on export. The [ten-repository gallery](bench/showcase/README.md) and [two-revision comparison](bench/compare/README.md) both produce source-free sites. [Map guide](docs/ui.md) · [Design comparison](docs/adr/0007-map-visual-direction.md) · [Django startup](bench/results/2026-12-02/fog-map/README.md) · [Evidence across four repositories](bench/results/2026-12-02/fog-map/evidence.md)

## Next

Complete the consecutive clean first-time visits on the same frozen release. The evidence-weighted CLI reports and Study 1 follow the map gates. [Field record](bench/results/2026-12-02/fog-map/field-review.md)

## Later: the ten phases

| # | Phase | Release | State |
|---|---|---|---|
| 1 | Reset and tracer bullet: scan, bundle, a first map through `npx fogline` | | in progress |
| 2 | Engine: line-level history, provenance, structure | | line origins, records and five parser families in review |
| 3 | Evidence model, CLI report, first study | Alpha 1 | map scoring and sensitivity measured |
| 4 | The map: visual identity, semantic zoom, layers, a gallery | Alpha 2 | local atlas in review |
| 5 | Prove: exercises graded by the repository's own tests | Beta | |
| 6 | Agent-native depth: hooks, live mode, MCP app, PR action | | |
| 7 | Retrieval and evals | | |
| 8 | The guide: ask, tours, why | | |
| 9 | Contributor readiness, teams, more exercise types | | |
| 10 | Hardening, pilot study, launch | 1.0 | |

Goals, effort and the stop-and-check rule at each release: `docs/plan.md`, section 8.

## Waiting on the maintainer

- Review the stacked map and line-origins changes. The maintainer owns the G3 no-notes walkthrough before confirming Rust.
- Decide on the Phase 1 engine-evidence and release-hardening submissions, dependency PRs, npm bootstrap and release settings.

## Open questions

Can the evidence weights predict demonstrated understanding? The four pinned repositories mainly test the unsigned-edit proxy. A separate calibration study and the Phase 2 incremental-rescan target remain open. [Model limits](docs/evidence-model.md)
