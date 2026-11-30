# Status

Where Fogline stands and what comes next. Whoever finishes a piece of work updates this file in the same pull request. It is written by hand, so check it against git and GitHub (the commands are in `AGENTS.md`). History is not kept here: see the pull requests, `CHANGELOG.md` and `docs/adr/`.

Last updated: 2026-11-29, at the handoff from the Claude Code session that built milestones M2 and M3 so far.

## Now

Phase 1 of 10, "reset and tracer bullet" (`docs/specs/phase-1.md`). Its goal is the whole path in its thinnest form: `npx fogline` scans a repository and opens a map.

| Milestone | State |
|---|---|
| M0 Clean ground | 0.1 done. 0.2 (the toolchain on the maintainer's machine) and 0.3 (tag CodebaseQA v1) wait on the maintainer. |
| M1 Skeleton | Done, apart from 1.4's last step: branch protection on `main`. |
| M2 Distribution | 2.1 to 2.4 done: npm launcher, pack script, pack smoke on five platforms, release workflow with a dry run. 2.5 (name lock), 2.6 (first publish) and 2.7 (ADR-0004) wait on the maintainer. |
| M3 Scan | 3.1 to 3.5 done: discovery, files, history, attribution, renames and caveats. 3.6 is in progress (below). 3.7 and 3.8 to do. |
| M4 to M7 | Not started: renderer spike, viewer and server, experiments, gate and release. |

What works on `main`: `fogline scan` finds the repository from any folder in it, counts files and lines, reads the whole history with parallel git processes, and counts the commits that carry the mark of one of 17 coding agents. It prints a summary. There are 206 Rust tests, and CI runs them on Linux, macOS, Windows, and with git 2.25.

In flight:

- **Pull request 15** (`feat/scan-bundle`): task 3.6, part 1 of 3. The engine builds the bundle of spec section 5.5, and `scan --out <folder>` writes it outside the repository, with the same bytes on every run. 237 Rust tests. Waits on the maintainer's word to merge.
- **Pull requests 12 to 14**: Dependabot's weekly updates (GitHub Actions; clap 4.6.7 to 4.6.9; two npm packages). Not reviewed. Number 13 edits `Cargo.lock`, as 15 does, so whichever merges second may need its lock refreshed.
- Nothing else is running. No agent, schedule or monitor is working on Fogline.

## Next

In this order, unless a better order turns up:

1. Merge pull request 15 once all its checks pass and the maintainer agrees. If this file's pull request merges first, pull request 15 conflicts on `CLAUDE.md`: move its line about `FOGLINE_BLESS` into `AGENTS.md`.
2. Task 3.6, part 2: `scan --json` prints the manifest on stdout, and `--timings` adds a line to the summary with how long each step took and how many git processes read the history (`run.json` already holds the numbers).
3. Task 3.6, part 3: the JSON Schema generated from the bundle's Rust types with schemars (behind a cargo feature, so the binary does not carry it), TypeScript types generated from the schema, and a drift check in `cargo xtask ci` and as the CI job `schema-drift`. Then tick task 3.6. Still to decide: a small generator in `xtask`, or an npm tool such as json-schema-to-typescript.
4. Task 3.7: `cargo xtask bench scan` over `bench/corpus.toml`, with the four repositories of spec section 7 pinned by commit. The target is a scan of Django in 5 s or less.
5. Task 3.8: ADR-0005, the scan's semantics and bundle v0.
6. Milestone M4, the renderer spike (spec section 9), then M5, the viewer and the local server. This is where `docs/ui.md` starts to bite.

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

- Merge pull request 15; decide on Dependabot's 12 to 14.
- Lock the name, Fogline or Kenmap, before anything is published (task 2.5).
- npm: an account with 2FA, the scope, the first publish by hand, then trusted publishers (task 2.6).
- Turn on branch protection for `main` (task 1.4) and private vulnerability reporting.
- Tag CodebaseQA v1 and publish its release (task 0.3).
- Delete the branches whose pull requests merged, and the stash `stash@{0}`, which an applied change superseded.

## Open questions

Decide each when it comes up, with a recommendation and its reasons:

- **When the design system arrives.** The plan (section 7) picks shadcn/ui on Base UI, Tailwind 4, OKLCH tokens and a typeface other than Inter, and puts the visual identity first in Phase 4. Phase 1's spec keeps one hand-written stylesheet until then. The handoff recommends doing the visual identity before M5, so the first map people see already looks designed. See `docs/ui.md`.
- **WebGPU.** The spike's three candidates draw with WebGL2. WebGPU now ships in Chrome, Edge, Firefox (not yet on Linux and Android) and Safari, but deck.gl calls its own WebGPU support unfinished (both checked on 2026-11-29). It is worth a look behind the renderer interface, and is no reason to wait.
- **Renames on old gits.** Before 2.43.2, git can pair a few renamed files differently (spec section 5.2). Should a scan with such a git carry a caveat?
- **Neighbours.** The plan's table of neighbouring tools (section 4.6) was checked on 2026-11-15. Before Phase 2, check again whether a newer open-source project already does part of it better.
