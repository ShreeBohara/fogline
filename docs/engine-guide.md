# How a line gets its colour

Open a repository map and pick a file. One layer tells you about additions throughout that file’s history. Another tells you about the lines you could read if you checked out the displayed commit. The distinction matters even for a three-line file.

Suppose the first commit adds `red` and `blue`. A commit with an agent signature inserts `green` between them. A bot then deletes `red` and changes `blue` to `navy`. At the tip, the file reads `green`, then `navy`. The first surviving line traces to the marked commit, the second to the bot. The initial commit still contributes two historical additions. Neither of its lines survives. This example is small enough to work through on paper.

## From a shell command to a snapshot

`main.rs` routes the command. `scan.rs` asks the core library for facts and decides whether to print, write a bundle or serve the viewer. The library returns values and errors. The command owns messages and exit codes.

In Git, a **blob** holds file contents, a **tree** associates names with objects, and a **commit** names a tree and its parent commits. A branch can move while Kenmap runs. `repo.rs` resolves HEAD once and records its full commit ID. Every later operation uses that ID. Editing a working file or switching branches after that point cannot give half the scan a different HEAD.

`git.rs` starts Git as a child process with a controlled environment. For example, a user’s external diff program must never get to produce the scan’s numbers. `files.rs` asks Git to list the pinned tree and compare it with an empty tree. In that comparison every text line is an addition, so a count of additions is the length of the current file. A file missing its final newline still has a final line. A few files say in their opening comment that a tool wrote them. `generated.rs` reads those first lines, and such a file gets the label “generated”: the map hides it at first, and the parsers skip it. The rules are strict, because a wrong label would hide a file that people wrote. A submodule points at another repository. A symlink contains a target path. Neither contributes text lines. A partial clone can be missing objects. Kenmap checks before asking Git for contents, because a lazy download would write into the repository. The repository’s own configuration can also name the program that would make the connection, so `git.rs` forbids every connection too. Git runs inside the scanned folder, where an entry of the `PATH` such as `.` would find a `git` that the folder brought along. `git.rs` drops such entries.

## Two ways to read the past

**Historical additions.** In `history.rs`, Git first lists commits with children before their parents. Kenmap gives groups of non-merge commit IDs to Git worker processes. A Rust thread handles the pipes for each worker. IDs go into Git’s standard input. File changes and counts come back through standard output. A separate short-lived thread feeds the IDs. Git can start writing its answer before it has read all the IDs, so reading and writing concurrently keeps a full pipe from stalling both sides. A process has its own memory. Threads share the Rust program’s memory, so the main thread can collect their results directly after joining them. The parser in `numstat.rs` checks that each response names the expected commits in order. It uses a zero byte as a separator because Git paths can contain spaces, tabs and newlines.

`aggregate.rs` counts the changes and follows detected renames. A merge counts towards the repository’s total commits. This measure skips merge diffs because adding the changes from both parents would double-count work. Historical additions can therefore miss edits made while resolving a merge.

**Surviving lines.** In `origins.rs`, start with a range covering every line of each final text file. Each range remembers its destination in the final file and where to look in an older file. Compare the child’s file to its parent. An insertion shifts the line numbers below it. Unchanged ranges pass to the parent at their old positions. A detected rename changes the path used for that comparison. At a merge, a range can pass back along either branch. A line that no parent supplies receives the child’s commit ID. At the oldest available commit, every remaining range receives that commit’s ID.

The program walks children before parents so a parent receives outstanding ranges from all its children before its turn. It compares each parent edge and handles the requested files together. It stores a small integer per final line pointing into a table of commit IDs. In a shallow clone a root can be the point where the downloaded history stops. Lines that reach such a boundary carry unknown origin attribution. The file reader identifies the boundary, and the overview omits its surviving-line layer for a shallow clone.

**Many readers, one walk.** The walk itself is quick. Asking Git what each commit changed is slow, so `patch.rs` lets several Git processes do it at the same time. It cuts the list of commits into runs of neighbours, and each worker thread reads one run, then takes the next. The walk still needs the changes in order. Workers therefore finish ahead of it, and their results have to wait somewhere. `handover.rs` is that waiting room, and it has a fixed size: 32 MB of changes, which take two to three times that in memory. A worker asks for room before it stores a file or a hunk (one changed block of lines). If there is none, it waits. It then stops reading from Git, the pipe fills up, and Git waits too. One item never waits for room: the one the walk needs next. Runs are handed out in order, so there is always a worker that can bring it, and the program cannot lock up.

**One entry per day.** `origins.rs` numbers every commit, newest first. Most of those commits own no line any more, and `land.json` must not say which commit a line came from. So `land::trace` in `land.rs` gives new numbers. It keeps the commits that still own a line, reduces each to a day and a class, sorts these pairs and drops repeats. A line then points to its pair. Two neighbouring lines from two commits of the same day and class become one span. The file gets smaller, and no longer shows when somebody was working. [The file](specs/land.md)

**Keeping the result.** Tracing takes seconds, so `line_cache.rs` keeps one result per checkout in the user's cache folder. Beside it stands a key: a SHA-256 hash of everything that decides the answer. That is the format's version, Kenmap's version and build, Git's version, the commit at HEAD, each file's path, content ID and line count, each commit's ID, class and date, and the Git settings that change a diff. If anything differs, the key differs, and the lines are traced again. The outline of the text is never kept, because it is made from the source. Shallow and partial clones are always traced again.

**From IDs to counts.** `signatures.rs` lists known agent and bot marks. `attribution.rs` checks commit metadata for them. An agent mark wins if both kinds appear. `surviving.rs` looks up each origin commit’s class and counts the lines in each file. The wording is deliberately “agent-attributed”. A person may have typed a line in a marked commit. Unsigned means Kenmap found no matching agent or bot mark. It says nothing about cryptographic signatures or whether the author understood the line.

## From counts to pixels

`bundle.rs` makes a manifest, file columns and a monthly timeline. Row indices connect the columns. A file’s path, line count and agent-attributed count all sit at the same index. Subtract the agent-attributed and bot counts from its text line count to get unsigned lines. Binary or empty files have no percentage. In a static bundle, an absent pair means the scan did not supply a surviving-line measurement.

Fixed field order, stable file and month order, and integer counts make these files reproducible. Workers may finish in any order. The scanner joins their answers in the order the batches were assigned. The manifest hashes the actual output bytes so the viewer can detect mixed files. `run.json` separately records the machine and elapsed time, which change between runs.

For an export, `out.rs` checks the destination, stages the complete output beside it, then publishes the folder. For a live map, `viewer.rs` serves the initial data from memory on a private loopback URL. The browser can draw while it waits for a separate request for the current-line counts. The server computes the counts once and shares them across readers of the same snapshot. If every reachable commit has the same class, it can count current lines directly from the inventory. Otherwise it runs the shared history trace. Either way, a request for source resolves each line to its individual origin commit.

## From evidence to fog

Follow one file. A parser reads its pinned blob and reports symbol ranges and possible local imports. For a file imported by three paths, those incoming edges supply a centrality count of three. An import that cannot be resolved contributes no edge. The scan executes no repository code.

During the history scan, the engine remembers the last qualifying replacement edit and review for each file, following renames. Direct statements about specific current lines come from local Git AI notes and an optional Agent Trace. `timeline.regions` carries the resulting counts and dates. A later parser response can add import counts without delaying the first picture.

The viewer gives direct human coverage full weight, then takes the stronger of the edit and review proxies for the rest. A year-old dated signal carries half its original weight. Darker hatching draws attention to weak evidence. Frequent changes and many importing files move a region higher in the guide. A user can open the file and inspect the dates, line counts and parsed dependencies behind that judgment. [Weights and worked examples](evidence-model.md) · [Parser coverage](specs/structure.md)

## Where errors go

Most Rust steps return `Result`, either a value or an error. The `?` after a call means “use its value if it worked, otherwise return the error to my caller”. A missing object, an unexpected response from Git or an incomplete set of line origins cannot silently become a zero. The command reports the failure on standard error and uses an exit code. A failed disk scan leaves the destination without a partial bundle. If only the late trace fails on a live map, the initial layers remain usable and the viewer reports the missing result.

## Practise the walkthrough

Cover the answers and draw the path from one final line back to a commit, then forward to a pixel. For the maintainer’s G3 gate, also review each Rust change and explain process boundaries, error propagation and determinism without notes. [Gate criteria](specs/phase-1.md#10-experiments-and-the-engine-language-gate)

| Question | Check your answer |
|---|---|
| After the bot’s commit in the opening example, what fraction of current lines is agent-attributed? What if the bot also deletes green? | One of two. After deleting green, zero of one. The marked commit still appears in history. |
| A branch moved after the file list was read. Which tree do the workers read? | The tree at the original commit ID. The branch name is display information. |
| Which side of the pipe calculates the differences? | The Git child process. The Rust side sends IDs, reads results, checks their shape and aggregates them. |
| Two workers finish in reverse order. Why does the same file have the same checksum? | Commit batches are collected in their assigned order. File rows are sorted, and serialization uses fixed fields and integers. |
| A worker is far ahead of the walk and the waiting room is full. What happens? | It stops reading, and Git waits behind the full pipe. The worker with the next edge never waits, so the walk goes on and makes room. |
| Two commits of the same day and class each own a line. What does `land.json` show? | One entry for both. It has no commit IDs and no times of day. |
| A merge keeps a line that exists only on the second parent. Where should tracing continue? | On the second parent. If the merge introduces a line found in neither parent, the merge gets credit. |
| Git exits successfully but a response is truncated. Who detects it? | The parser checks record boundaries and expected structure. An error travels back through the library and the command reports it. |
| Why compare commit IDs against blame before checking agent percentages? | Two distinct commits can both be unsigned. Equal percentages could hide incorrect origins. |
| What can a published bundle reveal about a person who wrote a line? | A default export shows aggregate evidence and attribution. Opting into source adds origin commits and a file-local author number for each line range. Neither output prints contributor names or addresses. |

## Looking up one file

From the repository root, run `kenmap who src/example.rs` with a tracked text path in place of the example. The JSON groups consecutive lines that have the same origin and attribution. You can see which commit last changed them even when a more specific local record identifies human, agent or mixed work.

Think of a rename from `old.rs` to `new.rs`, followed by an insertion at the top. Looking up today’s line 8 in an old record for line 8 could credit the wrong work. The file query asks Git’s incremental blame for each range’s historical path and offset. It projects the inventory and history onto the selected literal path. A rename or ambiguous path encoding falls back to full history for the aggregate metrics. It might find that today’s line 8 was line 7 of `old.rs` at the origin commit. It reads the record at that coordinate. A separate lookup checks whether there is an explicit statement for line 8 at the scanned commit. Without either, the commit’s signature supplies the estimate.

Ownership counts how many of the surviving lines share a commit-author address. Two addresses can belong to one person. A shared address can stand for several. The report exposes the counts without the addresses. Co-change asks which paths were changed together, and age uses the earliest observed change under today’s path spelling. A file renamed yesterday can therefore show a short age while its lines have much older origins.
