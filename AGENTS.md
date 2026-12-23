# Working in this repository

This file is for any AI coding agent that works on Kenmap: Codex, Cursor, Claude Code (through `CLAUDE.md`), Copilot, Gemini and the rest. It is the one place for the rules. People can read it too.

Kenmap is a local-first tool that maps which parts of a codebase arrived in agent-attributed commits, and later which parts have evidence that a person understands them. A Rust engine reads git and writes a bundle of JSON files, and a browser viewer draws the map. It is pre-alpha: Phase 1 of ten is not closed, and parts of Phases 2 to 5 are already on `main` (`STATUS.md` says which).

## Get oriented first

Read these in order:

1. `STATUS.md`: where the work stands, what comes next, and what waits on the maintainer.
2. `docs/plan.md`: why the product exists, what it is, and the ten phases.
3. `docs/specs/phase-1.md`: the first phase, task by task, with each decision and its evidence. Later work has its own specs in `docs/specs/`.
4. `docs/ui.md`: the bar the viewer has to meet.
5. `docs/adr/` for decisions that would be expensive to reverse, and `CHANGELOG.md` for what changed.

`STATUS.md` is written by hand and can be out of date. Git and GitHub are the truth, so look at them before trusting any document:

```bash
git fetch origin && git log --oneline -8 origin/main
gh pr list --state open
git status --short && git branch --show-current
```

If `notes/maintainer.md` exists, it is the maintainer's private log. Git ignores it. Read it when you have it, and never commit, publish or copy anything from it into a file that git tracks.

## Commands

- `cargo xtask ci` runs everything CI runs. Run it before pushing. `--skip-viewer` leaves out the Node checks.
- `cargo xtask bench scan [--corpus-dir DIR] [REPOSITORY]` times a warm release scan against the full local history at a pinned commit. Setup is in `bench/README.md`.
- `KENMAP_BLESS=1 cargo test -p kenmap --test contract` regenerates golden expectations after a deliberate contract change. Review the resulting diff.
- `cargo test -p kenmap --test contract` runs the black-box contract tests. Set `KENMAP_BIN` to point them at another binary.
- `KENMAP_HISTORY_REPO=<path> cargo test --release -p kenmap-core --test history -- --ignored --nocapture` checks the history of any repository against one `git log` process and against other numbers of workers, and each file's history across renames against a second implementation. It prints the totals, the agent-attributed commits among them. Django takes about half a minute.
- `KENMAP_LAND_CORPUS=bench/repos cargo test --release -p kenmap-core --test land -- --ignored --nocapture` checks the class and the date of sampled lines in the four benchmark repositories against `git blame`. It takes about a minute.
- `cargo test -p kenmap-core --test signatures -- --ignored --nocapture` reads from GitHub the public commit behind every mark in the table of agent signatures and checks that the mark is on it. It needs the network and `gh`, signed in.
- `pnpm --filter @kenmap/viewer dev` starts the viewer's dev server.
- `node scripts/npm-pack.mjs --dry-run` lists the npm packages a release would publish. `node scripts/pack-smoke.mjs target/release/kenmap` installs them into an empty project and runs the result.
- Rust comes from `rust-toolchain.toml` through rustup. Node comes from `.nvmrc` (`nvm use`); pnpm's version comes from `packageManager` in `package.json`.
- Git 2.25 is the oldest git the scan supports, and CI's "rust (git 2.25)" job tests with it. To do the same locally, use Docker's `ubuntu:20.04` with the package pinned to `git=1:2.25.1-1ubuntu3`. Run the image for your machine's own processor: under x86 emulation on Apple silicon, three tests fail with "program not found".

## Rules

1. Never write into a repository the tool scans. Tests enforce it.
2. Facts come from git or from parsers. Anything estimated is labelled as an estimate.
3. A number in the docs or the UI must be reproducible by a test or by a command under `bench/`.
4. Say "agent-attributed", never "AI-written" (spec section 5.2 explains why).
5. No new dependency without a sentence in the pull request saying why it is needed.
6. When behaviour diverges from the spec, change the spec in the same pull request.
7. A decision that would be expensive to reverse gets a record in `docs/adr/`.

## Constraints from the maintainer

- Recurring cost stays near zero: no always-on paid backend, and LLM features use the user's own key. Ask before adding anything that costs money.
- The maintainer must be able to explain every module (gate G3 in the Phase 1 spec). Prefer plain code, explain non-obvious choices in comments, and keep each change small enough to review.
- When there is a choice to make, recommend one option and give the reasons. Say plainly what should be cut.
- The interface matters as much as the engine. It has to be clean, fast and modern, and `docs/ui.md` says what that means here.

## Git and pull requests

- For every commit Codex creates, including a squash commit, end the message with a blank line and the trailer `Co-authored-by: Codex <codex@openai.com>`. Kenmap recognises this exact trailer.
- Work on short-lived branches from `main` and open pull requests. Squash merges, with conventional-commit subjects.
- An agent may commit and push to its own branch and open a draft pull request without asking. The maintainer decided this on 2026-12-21.
- Marking a pull request ready, merging it, publishing or releasing, changing a repository setting, and anything that costs money still need the maintainer's word. For merges that means one direct question for each pull request, not one yes for everything.
- Never push to `main`, never force-push unless asked, and never turn on auto-merge unless asked.
- CI is required on `main`, but branch protection is not on yet, so a merge does not wait for the checks by itself. Look at the checks once, merge only when every one has passed, and pin the merge to the tested commit: `gh pr merge <n> --squash --match-head-commit <sha>`.
- When a pull request conflicts with `main`, merge `main` into the branch and push normally. No rebase with a forced push unless asked.
- Every pull request says how it was verified, with numbers a test or a command can reproduce.
- Never store or print the names or emails of people found in public commits.
- Keep checkouts out of folders that iCloud syncs (Desktop, Documents). iCloud damaged the previous project's checkout that way.

## Think before you build

This file does not do your thinking for you. Before you start a task:

1. Read the task in the spec, and the decisions it rests on.
2. Spend a short, bounded time checking whether something better exists now: a newer tool, library, standard or open-source project. These move fast, and the plan's facts carry the date they were checked. Say what you checked and what you found.
3. Recommend one way with its reasons, and say what to cut. Where the choice is the maintainer's (scope, money, publishing, anything hard to undo), ask.
4. If the result changes the plan or the spec, change them in the same pull request. If it would be expensive to reverse, write an ADR.

## Before you stop

- Update `STATUS.md`: its date, and the sections "Now", "Next", "Waiting on the maintainer" and "Open questions". Keep it short. History belongs in pull requests, the CHANGELOG and the ADRs.
- Leave no work that matters only in your own context. Say where it is: a branch, a pull request, a stash or a file.
