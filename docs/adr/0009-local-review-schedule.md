# ADR-0009 · Local review dates from passed exercises

Proposed · 2026-12-03

A passing exercise supplies a dated observation about one function. Scheduling another practice needs previous observations. An overwritten “latest pass” cannot distinguish a first encounter from successful recall on several days.

## Decision

Each successful grading session writes one receipt in the existing private state directory outside the scanned repository. The session ID determines its filename. The writer flushes a temporary file beside the destination and publishes it atomically without replacing an existing event. A retry preserves the first timestamp. Concurrent passes in separate processes can both survive. The receipt doubles as the review event, so scheduling adds no second database or log. Existing receipts without session IDs contribute their recorded timestamps without migration.

A receipt names the original checkout, revision, source and test blob IDs, symbol, and inclusive line range. When this checkout moves to a descendant revision, Fogline carries practice forward when the same paths still hold both identical blobs. Changing either file requires new practice. Visiting an ancestor never imports a future pass. Earlier receipt formats without a test blob contribute at their exact revision. A documentation-only commit therefore preserves a learner’s practice and review date.

For each function, replay the distinct UTC dates of successful tests in order, once per day across exercise types. A function and a nested function remain separate cards. For the file’s evidence score their overlapping lines are counted once. The pinned Rust FSRS implementation uses its default parameters, a target retention of 0.9 and the elapsed number of UTC days between observations. Round the returned interval to the nearest day with a minimum of one day. [FSRS implementation](https://github.com/open-spaced-repetition/fsrs-rs) · [Scheduler](../../crates/fogline/src/drill/schedule.rs)

A passing test maps to the FSRS **Good** rating. It establishes that the submitted answer satisfied the project’s test. It cannot supply the learner’s private sense of difficulty or distinguish unaided work from a hint. Retrying within a session, failing an attempted answer and an infrastructure error produce no additional rating. Same-day passes remain individual receipts while the scheduler treats them as one recall observation. The retention setting is a scheduling target. It is uncalibrated for software-comprehension exercises.

## Verification

The concurrent writer test starts eight writers for four sessions, checks all published receipts and verifies that same-day repeats leave the next date unchanged. Its serialized example receipt is 408 bytes. Receipt size depends on the paths, test selector and symbol. The queue derives dates on demand and writes nothing.

```sh
cargo test -p fogline --bin fogline concurrent_and_repeated_passes -- --nocapture
cargo test -p fogline --test reviews
```

The second test uses the old receipt format and compares the CLI’s result to successive calls to the official model. It checks both queue modes, overlapping passes, changed blobs, out-of-bounds coordinates, and the byte snapshot of the scanned repository before and after reading.

`fogline reviews --repo DIR` lists functions due on or before today. `--all` also includes future reviews. `--json` includes the scanned revision, the UTC date and the scheduler. The CLI and the live viewer show the next UTC review date immediately after a verified pass. Static exports leave private receipts on the learner’s machine.
