# Fogline

Fogline maps which parts of a codebase have evidence that a person understands them, and which do not.

Coding agents now write code faster than people can read it. Fogline is meant to make that gap visible, then help close it with tours and exercises whose answers come from the repository's own tests and history, never from a language model. The reasoning and the research behind it are in the [plan](docs/plan.md).

> **Status: pre-alpha.** The repository atlas shows where there is little recorded evidence of human understanding. Open a folder or a suggested file to read its code. Choose **Practice this function** for a known test, or **Check for an exercise** to look for one. [Try an exercise](docs/specs/phase-5.md) · [Map guide](docs/ui.md) · [Evidence model](docs/evidence-model.md) · [How the engine works](docs/engine-guide.md)

For practice in a coding agent, ask it to read the output of `fogline drill-skill` and tutor you on a file and line. This works from another project with the installed Fogline binary. The learner writes every answer, and each function has one graded answer a day.

## v0.1 quickstart

Once v0.1.0 is published, run this from a Git work tree with npm and Git 2.25 or newer installed.

```bash
npx --yes fogline@0.1.0
```

For a repository you do not trust, start Fogline from a folder outside it and pass the path, as in `npx --yes fogline@0.1.0 path/to/repository`; [SECURITY.md](SECURITY.md) explains why.

Fogline scans the repository and opens its map in your default browser. Choose **About this data** to see the scan’s caveats. Press Ctrl-C in the terminal to stop serving. To try the map before publication, follow the source build below.

## What exists today

| Piece | State |
|---|---|
| `fogline version` | Works. Prints the version, or build and environment details with `--json`. |
| `fogline scan` | Finds the repository from any folder inside it, bare and shallow repositories included, and prints a summary: how many files, lines and binary files HEAD has, and how many commits, merges and added and deleted lines its history has. The lines are counted the way `git log --numstat` counts them. History is read by several git processes at once (`--jobs`), and the result does not depend on how many; `--history none` skips it. It says how many commits are agent-attributed, as "at least" a number, and which tools left their mark on them. With `--out <folder>` it also writes the bundle, the files the viewer will read: to a new or empty folder outside the repository. For a non-bare repository, pass a work-tree path when writing a bundle. `--json` prints the manifest to stdout. `--timings` adds scan timings and the history worker count to the summary on stderr. Each thing that can go wrong has its own exit code: 3 for no repository, no commits, or a partial clone that lacks what the scan needs (a scan never downloads), 4 for git missing or older than 2.25. |
| `fogline [PATH]` or `fogline open [PATH]` | Opens the local evidence map. Explore folders, press / to find a file or symbol, open source with per-line provenance, or play the history of agent-attributed additions. The reading guide ranks files by evidence, changes and incoming imports. Supply a local `--agent-trace FILE.json` to include its line-level records. `--no-browser` leaves the URL on stderr. `--json` also prints it on stdout. Ctrl-C stops serving. |
| `fogline who FILE --repo DIR` | Prints the origin commit and attribution evidence for each line range. JSON is the default. Use `--format terminal` or `--format markdown` for a readable report. Reads local Git AI notes and an optional `--agent-trace FILE.json` at their recorded revisions. Includes ownership concentration, co-change and file age. |
| `fogline export [PATH] --out <folder>` | Writes the viewer and its bundle together outside the repository. Add `--agent-trace FILE.json` to include its attribution evidence. Source text stays local by default. Add `--include-source` to include the pinned text and its per-line provenance. Serve the exported folder with any static HTTP server. |
| `fogline drill-setup` and `fogline drill` | Build the local Docker grader, then choose a function and run a project test in the terminal or live map. Passing records the verified range, which holds wherever the function and its test are unchanged. [Practice guide](docs/specs/phase-5.md) |
| `fogline reviews --repo DIR` | List practiced functions due for practice. Use `--all --json` to include upcoming review dates. |
| npm launcher | Finds the binary for the machine and runs it. It is tested, and nothing is published to npm yet. |
| Test kit | Builds small git repositories that have the same commit ids on every machine. |

Explore the [ten-repository atlas gallery](bench/showcase/README.md), or [compare the maps at two revisions](bench/compare/README.md). Both tools build local, source-free sites.

The project includes a [Claude Code skill](.claude/skills/fogline/SKILL.md) for reading the map and line reports with the local CLI. From this checkout, invoke `/fogline` with a repository or a file and a question.

## Build and test

You need git, a C compiler for the native language parsers, [rustup](https://rustup.rs) (it installs the Rust version pinned in `rust-toolchain.toml`), and, for the viewer and the npm packaging, Node 26 with pnpm. The Unix CI checks for revision comparisons also use Python 3.

Run the local CI checks, including a native package install:

```bash
cargo xtask ci
```

To include the offline exercise in local CI, run `FOGLINE_CI_GRADER=1 cargo xtask ci` with Docker running. The hosted viewer job builds the image, checks its isolation, and grades a wrong and a right answer through the installed viewer.

The browser suite uses pinned Chromium, Firefox and WebKit builds. On Linux, install their system dependencies once with `pnpm --filter @fogline/viewer exec playwright install --with-deps chromium firefox webkit`. CI checks screenshots in all three engines and exercises the actual CLI in Chromium. Its final step installs the packed binary into an empty project and scans a fixture, which needs the npm registry.

Leave out everything that needs Node:

```bash
cargo xtask ci --skip-viewer
```

Build the viewer before compiling the map-enabled binary from source. The resulting binary embeds the assets and runs without Node. A Rust-only build supports scan and version.

```bash
pnpm install --frozen-lockfile
pnpm --filter @fogline/viewer run build
cargo run -p fogline -- open .
```

After installing a local tarball in a test project, use `npm exec --no -- fogline open . --no-browser --json` to read the server URL from stdout. The separator sends Fogline’s flags to the installed CLI.

Inspect the binary version:

```bash
cargo run -p fogline -- version --json
```

## Layout

| Path | What it is |
|---|---|
| `crates/fogline-core` | The engine. It turns a git repository into facts. It never prints and never exits. |
| `crates/fogline` | The command line: arguments, output, exit codes. Its `tests/contract.rs` runs the binary as a black box. |
| `crates/fogline-testkit` | Fixture repositories for tests. |
| `xtask` | Developer commands, written in Rust so they behave the same on every OS. |
| `packages/viewer` | The viewer: React and TypeScript, built with Vite. |
| `npm/fogline` | The npm launcher: a script with no dependencies that finds the binary for the machine and runs it. |
| `scripts` | `npm-pack.mjs` turns built binaries into the npm packages, and `pack-smoke.mjs` installs them into an empty project to prove they work. |
| `docs` | The plan, the phase specs and the decision records. |

## Ground rules

1. Facts come from git, parsers and test runs. A model may narrate them, and narration is labelled as such.
2. The tool never writes into a repository it scans.
3. Every number in the docs or the UI can be reproduced with a command.
4. Every dependency has to earn its place.

The full list is in section 4.7 of the [plan](docs/plan.md).

## History

Fogline is the successor to [CodebaseQA](https://github.com/ShreeBohara/codebaseqa), a self-hosted tool for asking questions about a repository. That project stays available. The [plan](docs/plan.md) explains why this one starts over.

## Licence

[MIT](LICENSE)
