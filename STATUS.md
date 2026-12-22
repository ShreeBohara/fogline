# Status

Where Fogline stands and what comes next. Whoever finishes a piece of work updates this file in the same pull request. It is written by hand, so check it against git and GitHub (the commands are in `AGENTS.md`). History is not kept here: see the pull requests, `CHANGELOG.md` and `docs/adr/`.

Last updated 2026-12-21.

## Now

The line-origin engine and directory atlas are on main. [PR 23](https://github.com/ShreeBohara/fogline/pull/23) · [PR 24](https://github.com/ShreeBohara/fogline/pull/24)

[Draft PR 25](https://github.com/ShreeBohara/fogline/pull/25) adds moving fog, continuous navigation into source, explicit evidence scoring, offline project-test exercises, and a local review queue. The maintainer confirmed the corrected baseline for Fogline’s own viewer and could vouch only for that repository. All 21 selected exercises passed the right/wrong controls. Across 650 distinct sampled functions, 68 originally issued an exercise. Repeating the complete 100-function block affected by a local Docker outage brought that count to 74. Every issued exercise accepted the intended answer and rejected the wrong control. Both runs retain all attempted functions. Independent rounds 13 and 14 found no material usability defects. [Review outcomes](bench/results/2026-12-03/review.md) [Field evidence](bench/results/2026-12-03/evidence/README.md) · [Exercise measurements](bench/results/2026-12-03/drills/README.md)

A review of PR 25 found six problems: exercises could be passed by guessing, a repository could put its own words on Fogline's screen, practice was lost after a squash merge, an amended commit or in a linked worktree, one odd file name turned off every exercise, the map's private address showed in the process list, and closing an exercise left its test running. PR 25 now fixes all six, each with a regression test. A second review found eight more. A prediction could hide a value already on screen. A repair was graded by one test only. Ctrl-C during grading used up the day. The documents overstated what the daily limit and the grader protect against. A 256-byte file name turned off every exercise. Four more commands printed repository text raw. Test names in the Evidence panel were not escaped. On Linux the hint to open the map's address could be missing. PR 25 fixes these too. A third review passed 6 of the 10 remaining predictions using only the shown lines. Predictions no longer hide a whole number from -9 to 9 or a text form of a guessable value such as `"0"` or `"null"`, and earlier checks of the same function show `<hidden>` in place of their values. One of the six, the viewer's `calendarMonths`, can still be reasoned out from its test's name and setup. The availability numbers above describe the old rules. Replayed under the new ones with the local grader, 10 of those 74 functions still get an exercise. Of 30 predictions, 5 stay predictions, and none of the 38 orderings stays an ordering. [Replay and journeys](bench/results/2026-12-19/practice/README.md)

## Next

Re-run the availability sample under the new rules (two hours with Docker) to measure what they cost across 650 functions. Four smaller problems from the second review are separate tasks, started on 2026-12-21. Practice in a shallow clone, or after the very first commit is amended, is filed under a different repository. Records from other worktrees and clones written under the old folder-based key are not merged. A test that ends just as the page closes can lose its verdict. A container can be left behind when the page closes while Docker is still creating it. Bring orderings back by choosing runs of statements that depend on each other, also started. Then broaden discovery for functions reached indirectly by tests and for projects with additional dependencies. Keep measuring exercise availability alongside grading reliability. The healthy extended sample validated candidates for 60 of the 238 functions that produced one. [Practice specification](docs/specs/phase-5.md)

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

Marking draft PR 25 ready and merging it. Whether fewer exercises that cannot be passed by guessing or copying is the right trade. Only 10 of the 74 functions that had an exercise still get one, and orderings are now rare. The G3 walkthrough, release settings and publication remain maintainer decisions. Firsthand evidence checks from people familiar with codegraph and Django remain open.

## Open questions

How many ordinary project functions can a short offline exercise reach, and which missing tests or prerequisites explain declines? Which exercises could win back the functions the stricter rules turn away, such as longer orderings or predictions from a second assertion? The rules for predictions match text, so an answer that follows from the test's name and setup, such as the viewer's `calendarMonths` giving `"2026-07"` between "2026-01" and "2026-08", can still be reasoned out without reading the function. Splitting the largest modules (`Atlas`, `MapView`, `CodeReader` and `drill/mission.rs`) is still open. The repository-wide calibration study and incremental history across changed revisions also remain open. [Availability sample](bench/results/2026-12-03/drills/availability.md) · [Scaling measurements](bench/results/2026-12-03/scaling/README.md)
