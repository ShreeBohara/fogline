# ADR-0009 · Local review dates from passed exercises

Proposed · 2026-12-03

A passing exercise supplies a dated observation about one function. Scheduling another practice needs previous observations. An overwritten “latest pass” cannot distinguish a first encounter from successful recall on several days.

## Decision

Each successful grading session writes one receipt in the existing private state directory outside the scanned repository. The session ID determines its filename. The writer flushes a temporary file beside the destination and publishes it atomically without replacing an existing event. A retry preserves the first timestamp. Concurrent passes in separate processes can both survive. The receipt doubles as the review event, so scheduling adds no second database or log. Existing receipts without session IDs contribute their recorded timestamps without migration.

A receipt names its repository, revision, source and test blob IDs, symbol, and inclusive line range. The repository is identified by the first commit of its main line, its first-parent root, not by its folder. At any revision of that repository, Fogline counts practice when the same paths still hold both identical blobs: the pass describes exactly those files. A squash merge, an amended commit, a linked worktree or another clone therefore keeps practice. Until 2026-12-19 practice was kept per folder and passed only to descendant revisions, which lost it in all four cases. Changing either file requires new practice. A documentation-only commit preserves a learner’s practice and review date.

A receipt that names another repository never counts, even where the files are identical. Rewriting the first commit itself, by amending a repository's only commit for example, gives the repository a new identity, and practice recorded under the old one no longer counts. When the receipt or the checkout cannot name its repository, the identical files decide alone. The last part of this section says when that is.

For each function, replay the distinct UTC dates of successful tests in order, once per day across exercise types. A function and a nested function remain separate cards. For the file’s evidence score their overlapping lines are counted once. The pinned Rust FSRS implementation uses its default parameters, a target retention of 0.9 and the elapsed number of UTC days between observations. Round the returned interval to the nearest day with a minimum of one day. [FSRS implementation](https://github.com/open-spaced-repetition/fsrs-rs) · [Scheduler](../../crates/fogline/src/drill/schedule.rs)

A passing test maps to the FSRS **Good** rating. It establishes that the submitted answer satisfied the project’s test. It cannot supply the learner’s private sense of difficulty or distinguish unaided work from a hint. A failed verdict records nothing and uses the function's one graded answer for that UTC day, so a guess cannot be retried until the next day. An infrastructure error produces no rating and leaves the day's answer unused, and so does stopping Fogline before the verdict, with Ctrl-C or otherwise: the day's claim is a file locked while the answer is graded, and it is marked only when the test gives a verdict. The claim is filed under the function's path, name and code and under no repository, so the limit holds in every checkout, shallow clones included. It is kept per state directory and by the computer's clock. It stops an honest learner from guessing again; a new state directory, a changed clock or a deleted claim gives a fresh answer, so it does not stop someone who cheats on purpose. Same-day passes remain individual receipts while the scheduler treats them as one recall observation. The retention setting is a scheduling target. It is uncalibrated for software-comprehension exercises.

### When the repository is not known

A **shallow clone** (`git clone --depth 1`) does not hold the first commit. Git shows the oldest commit it has as the first one, and only the network could tell the real one. At first Fogline took that oldest commit for the repository's identity. Practice from a full clone was missing in a shallow one, and `git fetch --unshallow` lost the practice recorded before it. Both also gave a second graded answer on the same day. Now all practice on identical files counts in a shallow clone, and a receipt written there names no repository, so it counts in other clones too. A shallow repository that still holds its whole main line knows its first commit and is treated like a full one.

**Older receipts**, written before receipts named the first commit, name no repository either. Until 2026-12-19 they were also filed by the checkout's folder. They count from every folder, including those of worktrees that no longer exist, and are read without migration. The very first ones, without a test blob, do not say which version of the test they passed, so they count only at their exact revision.

This has two costs:

- In these two cases practice also counts in a separate repository with byte-identical source and test files at the same paths, such as a copy of the project. It is still the code and the test that the learner passed.
- The daily limit reaches further, because its claim names no repository in any clone. Every repository with the same function at the same path shares the day's answer, even where the practice itself does not count: a second project from the same template, for example, or a repository whose only commit was amended. After an answer in one, the learner waits until the next UTC day to practise that function in the other. Nothing there shows the first answer, so the refusal names another copy of the code as a possible reason. Filing the claim by repository would need a second rule for clones that cannot name theirs.

To find all of this practice, Fogline looks into the folder of every checkout in its state directory. Whatever this user cannot read there, such as a folder or a single record left behind by a run with `sudo`, is skipped and hides nothing else. In this checkout's own folder it is reported as an error instead, so that practice never vanishes without a word. A receipt whose paths lead out of the repository is skipped in every folder, because Git stops with an error on such a path.

The other ways to treat a shallow clone are worse:

- Refusing to record practice, or keeping it per folder with a notice, takes practice away because of how the project was downloaded.
- Asking the remote needs the network, and fetching the history writes into the scanned repository.
- The remote's address differs between SSH and HTTPS, and receipts do not hold it. Git itself offers no repository ID: on 2026-12-21 `git repo info` reported the layout and formats of a repository, and nothing its clones share.
- Letting identical files decide everywhere would be simpler. Practice would then carry into copies that Fogline knows to be other repositories.

## Verification

The concurrent writer test starts eight writers for four sessions, checks all published receipts and verifies that same-day repeats leave the next date unchanged. Its serialized example receipt is 408 bytes. Receipt size depends on the paths, test selector and symbol. The queue derives dates on demand and writes nothing.

```sh
cargo test -p fogline --bin fogline concurrent_and_repeated_passes -- --nocapture
cargo test -p fogline --test reviews
cargo test -p fogline --test practice
```

The third runs the command line against a stand-in for Docker: a wrong answer uses the day, a new process still refuses, Ctrl-C during grading leaves the day's answer unused, and practice passed in a linked worktree counts in the main checkout. It also takes practice from a full clone to a shallow one, from a shallow clone to a full one and through `git fetch --unshallow`, and checks that a wrong answer uses the day in all of them. In another checkout's folder, a record, a revision or the whole folder that cannot be opened hides nothing else. A record that cannot be opened in the checkout's own folder is reported. A separate repository with the same function shares the day's answer and not the practice, and its refusal says so.

The second test uses the old receipt format and compares the CLI’s result to successive calls to the official model. It checks both queue modes, overlapping passes, changed blobs, out-of-bounds coordinates, and the byte snapshot of the scanned repository before and after reading. Old receipts from a deleted worktree and from another clone count where both files are identical, and not after either file changes. A receipt with a path outside the repository hides no other.

`fogline reviews --repo DIR` lists functions due on or before today. `--all` also includes future reviews. `--json` includes the scanned revision, the UTC date and the scheduler. The CLI and the live viewer show the next UTC review date immediately after a verified pass. Static exports leave private receipts on the learner’s machine.
