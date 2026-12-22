# Exercise availability sample

The dependency-locked grader issued **14 exercises for 100 sampled declarations** across two disjoint groups of 50. It supported the language of 92, found candidate tests for 62, generated exercises for 43, and ran a passing baseline for 31. Fourteen then demonstrated both target coverage and sensitivity to a wrong answer. In fresh containers, all 14 rejected that wrong answer again and accepted the correct answer. The five repositories each contributed 20 declarations.

Protocol fixed on December 3, 2026 before looking at the selected functions or running their tests.

Use the four pinned repositories in `bench/corpus.toml` and the committed Fogline viewer in `packages/viewer/src/`. Each repository is one stratum, with 10 callable declarations selected per stratum. Enumerate the repository's regular, nongenerated, nonvendored files through the normal structure index. Include each symbol classified as a function or method. Exclude paths under a tests, test, spec, specs, or __tests__ directory and files following the standard test filename conventions. The structure index defines the language coverage of the sampling frame.

Within each stratum order the eligible symbols by the raw SHA-256 digest of UTF-8 fields `fogline-availability-v1`, full revision, path, symbol, declaration start line and end line, separated by one NUL byte. Take the first ten without replacement. Every sampled function stays in the denominator. Use the normal one-click mode and its maximum of three candidates, applying the baseline, target-coverage and wrong-answer gates before issuing an exercise. Once issued, run its correct answer in a fresh container. Require the same exact test identity through all four runs.

Report sampled, supported-language, discovered test, generated candidate, baseline pass, coverage pass, issued after wrong-answer rejection, and correct-answer pass counts for each repository. Report declines and candidate failures separately from wrong or correct answers. Equal stratum sizes give each repository equal weight in the sample. All target execution runs with network access disabled in Fogline's local grader.

After issuing an exercise, repeat its wrong answer in a fresh container as well as running its correct answer, so a change between preflight and grading counts against the result.

## First run

The sample contained 50 declarations from 21,152 eligible functions and methods. Of those 50, 47 used Python, JavaScript or TypeScript. Fogline found a candidate test for 26, generated an exercise for 20, and issued one for three. Each of the three independently rejected the wrong answer and accepted the right answer. All three were in the Fogline viewer. The sweep took 122.39 seconds on the same image as the [21 selected exercises](README.md). [All 50 outcomes, including rejection reasons](availability-first.jsonl)

| Repository | Eligible | Sampled | Supported | Test found | Generated | Baseline passed | Target reached | Issued | Wrong rejected | Correct passed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| CodebaseQA | 669 | 10 | 8 | 4 | 4 | 0 | 0 | 0 | 0 | 0 |
| codegraph | 8,189 | 10 | 9 | 5 | 3 | 0 | 0 | 0 | 0 | 0 |
| Graphify | 2,770 | 10 | 10 | 4 | 4 | 0 | 0 | 0 | 0 | 0 |
| Django | 9,385 | 10 | 10 | 7 | 6 | 0 | 0 | 0 | 0 | 0 |
| Fogline viewer | 139 | 10 | 10 | 6 | 3 | 3 | 3 | 3 | 3 | 3 |
| **Total** | **21,152** | **50** | **47** | **26** | **20** | **3** | **3** | **3** | **3** | **3** |

Reproduce with `FOGLINE_DRILL_CORPUS=/absolute/path/to/bench/repos cargo test -p fogline --bin fogline blind_availability -- --ignored --nocapture`. The runner prints one JSON record beginning with `SAMPLE` per sampled declaration. The four repository pins and the viewer revision are in each record.

## Search change

The first run ranked test files by filename and proximity. The next version searched the pinned test blobs for the symbol before selecting up to 48 files to parse. A regression fixture puts its relevant test after 50 unrelated files. On the same 50 declarations and image, candidates appeared for 29 functions and an exercise could be constructed for 22. Three passed the baseline and all three passed the remaining checks. The sweep took 155.61 seconds. [All 50 outcomes after the search change](availability-discovery.jsonl)

## Locked grader on the original sample

The offline image added Graphify and codegraph dependencies and used Django's own app registry, checks and SQLite database setup around the selected pytest test. On the same 50 declarations, 15 had a passing baseline. Eight passed the target and wrong-answer checks and issued an exercise. All eight then accepted the correct answer and rejected the repeated wrong answer in fresh containers. The run took 294.12 seconds. [All 50 outcomes and attempted test selectors](availability-locked.jsonl)

| Repository | Sampled | Supported | Test found | Generated | Baseline passed | Target reached | Issued | Wrong rejected | Correct passed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| CodebaseQA | 10 | 8 | 4 | 4 | 0 | 0 | 0 | 0 | 0 |
| codegraph | 10 | 9 | 6 | 3 | 1 | 0 | 0 | 0 | 0 |
| Graphify | 10 | 10 | 5 | 5 | 5 | 3 | 3 | 3 | 3 |
| Django | 10 | 10 | 8 | 7 | 6 | 2 | 2 | 2 | 2 |
| Fogline viewer | 10 | 10 | 6 | 3 | 3 | 3 | 3 | 3 | 3 |
| **Total** | **50** | **47** | **29** | **22** | **15** | **8** | **8** | **8** | **8** |

Each of the four CodebaseQA functions that generated an exercise encountered a missing dependency during test setup. Its Azure provider tests import `tiktoken` and the OpenAI SDK, and its vector store imports `chromadb`. The suite's shared fixtures also import the FastAPI application. In codegraph, passing a nearby test for a function named `close` did not demonstrate that the test exercised the selected implementation. Graphify's Ruby resolution and Zig extraction tests and Django's composite-primary-key content-type test passed the full checks.

## Held-out follow-up protocol

Before reading any additional functions, reserve ranks 11 through 20 from each stratum's same digest ordering. These 50 declarations are disjoint from the original 50. Use the same deadlines, framework rules, gates, and positive and negative checks. Run this follow-up after the discovery and dependency changes, once per final grader configuration. Include all declines. This follow-up tests how the changes transfer to a second sample.

## Held-out result

Fogline issued six of the 50 held-out exercises. Each repository contributed at least one. All six accepted the original correct answer and rejected the same incorrect answer again in a fresh container. Four issued functions were outside the 21 selected cases. The other two were CodebaseQA's `parse_github_url` and the viewer's `originAt`. Only `parse_github_url` has a test-specific catalog entry. The held-out sweep took 164.15 seconds on image `sha256:e215d4612aae0b12111c31810fdfbbdc284ea77ed1a2f6968b10d104ff57f598`. [All 50 held-out outcomes and attempted selectors](availability-heldout.jsonl)

| Repository | Sampled | Supported | Test found | Generated | Baseline passed | Target reached | Issued | Wrong rejected | Correct passed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| CodebaseQA | 10 | 6 | 3 | 3 | 1 | 1 | 1 | 1 | 1 |
| codegraph | 10 | 9 | 6 | 4 | 1 | 1 | 1 | 1 | 1 |
| Graphify | 10 | 10 | 8 | 6 | 6 | 1 | 1 | 1 | 1 |
| Django | 10 | 10 | 9 | 5 | 5 | 1 | 1 | 1 | 1 |
| Fogline viewer | 10 | 10 | 7 | 3 | 3 | 2 | 2 | 2 | 2 |
| **Total** | **50** | **45** | **33** | **21** | **16** | **6** | **6** | **6** | **6** |

Across both disjoint samples, the locked configuration issued 14 exercises for 100 sampled declarations and correctly graded the specified pair of answers for all 14. Eighty-six sampled declarations did not issue an exercise. Ten held-out declarations reached a passing baseline without verifying the target. Project tests can pass while exercising another implementation or another branch. The target probe prevents those tests from qualifying.

Reproduce the held-out rows with `FOGLINE_DRILL_CORPUS=/absolute/path/to/bench/repos cargo test -p fogline --bin fogline heldout_availability -- --ignored --nocapture`.

## Same-file caller discovery

A later search change also finds tests calling a public wrapper around a private helper. On the original 50, all ranks and frozen Git objects matched the prior replay. The new run still found tests for 29, generated candidates for 22, and issued eight exercises. All eight accepted the correct answer and rejected the wrong control again. Fourteen reached a passing baseline, down from 15. Different candidate tests for codegraph's `close` failed their baselines. The earlier candidate test that passed its baseline had already failed the target probe. Neither search issued that exercise. The run took 255.80 seconds. [All 50 replay rows](availability-wrapper.jsonl)
