# Extended grading reliability sample

This protocol was fixed before examining ranks 21 and above. The [first two 50-function samples](availability.md) retain their original results.

Use the same five frozen Git revisions, eligible file and callable rules, and SHA-256 ordering as the first samples. Reserve ranks 21 through 130 within each repository. Each complete round takes the next ten declarations from every repository in the order CodebaseQA, codegraph, Graphify, Django, viewer. The same path, symbol and source extent at the same revision counts once. None of these 550 possible declarations appeared in the previous samples.

Run the ordinary default exercise selection. The search can parse up to 48 test files and try up to three candidates. It can use a call to the selected function's local caller to locate a test. The instrumented target must still fail that exact test with the coverage marker. Preserve unsupported languages, missing tests, preparation errors, unavailable baselines, ineffective probes, surviving wrong controls and interrupted grades in the attempted denominator.

Default selection yields predictions or statement-ordering exercises. Historical repair is an explicit mode covered by the [selected-case sweep](README.md). Each new row identifies its sample rank and, for an issued exercise, its kind and the digest of the single executed test.

After the baseline, target probe and wrong-answer gates succeed, use two fresh containers. Grade the wrong control again and restore the canonical correct answer. The test must run once with the same identity throughout. Record correct acceptance and wrong rejection independently for every issued function. Report the number for which both succeeded, including any failed or unavailable grading attempt in the issued denominator.

Stop at the end of the first complete 50-function round with at least 60 newly issued distinct functions. Stop earlier at 11 completed rounds or two hours elapsed, whichever comes first. If the deadline ends an incomplete round, report its actual attempted count separately. Allow one local grader container at a time. Each function gets at most 90 seconds for preflight, subject to the aggregate deadline. The runner enforces its ordinary per-container timeout and cleanup. The complete pool and cutoffs were fixed before running this experiment.

From the workspace root, with the pinned corpus and local grader installed, run the following command. It prints a `SAMPLE` JSON record as each declaration finishes and a stage count for every repository. The elapsed-time limit can be shortened for a smoke run.

```sh
FOGLINE_DRILL_CORPUS=/absolute/path/to/bench/repos \
FOGLINE_DRILL_RELIABILITY_SECONDS=7200 \
cargo test -p fogline --bin fogline extended_reliability -- --ignored --nocapture
```
