# Orderings from statements that build on each other

Measured on 2026-12-21 on an Apple M3 Pro with Docker Desktop 4.86.0, the local grader image and the pinned corpus in `bench/repos`. Practice history went to a scratch folder through `FOGLINE_STATE_DIR`. The corpus repositories are bare clones; their `HEAD` was the same before and after. [Practice guide](../../../../docs/specs/phase-5.md#what-qualifies)

An ordering shows four statements of a function in a random order. Fogline offers it only if the project's test fails for every swap of two neighbours. Since 2026-12-19 few functions passed that check, because Fogline picked one pair of statements and widened it to four without asking whether the four depend on each other. Now it looks at every run of four neighbouring statements in the function and starts with the one where the most statements lead to the next, by setting a name it uses or changing that name's value. If the test accepts a swap, it moves on to the next best run, and then to the best one that has no statement in common with the first. That makes up to three runs with each of up to three tests. The rules against guessing are the same: four distinct statements, a uniformly random order, a test that rejects every swap of neighbours, and one graded answer per function and UTC day.

## The 2026-12-03 sample, before and after

```sh
FOGLINE_DRILL_GRADE=1 FOGLINE_DRILL_CORPUS=bench/repos \
  cargo test -p fogline --bin fogline --locked -- --ignored --nocapture guessing_on_the_reviewed_sample
```

The benchmark runs of 2026-12-03 issued an exercise for 74 functions. The replay asks for an ordering and for a prediction of each, with the checks the map runs before it offers an exercise.

| Kind issued on 2026-12-03 | Functions | Same kind, before | Same kind, now | Any ordering, before | Any ordering, now | Any exercise, before | Any exercise, now |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Ordering | 38 | 0 | 0 | 0 | 0 | 1 | 1 |
| Prediction | 30 | 5 | 5 | 3 | 9 | 8 | 13 |
| Kind not recorded | 6 | 1 | 1 | 1 | 1 | 1 | 1 |
| All | 74 | 6 | 6 | 4 | 10 | 10 | 15 |

"Before" is the code of pull request 25 at `2d56db3`, the same files as `main` at `0d4f9c6`, with this replay's report added, asked for orderings only. Its predictions are those of the run "now", because nothing about predictions changed. Together they give 10 functions with an exercise, the number the [replay of 2026-12-19](../../2026-12-19/practice/README.md) found.

Offered an ordering now: CodebaseQA: `parse_github_url`; codegraph: `placeLabels`; Django: `get_context`; Fogline's viewer: `isSurvivingColumns`, `loadManifest`, `matches`, `priorities`, `readRanges`, `readSource`; Graphify: `_pack_chunks_by_tokens`. Before, only `isSurvivingColumns`, `loadManifest`, `parse_github_url` and `priorities` were. No function lost the ordering or the exercise it could get.

The order in which Fogline tries the runs was chosen while looking at these 74 functions, so the gain on other code may differ. The planned rerun of the 650-function sample will show it.

## Why the 38 orderings of 2026-12-03 do not come back

| Reason | Functions |
| --- | ---: |
| The function has no four neighbouring statements that can be reordered | 20 |
| The project's test accepts a swap in every run tried | 14 |
| The test does not reach the function | 3 |
| The grader cannot tell which single test ran | 1 |

On 2026-12-03 two or three statements were enough, and the test had to reject one wrong order. In the first group no block of the function has four different statements in a row that each have their lines to themselves, with only blank lines between them and within the length limit. In the second, two of the four can trade places without changing the result, or the project's test does not notice that they did. Graphify's `_get_trigram_index` is of the first sort: a loop fills `postings`, the next line puts `postings` into `idx`, and either order gives the same index.

## What a script can expect

Picking an order at random finds the original one time in 24. A script that puts each statement after the one that sets or changes a name it uses, without knowing what the function is for, expects to pass at least 3.7 of the 10 orderings offered: where all four build on each other, the names allow only one order. It gets one graded answer per function and day, like everyone else.

## How long it takes

Finding an ordering took a median of 8 test runs and 35.2 seconds, and at most 12 runs and 83.2 seconds. Ruling one out took a median of 5 runs and 25.2 seconds, and at most 21 runs and 117.1 seconds. The computer was busy with other work, so the replay waits up to 450 seconds where the map allows 90. Of the 148 requests 3 needed more than 90, none of them with an exercise at the end. No request failed or had a test cut short, in either run. An earlier run of the code before this change is not used: the computer had no free memory then, and tests were cut short.

[Raw output now](after.log) · [Raw output before](before.log)
