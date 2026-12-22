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

## Run conditions

The sample used the wrapper-aware generator and compressed snapshot transport in commit `ff256a8861fdb97d8f0797ec452f299314d70c67` and grader image `sha256:e215d4612aae0b12111c31810fdfbbdc284ea77ed1a2f6968b10d104ff57f598`. Later constructor-specific discovery was outside this run.

Rounds 1–9 completed before the local Docker daemon became unavailable. They sampled 450 declarations and issued 46 exercises. All 46 independently passed the correct answer and rejected the wrong control. The first 485 declarations produced 50 issued exercises and all 50 distinguished the specified answer pair. Declaration 486 was the first to report a grader infrastructure error. Docker Desktop logged a disk-space error, then its local socket timed out and returned HTTP 500. Infrastructure errors stay in the original [per-declaration record](reliability-extended.jsonl).

## Original result

The original run stopped at the preregistered limit of 550 sampled declarations after 3,513.30 seconds. It issued **54 exercises for 550 declarations** (9.8%), below the target of 60 newly issued exercises. Each of the 54 accepted the canonical correct answer and rejected the specified wrong control in fresh containers. These exercises used 49 distinct project tests. Twenty-nine asked the learner to order statements and 25 asked them to predict a result. This comparison measures the two specified answers for each issued exercise. [All 550 rows, including declines and failures](reliability-extended.jsonl)

| Repository | Sampled | Supported | Test found | Generated | Baseline passed | Target reached | Issued | Fresh wrong rejected | Fresh correct passed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| CodebaseQA | 110 | 88 | 39 | 29 | 0 | 0 | 0 | 0 | 0 |
| codegraph | 110 | 92 | 58 | 43 | 24 | 8 | 7 | 7 | 7 |
| Graphify | 110 | 110 | 84 | 75 | 52 | 31 | 21 | 21 | 21 |
| Django | 110 | 110 | 104 | 62 | 51 | 18 | 15 | 15 | 15 |
| Fogline viewer | 110 | 110 | 42 | 29 | 23 | 15 | 11 | 11 | 11 |
| **Total** | **550** | **510** | **327** | **238** | **150** | **72** | **54** | **54** | **54** |

Twenty-one declarations reported at least one grader infrastructure error, between ordinals 486 and 526. The daemon recovered before the original run finished. On the first nine unaffected rounds, CodebaseQA recorded 43 candidate baselines with missing offline dependencies and four with collection or setup errors. No CodebaseQA exercise qualified in this run. Across the 150 declarations with at least one passing baseline, only 72 demonstrated target execution. In 18 of those, no candidate passed the subsequent wrong-control gate before the search ended.

The preceding two disjoint groups reported eight issued exercises from 50 declarations and six from 50. All 14 passed the same fresh grading checks, giving 68 distinct issued functions across the three original groups. The first 100 used the earlier discovery implementation. [Earlier protocols and complete results](availability.md)

## Recovery protocol

Before the daemon recovered, reserve all 100 declarations from rounds 10 and 11 for a separate replay. Keep their original order, including rows that had already succeeded and rows with no candidate. Retain the original 550 rows. Compare the replay with the original last 100 by repository, Git revision, within-repository rank, path, symbol and source extent.

To reproduce the replay, use a disposable checkout at `ff256a8861fdb97d8f0797ec452f299314d70c67`. In `crates/fogline/src/drill/availability.rs`, change the extended sampler's single round range from `0..11` to `9..11` and run the command above with the same five revisions, grader image and time limit. The local replay executable was built from that one-line change. Its SHA-256 was `fe24a9ee6ebf00c7043fc9292bcff3890d59d4f81b09a24d136021235b854b73`.

## Recovery result

The replay finished in 377.08 seconds. All 100 declaration identities matched the two original rounds, and the grader reported no infrastructure errors. All eight previously issued exercises qualified again under the same executed test identities. Six additional exercises qualified, four in the viewer and two in Graphify. All 14 accepted the correct answer and rejected the repeated wrong control in fresh containers. [All 100 replay rows](reliability-recovery.jsonl)

| Measurement | Sampled | Supported | Test found | Generated | Baseline passed | Target reached | Issued | Fresh wrong rejected | Fresh correct passed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Original rounds 10–11 | 100 | 92 | 56 | 41 | 14 | 10 | 8 | 8 | 8 |
| Replay of rounds 10–11 | 100 | 92 | 56 | 41 | 26 | 17 | 14 | 14 | 14 |
| Original rounds 1–9 plus replay of 10–11 | **550** | **510** | **327** | **238** | **162** | **79** | **60** | **60** | **60** |

Combining the first 450 unaffected declarations with the 100 replayed declarations gives **60 issued functions out of 550** (10.9%). All 60 distinguished the specified pair of answers. They used 53 distinct project tests for 34 statement-ordering and 26 prediction exercises. CodebaseQA contributed zero, codegraph seven, Graphify 23, Django 15 and the viewer 15. The other 490 functions received no exercise. This sample gives equal weight to the five frozen repositories and covers default selection. [Original rows](reliability-extended.jsonl) · [Replay rows](reliability-recovery.jsonl)

The Phase 5 plan also sets a target for candidates before they are offered to a learner. Of 238 declarations that produced a candidate, 60 (25.2%) had one pass live validation after recovery. This is a per-declaration measure of candidate validation. The learner-facing correct/wrong check succeeded for all 60 issued exercises.

The five CodebaseQA component functions that generated candidates were also checked against the project’s exact DOM configuration and locked dependencies. All four distinct tests could then pass their baselines, but none of the five yielded a validated exercise. The larger diagnostic images were discarded. [Component test findings](codebaseqa-dom.md)
