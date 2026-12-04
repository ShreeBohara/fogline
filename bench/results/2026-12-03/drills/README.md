# Offline exercise validation

The benchmark names each function and exercise type before discovery. It keeps every case in the denominator, including generation errors, unavailable dependency profiles and controls that pass unexpectedly. The source files and expected assertions come from the selected Git revision. No target tests run on the host.

On December 3, 2026, all **21 of 21 selected exercises** passed the four checks below in 195.51 seconds. The set covers 15 distinct functions and 14 distinct project tests. It contains 14 predictions, six statement-ordering exercises and one repair of a historical bug. The dependency-locked grader image ID was `sha256:e215d4612aae0b12111c31810fdfbbdc284ea77ed1a2f6968b10d104ff57f598`. An earlier image (`sha256:042bde721b43d9b444ceeac7205798ddfaa3e02b060348edbffb7fb0a5e6ae69`) produced the same 21 per-case results in 179.75 seconds. [Exact revisions, selectors and per-case outcomes](selected.tsv)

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

## Five browser journeys

With empty learner state, the browser test opened a local map, tried an incorrect answer, passed the same project test, returned to the map, and closed the server. The exercise remained recorded after reopening on a new port. The CLI reported the same number of practiced lines and the same next review date. Chromium covered CodebaseQA, Django and the viewer. Firefox covered codegraph. WebKit covered Graphify on a phone-size screen. In these runs preparation took 3.9–9.6 seconds, including the baseline and both controls. [Revisions, timings and observed outcomes](browser.json)

```sh
node packages/viewer/test/drill-live.mjs target/release/fogline /absolute/path/to/bench/repos target/practice-journeys.json
```
