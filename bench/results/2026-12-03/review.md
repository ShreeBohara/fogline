# December 3 review dispositions

The independent review examined Fogline, codegraph and Django at `c054102`. The first five fixes were merged with the atlas in [PR 24](https://github.com/ShreeBohara/fogline/pull/24). The table below also covers its remaining code and map findings.

| Code finding | Disposition |
| --- | --- |
| Git filesystem monitor | The common Git command explicitly disables the monitor. An empty setting works with the oldest supported Git. Fixture snapshots cover read-only scan behavior. |
| Shallow boundaries | History excludes boundary snapshot additions. An origin that ends at a missing parent remains unknown. A later observed edit still receives its own attribution. The map reports the limitation. |
| Large edited renames | History and line origins use unlimited rename candidate matching. A regression covers over a thousand edited moves. |
| Optional notes | An unreadable optional Git AI note yields a warning and other usable records remain available. |
| Nested Rust modules | One cursor traversal tracks scope. A nested-module regression covers the former repeated ancestor walk. |
| File report cost | The report projects history and uses blame for one path. The live check compares its line ranges with the reader, including the Django queryset module. [Field results](evidence/README.md) |
| Two score definitions and handwritten contracts | Rust emits the baseline and generates the source and structure types. Both runtimes use common scored examples. Legacy viewer bundles without a stored score can still be read. [Model](../../../docs/evidence-model.md) |
| Oversized UI modules | Components now own navigation, legends and reading suggestions. Separate modules own camera layers, fog, labels and connections. The canvas retains painting and interaction geometry. |
| Full history replay and large bundles | Repeat opens reuse aggregate surviving-line counts at an identical snapshot. The server compresses immutable metadata and the mobile overview defers structure and source. A changed snapshot can still require replay. [Cold and warm measurements](scaling/README.md) |

| Map finding | Disposition |
| --- | --- |
| Unsigned work looked understood | Unsigned history supplies zero evidence by itself. The Fogline maintainer confirmed the corrected viewer baseline. Signed agent origin and evidence of a person’s understanding are displayed separately. [Five repositories](evidence/README.md) |
| Flat grey map, no movement | A score controls the opacity of a soft moving layer over the directory map. Pause and reduced motion retain the evidence encoding. Legend samples use the same renderer as the tiles. |
| Scrolling ended on a rectangle | Scrolling or selecting follows a territory into a directory, a file and its source. Browser tests also cover the way back. |
| Playback shuffled territory | The history controls reserve their space and animate a metric over the pinned tree. |
| Guide suggested empty files | Suggestions use the structure index, display a real declaration with its line and explain the file-level signals. |
| Hard-to-read code | The reader colors lexical tokens, virtualizes source lines and supports wrapping. Source locations remain addressable. |
| Test-heavy maps and cryptic ranges | The map exposes its test-path filter. Range labels preserve distinguishing file and directory endpoints. |
| Switching label ink | A single label treatment spans adjacent territories and both themes. The outline and selection carry navigation meaning. |

## Attribution ideas

Importing an agent’s private session transcripts would need explicit, per-user consent and validated line-to-revision matching. The review’s line-matching experiment produced both missed and false attributions. This implementation uses Git and explicitly supplied records; no transcript collection is needed to fix the unsigned-edit error. Historical dates help describe the age of a line. They supply no observation of who understands it today.

## Product reviews

The first independent reviewers found that wisps within a single folder looked like a second data signal, the score legend did not explain density, and map controls covered small phone territories. The design now gives each tile one score, shows examples at three levels and explains a uniform-zero view.

A later code-blind walkthrough followed an actual codegraph exercise to a passing result. It exposed the missing test input in the initial viewport, the loss of the verified line range on return and ambiguous historic file counts. The prediction now presents the test first, wraps its input, and offers the function as additional context. The map’s return caption identifies the outlined file, the practiced lines and the file’s score. The grade also shows the completed assertion.

A fourth reviewer completed a Django exercise on a phone and a codegraph exercise on desktop. Returning to the phone map left the reading guide over its destination. The locator now dismisses the guide and fits neighboring files when the selected file is already legible. A pass now says **Project test passed**, identifies the asserted behavior and highlights the practiced range. The learner can read the selected function while the local test is being checked.

A browser pixel check also caught a WebKit rendering error. The browser submitted animation frames while the fog texture stayed still. The renderer now moves the canvas drawing context, and the browser suite compares captured pixels during motion and while paused.

The reviewers compared explicit area and proximity encodings, directed first tasks, mobile map panels, source navigation and time-range controls. [GitHub Next’s repository visualization](https://githubnext.com/projects/repo-visualization/) · [Map of GitHub](https://github.com/anvaka/map-of-github) · [Felt’s mobile map](https://help.felt.com/field-app/tour-the-field-app) · [Chrome DevTools navigation](https://developer.chrome.com/blog/devtools-navigate-and-filter)

[Independent grader review](drills/security-review.md) · [Grading and availability](drills/README.md) · [Camera benchmarks](living-fog/README.md)
