# Changelog

Notable changes, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/), and versions follow [Semantic Versioning](https://semver.org/). Until 1.0.0 any release may change behaviour.

## Unreleased

### Changed

- The project is now called Kenmap. It was called Fogline until 2026-12-22, and since 2026-12-16 another tool with a similar aim has had that name on crates.io. The command, the packages, the `KENMAP_…` variables, the bundle and evidence format names, the local state and cache folders and the GitHub repository all take the new name. Nothing had been released, so the old names are not read. [ADR-0010](docs/adr/0010-rename-to-kenmap.md)

### Security

- Exercises are much harder to pass by guessing. You type a prediction instead of picking one of two values, and each function has one graded answer per UTC day. A wrong answer records no practice. Before, two choices and free retries let a script pass every exercise. [Practice guide](docs/specs/phase-5.md#what-qualifies)
- Fewer functions get an exercise. Of the 74 that had one in the 2026-12-03 benchmark runs, 15 still do with the local grader. [Replay](bench/results/2026-12-21/orderings/README.md)
- A prediction never hides a value that is easy to guess or count, such as 0, None, an empty list, any whole number from -9 to 9, or one of these written as text, like `"0"` or `"null"`. It also never hides one that is on screen in the test, its name or the function, and an earlier check of the same function shows `<hidden>` in place of its value.
- Some predictions can still be reasoned out from the test's name and setup. Before the last of these rules, a reviewer passed 6 of the 10 remaining predictions using only the shown lines. One of the six, the viewer's `calendarMonths`, can still be passed that way.
- An ordering shows four different statements in a random order, and the project's test must reject every swap of neighbours. Kenmap prefers statements that build on each other. A blind guess finds the original order one time in 24. Names still give some orders away: in the replay, a script that only follows them expects to pass at least 3.7 of the 10 offered.
- A repair or an ordering must also pass up to four other tests of the function in the same file.
- The daily limit stops an honest learner from guessing again, not someone who cheats on purpose. It lives in the local state folder and goes by the computer's clock, and the project's own test code decides pass or fail.
- A repository can no longer put its own words on Kenmap's screen. The grader's reasons come from a fixed list of Kenmap's sentences. Names, paths and code appear only as code, with control characters and direction marks shown as escapes, in the map, the terminal and JSON output, including `scan`, `coverage`, `reviews` and `who`.
- A review can no longer be answered from the Evidence panel: the stored passing assertion shows the answer as `<?>`.
- The map's private address no longer appears in the process list while the browser opens.
- Scanning a folder that someone else prepared can no longer start a program named in that folder's git configuration. With most releases of git before 2.45, git could download an object that was missing from the repository, and the configuration chose the program that connects. Kenmap now forbids git every connection. `git clone` never copies such a configuration, so the folder had to arrive another way, such as an archive.
- Scanning a folder can no longer start a file named `git` that lies in it. Kenmap runs git inside the scanned folder, so an entry of the `PATH` that is not a full path led there: `.`, an empty one, or the `./node_modules/.bin` that `pnpm exec` adds. A plain clone was enough. Kenmap now leaves such entries out. A full path into the folder still counts, and `npx` adds one when it is started inside the repository. For a repository you do not trust, start Kenmap from a folder outside it and pass the path.

### Fixed

- Practice survives squash merges, amended commits, linked worktrees and other clones. It belongs to the repository, identified by its first commit, and counts wherever the function and its test are unchanged. Amending that first commit gives the repository a new identity, and earlier practice no longer counts.
- Practice carries between shallow and full clones, and `git fetch --unshallow` keeps it. A function's one graded answer a day holds in both. Practice recorded before 2026-12-19 counts from every folder it was recorded in, deleted worktrees included. A shallow clone cannot tell which repository it is, and older records do not say, so the unchanged files decide alone. Such practice therefore also counts in an unrelated repository with the same two files, and any repository with the same function at the same path shares the day's answer. The refusal says so.
- One tracked file that cannot be written into the grader, such as `docs/a\b.txt`, a name longer than 255 bytes or a symbolic link, no longer turns off every exercise. That file is left out.
- Closing an exercise in the map stops its test and removes its container, also when Docker is still creating it, so the next exercise can start at once. If Docker hangs, the next exercise says to check Docker. A verdict the test gave just before still counts. Stopping the terminal exercise with Ctrl-C before its verdict no longer uses up the day's answer.
- On Linux the map always says to open its address by hand if no browser window appears: a Snap or Flatpak browser may not be able to read the page the opener hands it.
- Scrolling into a folder no longer leaves the map stretched, with the pointer naming and opening a different file from the one drawn under it.

- Unsigned edits no longer count as evidence that a person understands a file. The Rust file report and the viewer use the same model and report recorded evidence at the pinned revision.

- Scans disable Git filesystem monitors and exclude boundary snapshots from shallow history totals. Edited renames retain their origins in large moves. Unreadable optional attribution notes produce a warning, and deeply nested inline Rust modules no longer trigger repeated ancestor walks.

### Added

- The atlas draws moving fog over areas with little recorded evidence. Follow it from a folder into a file and its real source. A local project test can grade a prediction, a statement order or a repair from the project’s history. Passed exercises update the map and a private review queue. [Practice guide](docs/specs/phase-5.md)

- The repository atlas opens on evidence of human engagement. Enter a folder, follow a ranked file, or press / to find a symbol and read its pinned source. Copying the URL preserves the folder, camera, layer, file, line and historical month. [Map guide](docs/ui.md)
- The map hides generated and vendored files initially, including generated tree-sitter parsers. The guide can include them. Structural search and import links cover TypeScript/JavaScript, Python, Go, Rust and Java. [Structure](docs/specs/structure.md)
- Monthly playback shows how the share of agent-attributed additions changed on the paths present at the pinned revision. The evidence and risk layers share a documented model. [Model card](docs/evidence-model.md)
- Build a ten-repository static [gallery](bench/showcase/README.md) or a [comparison](bench/compare/README.md) of two revisions, with source-free maps at both endpoints.
- `kenmap export --include-source` opts into shipping source and per-line attribution. Default exports contain map facts, symbol names and import references. [Phase 4 spec](docs/specs/phase-4.md)

- `kenmap who FILE --repo DIR` reports a text file’s line origins and local attribution records, aggregate ownership, co-change and age. JSON is the default. Terminal and Markdown formats display the line ranges and file history for reading or sharing. The [Claude Code skill](.claude/skills/kenmap/SKILL.md) uses these local CLI commands. Pass `--agent-trace FILE.json` to include a trace for HEAD or an origin commit. [File report semantics](docs/specs/phase-2.md#follow-on--explain-one-file)

- The map traces current text lines to their origin commits. Key 3 shows their agent-attributed share, with bot and unsigned counts in file details. Local maps load these counts after opening. Static exports include the counts in the bundle. [Phase 2 spec](docs/specs/phase-2.md)

- `kenmap open` and `kenmap [PATH]` scan into memory and serve the embedded map on a private loopback URL. `kenmap export` writes the same site and scan bundle to a new or empty folder outside the repository.
- The viewer shows estimated agent-attributed line share, churn, file details and scan caveats. It includes a keyboard-accessible file table, light and dark themes and a Canvas 2D fallback when WebGL2 is unavailable.

- `cargo xtask synth` generates deterministic renderer benchmark bundles. The comparison measures three adapters, and ADR-0003 records the choice of WebGL2 with Canvas 2D labels.

- Repository skeleton: a Rust workspace (`kenmap`, `kenmap-core`, `kenmap-testkit`, `xtask`) and the viewer package.
- `kenmap version`, with `--json` for the build target, the build commit and the git found on the machine.
- A test kit that builds fixture git repositories with the same commit ids on every machine, and black-box contract tests that run the binary.
- A viewer shell that looks for a bundle and reports what it found.
- CI for Linux, macOS and Windows, a dependency policy, and workflow linting.
- CI also runs the Rust tests with git 2.25.1. A scan supports git 2.25 and newer, and until now only current gits were tested.
- An npm launcher that finds the binary for the machine, runs it, and passes exit codes and signals through. Nothing is published to npm yet.
- A packaging script that turns built binaries into the launcher package and five platform packages, and a smoke test, run on all five platforms, that installs them into an empty project.
- A release workflow with a dry-run mode. A dry run builds five binaries and packs them into six npm tarballs and five archives, and publishes nothing.
- `kenmap scan` finds the repository from any folder inside it, bare and shallow repositories included, and exits with 3 outside a repository or in one with no commits, and with 4 when git is missing or older than 2.25. It ignores `GIT_DIR` and similar variables, so it reads the folder it was given even when started from a git hook. Reading history comes next.
- `kenmap scan` lists the files at HEAD and prints how many there are, how many lines they hold and how many are binary. Each file gets a language guessed from its name and labels for binary, generated, vendored and symbolic link. `.gitattributes` is read from the commit, so an uncommitted edit or a bare repository does not change the numbers (git 2.41 or newer). A scan writes nothing into the repository, and a test now proves it byte for byte. In a partial clone it never downloads: when files of the commit are not in the clone, it stops with exit code 3.
- `kenmap scan` reads history: every commit HEAD can reach, and the lines each one added to and deleted from each file, with renames followed at 50% similarity and merges counted without line statistics. The summary gains a history line. Up to `--jobs` git processes read at once (1 to 64, by default one for each core and at most 12), and the result is the same for any number. `--history none` scans the files alone. Lines are counted the way `git log --numstat` counts them, the same on every git from 2.25 on. A partial clone that lacks earlier versions of its files stops with exit code 3 and names `--history none`.
- `kenmap scan` says how many commits are agent-attributed. It reads the marks that coding agents leave on commits, from a table of 17 tools that includes Claude Code, Cursor, GitHub Copilot, Codex, Jules, Devin and Aider, and names each tool with its commits. The count reads "at least", because an agent that leaves no mark cannot be seen, and the share of added lines reads "estimated", because all the lines of a marked commit count, whoever wrote them. Commits made by bots are counted separately. Every mark in the table has a real public commit behind it.
- The engine carries a file's history across renames: what happened to a file under an earlier name counts for the name it has at HEAD. It also has one list of the caveats that a scan's numbers come with, and decides which of them apply to a scan. Neither changes what `kenmap scan` prints. The bundle will hold both.
- `kenmap scan --out <folder>` writes the bundle that the viewer will read: `manifest.json` (the commit, the options, the totals, the caveats, and checksums for the files and timeline), `files.json` (one column per fact, one entry per file), `timeline.json` (monthly totals) and `run.json` (how long each step took, and on what kind of machine). With the same inputs, the manifest, files and timeline have identical bytes for every `--jobs` setting. The scan publishes the four files together to a new or empty folder outside the repository. For a non-bare repository, pass a work-tree path when writing a bundle. A bundle names no author.

- `kenmap scan --json` writes the bundle manifest to stdout. `--timings` adds the scan timings and history worker count to stderr. Both work with `--out`.

- `cargo xtask schema` generates JSON schemas from the Rust bundle types and TypeScript types for the viewer. CI checks both outputs for drift.

- `cargo xtask bench scan` reports warm release scan timings on four pinned local repositories. ADR-0005 records the scan semantics and bundle v0 contract.

### Fixed

- Opening or closing file details preserves the map’s zoom. Keyboard navigation keeps focus in the file table when the focused paging button becomes disabled.

- A user's or a machine's git attributes file no longer changes which files a scan counts as binary.
- A scan no longer takes minutes on a repository that holds huge generated files. Lines were counted with the smallest possible diff, and nothing bounds the time git needs to find that one: on codegraph, where four commits regenerate parser files of up to 1,200,000 lines, a scan took about four minutes. Lines are now counted with git's default diff, which gives up a search that gets expensive, and the same scan takes 2.5 s. The totals are a little higher for it, by 1.4% of the added lines over Django's history.
- A small `core.bigFileThreshold` in the user's git configuration no longer lowers a scan's line counts. Git counts a file above that size as binary, without its lines: with `100k`, a scan of Django counted 14% fewer added lines.
