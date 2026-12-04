# Exercises graded by project tests

Open a repository with Fogline. Select a function in the code reader and choose **Verify this function**. Fogline finds a candidate test at the same Git revision and checks that the test passes on the original code, reaches the function, and fails on a control answer. The exercise opens after those checks pass. The guide’s **Practice with a project test** section links to example functions in the five benchmark repositories.

## Try it locally

The viewer and CLI share a grader. Install a local Docker Engine and run `fogline drill-setup` once from the terminal. Setup downloads public runtime packages. Start a map with `fogline open PATH`. On subsequent runs the grader needs the image and the pinned Git objects on this machine. Each test runs offline, including its setup.

| Try | Repository and function | What the learner does |
| --- | --- | --- |
| Predict a result | Django, `django/utils/termcolors.py`, `colorize` | Read a call from the project's color tests and choose the missing expected value. |
| Order statements | Graphify, `graphify/paths.py`, `write_json_atomic` | Reassemble the operations in an atomic write. The existing round-trip test grades the order. |
| Repair a past bug | codegraph, `src/search/identifier-segments.ts`, `segmentLookupVariants` | Choose the code that repairs a historical plural-handling regression. Fogline runs the earlier implementation first to establish that this test catches it. |

Use the file or symbol search to reach any of these. The dialog's exercise-type control lets you request a particular kind. From the terminal, use a line inside the selected function, for example:

```sh
fogline drill --repo /path/to/checkout --line LINE --kind predict -- relative/file.py
fogline reviews --repo /path/to/checkout --all
```

The terminal numbers choices from one. For a statement-ordering exercise, enter the option numbers in the order they should run. Type `hint` for a clue. A failed answer keeps the exercise open. Passing records the practiced function and its next review date. In the map, **Show on map** returns to the corresponding file. The file’s evidence score changes in proportion to the verified range. Future visits read the saved result. An unrelated commit preserves it when the source and test files still have the exact same contents at the same paths.

The [coding-agent skill](../../.claude/skills/drill/SKILL.md) wraps the same `drill --json` session. The agent presents the prompt, offers hints and forwards the learner's choice. Fogline observes a passing test. It cannot authenticate who supplied an answer.

## What qualifies

A statement-ordering exercise uses complete syntax-tree statements from a function. A prediction masks a literal in a project test that refers to the function or a value obtained from it. A repair requires an earlier version of the same function, a fixing commit, and a currently passing project test that fails on the earlier code. Equivalent solutions that pass the same test receive credit.

A coverage check changes the target body inside the grader. The selected test has to fail with that marker. Fogline also requires a failing control answer independently of this check. Every run must identify exactly one executed test. A collection error, missing dependency, skip, timeout, change of test identity or ambiguous selector cannot produce a receipt. The grade describes a particular behavior exercised at this revision. Other branches and other people’s knowledge remain open questions.

The bundled adapters handle pytest, Vitest and Jest. The workspace can contain other languages, untested code, external services or dependencies beyond the local image. A request can therefore end with a specific reason no exercise was available. The [random-function sample](../../bench/results/2026-12-03/drills/availability.md) measures how often that happens. The [fixed exercise benchmark](../../bench/results/2026-12-03/drills/README.md) measures grading on selected cases.

## What stays on this machine

Project source crosses into a disposable local container as pinned Git blobs. The container has a read-only root, bounded writable scratch space, no host filesystem mount and no external network. Source changes and test output disappear with it. The scan, checks and answers leave the scanned repository alone. The browser starts a test through a same-origin action on the loopback map. An exported map has no test endpoint.

Local receipts record the checkout, revision, file blob, symbol range, test, image ID and successful practice time. The default state root is the user's local state directory. Set `FOGLINE_STATE_DIR` to an absolute directory outside the checkout to keep a separate practice history. Each completed session contributes at most one receipt. The file score uses the union of verified ranges, so overlapping or repeated exercise completions cannot inflate it. The review queue groups successful practice by UTC day. [Evidence model](../evidence-model.md) · [Grader decision](../adr/0008-local-test-grading.md) · [Review scheduling](../adr/0009-local-review-schedule.md)
