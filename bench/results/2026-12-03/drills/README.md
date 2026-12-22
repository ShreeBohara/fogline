# Offline exercise validation

> These results describe the exercise rules of 2026-12-03: two-choice predictions, rotated statements and unlimited retries. On 2026-12-19 the rules changed so that guessing cannot pass, and fewer functions qualify. [The 74 functions these runs issued an exercise for, replayed under the new rules](../../2026-12-19/practice/README.md) The benchmark at later revisions applies the new rules, so these numbers reproduce only at a revision from before 2026-12-19.

The benchmark names each function and exercise type before discovery. It keeps every case in the denominator, including generation errors, unavailable dependency profiles and controls that pass unexpectedly. The source files and expected assertions come from the selected Git revision. No target tests run on the host.

On December 3, 2026, all **21 of 21 selected exercises** passed the four checks below in 195.51 seconds. The set covers 15 distinct functions and 14 distinct project tests. It contains 14 predictions, six statement-ordering exercises and one repair of a historical bug. The dependency-locked grader image ID was `sha256:e215d4612aae0b12111c31810fdfbbdc284ea77ed1a2f6968b10d104ff57f598`. An earlier image (`sha256:042bde721b43d9b444ceeac7205798ddfaa3e02b060348edbffb7fb0a5e6ae69`) produced the same 21 per-case results in 179.75 seconds. [Exact revisions, selectors and per-case outcomes](selected.tsv) After restarting Docker Desktop, the same 21 cases passed all four checks again in 135.03 seconds with the same image ID.

| Repository | Passed / selected | Framework |
| --- | ---: | --- |
| CodebaseQA | 4 / 4 | pytest |
| codegraph | 6 / 6 | Vitest |
| Graphify | 3 / 3 | pytest |
| Django | 5 / 5 | pytest |
| Fogline viewer | 3 / 3 | Vitest |

A separate Jest fixture using the ordinary `__tests__/count.cjs` layout passed all four checks in 4.68 seconds on the locked image. It defines two tests with the same leaf title in different suites. The runner selected only `inventory never negative`. Reproduce it with `cargo test -p fogline --bin fogline real_jest_grading -- --ignored --nocapture`.

Four repositories use the revisions in [the corpus manifest](../../../corpus.toml). The fifth target is Fogline's viewer at `2791aa77cba9b8f1aea652135d21965c3fff393c`. Each benchmark reads the exact Git object, including when a local branch has advanced.

From the workspace root, with a running local Docker Engine and the Fogline grader image installed, run:

```sh
FOGLINE_DRILL_CORPUS=/absolute/path/to/bench/repos \
  cargo test -p fogline --bin fogline corpus_grading -- --ignored --nocapture
```

For a Git-only check of syntax, selection, answer ordinals and exact source reconstruction, use `corpus_generation` in the same command. It performs no grading.

For each exercise the full run starts four network-disabled containers. The pinned baseline must pass. Instrumenting the selected function must fail the test with the coverage marker. A plausible wrong answer must fail. The correct answer must pass. The grader must report exactly one executed test with the same identity in all four runs. In the historical repair case, the wrong edit restores the earlier implementation from the actual fixing commit's parent. The run prints the image ID, test selectors, revisions and observed counts.

The fixed set exercises Python and TypeScript unit tests. Some cases use known test selectors, others use discovery by file and symbol. The measured rate applies to these particular exercises. The [50-function availability sample](availability.md) uses a separate sampling frame. Missing project dependencies, untracked or external test suites, dynamically named tests and unobserved functions can make an exercise unavailable.

When a private helper is tested through a public function in the same source file, Fogline can use a call to that public function to find a candidate test. A fixture exercises two branches of a single wrapper. Its zero-input case bypasses the helper and is declined. Its positive-input case reaches the helper, rejects the wrong edit, and accepts the restored source. Reproduce with `cargo test -p fogline --bin fogline real_wrapper_grading -- --ignored --nocapture`. [Extended reliability sample and stopping rule](reliability.md)

## Observed test coverage

Run `fogline coverage --repo PATH` to list project tests that Fogline has observed exercising a function at the checked-out revision. Add `--json` for the source and test paths, exact Git blob IDs, function name and line range, framework selector, executed test digest and grader image. An empty list means no qualifying local observation has been saved for this checkout and revision.

Starting a real exercise checks the baseline, instruments the target and runs a wrong control. Once the same test passes all three checks, Fogline saves the edge before it displays the prompt. Quitting retains that observation. Only a learner's passing answer can create a practice receipt or affect their score. The guide combines observed functions with catalog starters, and every later exercise repeats the live checks. An exact range remains visible in the CLI when the guide's name-only link would open a different same-named declaration.

Coverage records live under `$FOGLINE_STATE_DIR/coverage/<checkout-key>/<git-revision>/` when the environment override is set. The default uses Fogline's private state directory. Repeating the same observation on the same image is idempotent. A branch with a different commit starts with its own coverage map even when the source and test blobs match.

Run `cargo test -p fogline --test coverage` for the revision and receipt-isolation checks. With a local grader installed, `cargo test -p fogline --test coverage quitting_a_real_exercise -- --ignored --nocapture` starts and quits the same real exercise twice, checks that it wrote one coverage edge and verifies that the learner received no credit.

The live quit check passed in 6.51 seconds on the dependency-locked grader. Two successful preflights produced one observed edge. The CLI reported zero verified lines and zero reviews, and the second revision had an empty coverage map.

## A practice session on Fogline

The learner opens `readSource` in Fogline’s viewer and chooses **Practice this function**. The project’s line-ending test rejects `[]` and passes the corrected prediction. **Show on map** returns to `source.ts`, where the tile marks practiced lines 26–76 and shows the file’s evidence score. The recording cuts idle time while the offline grader runs.

![Recorded exercise and file evidence in the Fogline viewer](practice.webp)

## Five browser journeys

With empty learner state, the browser test opened a local map, tried an incorrect answer, passed the same project test, returned to the map, and closed the server. The exercise remained recorded after reopening on a new port. The CLI reported the same number of practiced lines and the same next review date. Chromium covered CodebaseQA, Django and the viewer. Firefox covered codegraph. WebKit covered Graphify on a phone-size screen. In these runs preparation took 2.8–4.9 seconds, including the baseline and both controls. An earlier five-repository run under heavier load reached 25.0 seconds. [Revisions, timings and observed outcomes](browser.json)

```sh
node packages/viewer/test/drill-live.mjs target/release/fogline /absolute/path/to/bench/repos target/practice-journeys.json
```

## Terminal and coding agent

An independent coding agent read the installed binary's `fogline drill-skill`, started a persistent JSON session on codegraph's `splitIdentifierSegments`, and waited for a simulated learner's choices. It relayed Fogline's hint without selecting an answer. The learner explicitly chose option 2 and then option 1. The same Vitest case failed the first answer and passed the second. The initial prompt identified lines 30–47. The CLI exited successfully after recording practice and scheduled December 9, 2026 for review. The binary used a separate learner state outside the repository.
