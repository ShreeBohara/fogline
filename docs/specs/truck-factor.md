# Phase 3 — Comparing truck factor estimates

**Status, 2026-12-03.** Proposed implementation and validation protocol. Both estimators are unimplemented in Fogline. The historical values below are published targets and remain unreproduced here. [Phase 3 plan](../plan.md#phase-3--evidence-model-cli-report-first-study)

## Classic estimate

Use the authors’ ICPC v1.1 calculator at `df47942f250c7fb9d53116f2b85606da2e79e7b4` as the reference. Its input is a pinned tree, the source files retained by its Linguist and project-specific exclusions, their rename-followed histories and the project’s alias mappings. Record each input version. Count each eligible file equally. For parity, the denominator is the number of retained files with observed history, including files without a qualifying author. Report separately how many files lack history. [Paper, §§III–IV](https://arxiv.org/pdf/1604.06766) · [ICPC release](https://github.com/aserg-ufmg/Truck-Factor/releases/tag/v1.1)

1. For each contributor who touched file `f`, compute `D = 3.293 + 1.098 × FA + 0.164 × DL − 0.321 × ln(1 + AC)`. In v1.1, `FA` is one when the contributor added the file, including a distinct contributor who re-added the path. `DL` counts their modifications and rename deliveries. `AC` counts other contributors’ deliveries. An addition earns creation credit separately. The port needs Git’s actual change status. An insertion-only edit and file creation can have identical line counts. [Authorship calculation](https://github.com/aserg-ufmg/Truck-Factor/blob/v1.1/gittruckfactor/src/aserg/gtf/task/DOACalculator.java) · [Fogline history input](../../crates/fogline-core/src/history.rs)
2. Divide `D` by the maximum `D` among contributors to `f`. A contributor qualifies when the result is strictly greater than 0.75 and their absolute `D` is at least 3.293. The **released code** waives the absolute floor for an add-author, including a re-add. The paper describes the absolute floor without this exception. Use the released behavior for the comparison. [Reference predicate](https://github.com/aserg-ufmg/Truck-Factor/blob/v1.1/gittruckfactor/src/aserg/gtf/model/authorship/AuthorshipInfo.java) · [Default thresholds](https://github.com/aserg-ufmg/Truck-Factor/blob/v1.1/gittruckfactor/config.properties)
3. Count the union of files with at least one remaining qualified contributor. While twice that count is at least the denominator and contributors remain, remove the contributor with the most qualified files. Shared files stay covered until their last qualifying contributor has been removed. Return the number removed. The contributor ranking uses their original number of qualified files throughout. An exact 50% requires another removal. Return unavailable for an empty denominator. [Reference removal loop](https://github.com/aserg-ufmg/Truck-Factor/blob/v1.1/gittruckfactor/src/aserg/gtf/truckfactor/GreedyTruckFactor.java)

V1.1 takes the first encountered contributor in a tie and iterates a Java hash map. Fogline should assign private, scan-local ordinals by first encounter in a specified traversal, then break ties by ascending ordinal. Visit parents before children. Among available commits choose the lowest commit ID, visit the commit author first, then reviewers in trailer order. When aliases merge, retain the earliest ordinal. Run the opposite ordinal order as a sensitivity check and report both estimates when they differ. Other tie orders can produce different results. Later upstream code selects by number of changes on a file-count tie and removes contributors with less than 10% of the leading contributor’s file count after the greedy calculation. Those changes can alter the reported number. [Later calculator](https://github.com/aserg-ufmg/Truck-Factor/blob/614600ed6b36bb8f452bc6eab7c9b95320f5d7be/gittruckfactor/src/aserg/gtf/truckfactor/PrunedGreedyTruckFactor.java) · [Later defaults](https://github.com/aserg-ufmg/Truck-Factor/blob/614600ed6b36bb8f452bc6eab7c9b95320f5d7be/gittruckfactor/config.properties)

## Historical comparison

Preselect three projects covering small and larger published estimates. All three appear in the later reconstruction archive. [Original project results](https://aserg-ufmg.github.io/Truck-Factor/) · [Original paper, Table II](https://arxiv.org/pdf/1604.06766#page=6) · [Reconstruction dataset](https://zenodo.org/records/15223467)

| Project | Published classic estimate | Archive member under `dataset/output/` |
| --- | ---: | --- |
| Less.js | 1 | `less-less.js.json` |
| Netty | 2 | `netty-netty.json` |
| Salt | 11 | `saltstack-salt.json` |

The original team published results without archiving the exact repository snapshots. A later study reconstructed activities through the dates of the survey issues for 26 of the original projects. A survey date is a proxy for the earlier scan date. Before running either estimator, record the archive checksum, each cutoff, the reconstructed commit and tree IDs, the alias and source filters, and any unavailable inputs. An unknown original SHA stays unknown. [Reconstruction method, §III.B](https://doi.org/10.1109/ASE63991.2025.00318)

Run the original calculator and the Rust port on the same frozen histories. Capture aggregate counts of eligible files, files with qualifying contributors, and files covered after each removal. Report **reference vs. port** and **port vs. published value** separately for every preselected project, including mismatches. A matching factor on a different tree is agreement on a reconstruction. Keep Git extraction read-only and hold identity matching in memory. The original shell script changes repository configuration and writes commit logs into its input checkout. Use a read-only adapter for comparison and publish only aggregate results. [Reference extraction script](https://github.com/aserg-ufmg/Truck-Factor/blob/v1.1/gittruckfactor/scripts/commit_log_script.sh)

## Evidence-adjusted estimate

The question is how many contributors must be removed in the specified order before less than half of the recorded, individually attributable engagement remains. Use the same eligible file set as classic for side-by-side reports. Unknown identity, missing surviving origins and class-only human ranges cannot be assigned to an individual. Count unavailable files separately and report class-only human lines alongside the estimate. The existing map discards cross-file contributor IDs and exposes its review signal as a date. Compute this estimate locally before discarding identities. [Map evidence model](../evidence-model.md) · [Review validation](../../crates/fogline-core/src/evidence.rs) · [Record classes](../../crates/fogline-core/src/records.rs)

For contributor `i` and file `f`, use the latest qualifying unsigned replacement edit by `i` and the latest qualifying independent review naming `i`. Apply the map’s date eligibility, pinned clock, default half-life, surviving unsigned share and explicit-record caps. For `h` the explicit human fraction and `a` the explicit agent fraction, let `u` be the unsigned fraction of surviving lines. Exclude empty files. When `h = 1`, the individually attributable proxy weight is zero. Otherwise compute

```text
decay(t) = 2^(-age_days(t) / 365) for an eligible date, otherwise 0
edit     = 0.45 × decay(edit_date[i,f]) × min(u, 1 - a/(1-h))
review   = 0.35 × decay(review_date[i,f])
w[i,f]   = (1-h) × max(edit, review)
```

The file-wide unsigned fraction scales the edit proxy. It cannot identify which lines an editor touched. A review belongs to the distinct reviewer who qualified under the trailer rules. Count a file once using the largest weight among remaining contributors, or zero when none remains. Start with total weight `W₀` summed over files. Rank contributors by descending sum of their original `w[i,f]`, using the classic tie rule. Remove them in order, recalculating the file maxima after each removal, until remaining weight falls strictly below `W₀/2`. Report the number removed, initial weight, eligible and positively weighted file counts, and counts by signal. When `W₀ = 0`, return “insufficient attributable evidence.”

The classic denominator is eligible files. The adjusted denominator is the initial mass of attributable evidence, which can be concentrated in a few files in a much larger repository. A small set of stale proxies can yield the same count as a large set of recent signals. Keep both denominators visible. Neither count establishes who understands the code. Verify with fixtures for overlapping contributors, exact half coverage, threshold equality, ties, re-addition, dated reviews, explicit AI caps and zero initial weight before running the historical comparison.
