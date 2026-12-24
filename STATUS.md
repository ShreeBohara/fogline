# Status

Where Kenmap stands and what comes next. Whoever finishes a piece of work updates this file in the same pull request. It is written by hand, so check it against git and GitHub (the commands are in `AGENTS.md`). History is not kept here: see the pull requests, `CHANGELOG.md` and `docs/adr/`.

Last updated 2026-12-23.

## Now

The project is called Kenmap since 2026-12-22 ([ADR-0010](docs/adr/0010-rename-to-kenmap.md)).

On `main`: the line-origin engine, the directory atlas with its moving fog, exercises graded by project tests (in the map, the terminal and a coding-agent skill) and a local review queue. [PR 23](https://github.com/ShreeBohara/kenmap/pull/23) · [PR 24](https://github.com/ShreeBohara/kenmap/pull/24) · [PR 25](https://github.com/ShreeBohara/kenmap/pull/25)

Since then, practice carries between shallow and full clones ([PR 31](https://github.com/ShreeBohara/kenmap/pull/31), [ADR-0009](docs/adr/0009-local-review-schedule.md)). Closing an exercise in the map no longer loses a finished test's verdict or leaves a container behind ([PR 34](https://github.com/ShreeBohara/kenmap/pull/34)). A scan starts no program that the repository brings along, except through a full path in your `PATH` that leads into it ([SECURITY.md](SECURITY.md), [PR 36](https://github.com/ShreeBohara/kenmap/pull/36)).

A new design of the map is on `main` beside the current one: the repository as land seen from the air. Add `?look=land` to the address to see it. It shows [four kinds of ground](docs/adr/0011-four-kinds-of-ground.md) from the engine's [facts per line](docs/specs/land.md), and flies down until a line is 8 pixels high. The text can't be read there yet, nothing can be searched or opened, and passed exercises don't show. Without the switch nothing changes. [What it shows and how it is checked](docs/specs/land-map.md), [PR 38](https://github.com/ShreeBohara/kenmap/pull/38), [PR 39](https://github.com/ShreeBohara/kenmap/pull/39)

Exercises are scarce. The 2026-12-03 benchmark runs issued one for 74 of 650 sampled functions. Under the current rules, 15 of those 74 still get one and 10 can get an ordering, measured on 2026-12-21 before `main` was merged into [PR 33](https://github.com/ShreeBohara/kenmap/pull/33). [Replay](bench/results/2026-12-21/orderings/README.md)

## Next

The new map comes first, in this order:

1. The way down ends in code that can be read.
2. A passed exercise burns the fog off its lines.
3. The new map becomes the default. Until then the current one stays.
4. People who have not seen it before review it.

The first release comes after that.

Also to do for the exercises: re-run the availability sample under the current rules (two hours with Docker) to measure what they cost across 650 functions, broaden discovery for functions reached indirectly by tests and for projects with additional dependencies, and keep measuring availability alongside grading reliability. [Practice specification](docs/specs/phase-5.md)

## Later: the ten phases

| # | Phase | Release | State |
|---|---|---|---|
| 1 | Reset and tracer bullet: scan, bundle, a first map through `npx kenmap` | | in progress |
| 2 | Engine: line-level history, provenance, structure | | line origins, records and five parser families merged |
| 3 | Evidence model, CLI report, first study | Alpha 1 | scoring and sensitivity measured, file reports available, study designed |
| 4 | The map: visual identity, semantic zoom, layers, a gallery | Alpha 2 | local atlas, living fog, ten-map gallery and revision comparison on main |
| 5 | Prove: exercises graded by the repository's own tests | Beta | live browser, terminal and hints-only skill on main |
| 6 | Agent-native depth: hooks, live mode, MCP app, PR action | | |
| 7 | Retrieval and evals | | |
| 8 | The guide: ask, tours, why | | |
| 9 | Contributor readiness, teams, more exercise types | | |
| 10 | Hardening, pilot study, launch | 1.0 | |

Goals, effort and the stop-and-check rule at each release: `docs/plan.md`, section 8.

## Waiting on the maintainer

A yes for each [open pull request](https://github.com/ShreeBohara/kenmap/pulls) before it is marked ready or merged. A look at the new map with `?look=land`, on a repository you know. Whether fewer exercises, each much harder to guess, is the right trade. The G3 walkthrough, release settings and publication remain maintainer decisions; the name is only safe once something is published under it. Firsthand evidence checks from people familiar with codegraph and Django remain open.

## Open questions

How many ordinary project functions can a short offline exercise reach, and which missing tests or prerequisites explain declines? Which exercises could win back the functions the stricter rules turn away, such as predictions from a second assertion? The rules for predictions match text, so an answer that follows from the test's name and setup, such as the viewer's `calendarMonths` giving `"2026-07"` between "2026-01" and "2026-08", can still be reasoned out without reading the function. Should the new map read a project's `.git-blame-ignore-revs`, so that a commit that only reformats does not make old lines look new? How does the new map look and run on slower graphics cards and on real phones? Only an M3 Pro, drawing without a graphics card and a phone-sized window were tried. Splitting the largest modules (`Atlas`, `MapView`, `CodeReader` and `drill/mission.rs`) is still open. The repository-wide calibration study and incremental history across changed revisions also remain open. [Availability sample](bench/results/2026-12-03/drills/availability.md) · [Scaling measurements](bench/results/2026-12-03/scaling/README.md)
