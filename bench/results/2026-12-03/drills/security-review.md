# Local grader security review

Independent review of the December 3 working tree on `codex/living-fog`, including the uncommitted grader changes. The Linux container fixtures used the installed image `sha256:e215d4612aae0b12111c31810fdfbbdc284ea77ed1a2f6968b10d104ff57f598` on Docker Desktop.

| Boundary | Observed result |
| --- | --- |
| HTTP authorization | The live map fixture received 405 for GET and OPTIONS on the start endpoint, 403 for missing, foreign and null origins, 400 for a same-origin request with an invalid body, and 404 outside the capability URL. The header unit test also rejected a wrong port, missing required headers and duplicate origins. |
| Container and checkout | The production sandbox ran the fixture as UID 65534 with zero effective capabilities, no new privileges, a read-only root, only loopback active and no IPv4 route. Git metadata, the Docker socket and an untracked fixture file were absent inside. A test wrote a scratch file. The host checkout's full path-and-byte snapshot, including its Git directory, matched afterward. |
| Grading | The Jest fixture selected one case from two suites sharing a leaf title. Baseline and correct answer passed. The target probe and wrong answer failed. The syntax fixture also excluded an unrelated assertion. The service and both measurement paths now require a failed probe, one failure, zero passes, the marker and the baseline case identity. |
| Receipts | Both integration tests passed. An ancestor receipt carried forward after a README-only commit. A changed source blob, changed test blob or observation on a future revision gave zero credit. Legacy receipts remained usable at their recorded revision. The fixture snapshots matched before and after the reads. |
| Static export | In a separate `makeFixture` checkout, a synthetic private receipt changed the local file report from zero verified lines to one. All eight static files omitted its unique marker. The exported directory had no drill or proofs route. Deterministic bundle JSON was byte-identical before and after adding the receipt. |

The Rust host selects the test and edit. The browser submits file and line numbers or ordinals for an existing session. One grading job runs per server. Mutations accept at most 4 KiB of JSON within three seconds. Grading streams regular pinned Git blobs from anonymous host storage into fresh tmpfs. Project tests receive no host mounts. Docker applies CPU, memory and process limits, disables external networking and runs the local image by content ID. [HTTP handling](../../../../crates/fogline/src/viewer/drill.rs) · [Snapshot](../../../../crates/fogline/src/drill/snapshot.rs) · [Runner](../../../../crates/fogline/src/drill/runner.rs)

The review found three discrepancies. The availability sample now uses the production reachability predicate. Receipt ancestry checks explicitly disable Git transport, including on older Git versions. The HTTP smoke test now checks compressed wire length separately from decoded bytes. The corrected smoke passed with default content negotiation. [Probe predicate](../../../../crates/fogline/src/drill/runner.rs) · [Receipt reads](../../../../crates/fogline/src/drill/receipts.rs) · [HTTP smoke](../../../../scripts/map-smoke.mjs)

The receipt describes one behavior observed by the selected project test. Its highlighted range spans the function, including branches the test may never execute. Historical reuse matches the source and test blobs. A dependency or configuration change can affect that behavior without changing either blob. The learner controls the local image and receipt store, and project code runs alongside its own test framework. Docker subprocesses have deadlines. Reading local Git objects and preparing the snapshot can add time beyond the grading budget. [Trust boundary](../../../../docs/adr/0008-local-test-grading.md)

## Independent follow-up on private history

A second reviewer checked stored assertions and test-to-function coverage after the first audit. They found that trailing whitespace could evade the 64 KiB receipt read limit, and that the documented 2 KiB assertion bound applied on write but not on read. The reader now checks both sizes. Publishing the same session again also checks the immutable fields before accepting the existing record.

A new contract compares every file of a scan bundle, a source-free export and a source-inclusive export with empty and populated practice state. After excluding the scan clock fields, all three comparisons were identical. On Unix, the writer syncs the containing directory after the no-clobber publish. The contract covers process restarts. Recovery from actual hardware power loss was not tested.

## Repeat the fixtures

```sh
cargo test -p fogline --bin fogline only_the_exact_origin_and_json_request_can_start_a_grade
cargo test -p fogline-core --lib distinguishes_duplicate_titles_and_drops_unrelated_assertions
cargo test -p fogline --test reviews
cargo test -p fogline --bin fogline container_reports_its_isolation_and_preserves_the_checkout -- --ignored
cargo test -p fogline --bin fogline real_jest_grading -- --ignored
cargo build -p fogline && node scripts/map-smoke.mjs target/debug/fogline
```
