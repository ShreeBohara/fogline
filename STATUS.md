# Status

Where Fogline stands and what comes next. Whoever finishes a piece of work updates this file in the same pull request. It is written by hand, so check it against git and GitHub (the commands are in `AGENTS.md`). History is not kept here: see the pull requests, `CHANGELOG.md` and `docs/adr/`.

Last updated 2026-12-03.

## Now

The line-origin engine and directory atlas are on main. [PR 23](https://github.com/ShreeBohara/fogline/pull/23) · [PR 24](https://github.com/ShreeBohara/fogline/pull/24)

[Draft PR 25](https://github.com/ShreeBohara/fogline/pull/25) adds moving fog, continuous navigation into source, explicit evidence scoring, offline project-test exercises, and a local review queue. The maintainer confirmed the corrected baseline for Fogline’s own viewer and could vouch only for that repository. All 21 selected exercises passed the right/wrong controls. Across 650 distinct sampled functions, 68 originally issued an exercise. Repeating the complete 100-function block affected by a local Docker outage brought that count to 74. Every issued exercise accepted the intended answer and rejected the wrong control. Both runs retain all attempted functions. Independent rounds 13 and 14 found no material usability defects. [Review outcomes](bench/results/2026-12-03/review.md) [Field evidence](bench/results/2026-12-03/evidence/README.md) · [Exercise measurements](bench/results/2026-12-03/drills/README.md)

## Next

Broaden discovery for functions reached indirectly by tests and for projects with additional dependencies. Keep measuring exercise availability alongside grading reliability. The healthy extended sample validated candidates for 60 of the 238 functions that produced one. [Practice specification](docs/specs/phase-5.md)

## Later: the ten phases

| # | Phase | Release | State |
|---|---|---|---|
| 1 | Reset and tracer bullet: scan, bundle, a first map through `npx fogline` | | in progress |
| 2 | Engine: line-level history, provenance, structure | | line origins, records and five parser families merged |
| 3 | Evidence model, CLI report, first study | Alpha 1 | scoring and sensitivity measured, file reports available, study designed |
| 4 | The map: visual identity, semantic zoom, layers, a gallery | Alpha 2 | local atlas, ten-map gallery and revision comparison on main; living fog under review |
| 5 | Prove: exercises graded by the repository's own tests | Beta | live browser, terminal and hints-only skill under review |
| 6 | Agent-native depth: hooks, live mode, MCP app, PR action | | |
| 7 | Retrieval and evals | | |
| 8 | The guide: ask, tours, why | | |
| 9 | Contributor readiness, teams, more exercise types | | |
| 10 | Hardening, pilot study, launch | 1.0 | |

Goals, effort and the stop-and-check rule at each release: `docs/plan.md`, section 8.

## Waiting on the maintainer

The G3 walkthrough, release settings and publication remain maintainer decisions. Firsthand evidence checks from people familiar with codegraph and Django remain open.

## Open questions

How many ordinary project functions can a short offline exercise reach, and which missing tests or prerequisites explain declines? The repository-wide calibration study and incremental history across changed revisions also remain open. [Availability sample](bench/results/2026-12-03/drills/availability.md) · [Scaling measurements](bench/results/2026-12-03/scaling/README.md)
