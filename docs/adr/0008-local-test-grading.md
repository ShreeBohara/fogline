# ADR 0008. Run exercises in a local, offline container

Proposed on 2026-12-03.

A checkout may contain arbitrary project tests, setup hooks and local changes. The reader and the terminal need the same answer to “did this test pass?” A static gallery also needs to be safe to share.

The service pins the revision, reads regular blobs with Git, frames them in an anonymous temporary file and streams them through the local Docker socket. The host selects the test runner, test and candidate edits. A browser supplies a file and line or an ordinal answer for an existing session. Each baseline, coverage check, control and grade gets a fresh container. The runner reconstructs its files on tmpfs and reports the outcome of the selected project test. The Docker process receives explicit limits and an already-installed image by digest. A cold installation is an explicit terminal command. Each preflight that qualifies a test can add a private test-to-function edge at this exact revision. A coverage edge supplies no evidence of learner practice. After a successful prediction, a private receipt can include up to 2 KiB of the assertion that ran and its test location. The viewer uses it to explain the practiced range.

The key boundaries are the loopback address, exact host and origin, a per-server random URL, a custom header on JSON mutations, a non-root container with external networking disabled, and filesystem isolation. The loopback service serializes exercise jobs. A missing runtime, ungraded answer or resource limit leaves evidence untouched. Receipts stay outside the checkout. Public exports contain no learner receipts or execution route.

A host worktree would let project code access the learner’s files and network. Running remotely would send source and introduce hosting costs. Reconstructing an expected answer from an LLM or comparing answer strings would lose the project's own behavior as the grading criterion. The local container costs a one-time installation and can only execute projects supported by the installed dependencies.

The learner trusts their local Docker installation, the grading runtime and the meaning of the project test. A project can write a tautological test, and local receipts belong to the user who can edit local files. The feature supports private practice. A pass supplies no credential about an individual.

The bench includes the four-stage validation of real exercise types, a live browser and CLI restart journey, negative HTTP authorization checks and a container configuration test. [Exercise measurements](../../bench/results/2026-12-03/drills/README.md) · [Specification](../specs/phase-5.md)
