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

A fifth reviewer used Django on a phone and codegraph on desktop. Lighter patches in the fully fogged view looked like scored differences. Returning from practice also labeled the whole range as verified. The map now states a uniform score above the terrain, keeps opacity constant within a tile, and labels the outline with the practiced range and actual file score. The moving tint still makes the air visible. [OpenStreetMap](https://www.openstreetmap.org/) · [Can I use](https://caniuse.com/css-grid)

The sixth reviewer saw overlapping names and counts in two narrow phone ranges. The renderer now measures both label rows before painting counts. The range toolbar keeps its file count in a separate space from its motion control. The reviewer also found that the Evidence tab overstated what a prediction established. It now displays the practiced source range, named project test and, for a new prediction receipt, the actual passing assertion. The case stays visible after restarting the server.

The seventh reviewer passed an exercise, then lost its location in the repository overview. A checkmark now follows practiced lines through parent folders and file ranges. Selecting its leaf opens the practiced source. The guide retires the completed starter, the result button keeps readable text on hover, and the source reader can preview a same-file function declaration and return to the original call. A Firefox check includes a real call under a JavaScript spread operator in codegraph.

The eighth reviewer tried two repositories on a machine where Docker Desktop had just run out of disk space. The failure appeared beneath “Exercise unavailable” and offered exercise types that all require the same engine. Local setup and service failures now offer a retry for the original exercise. A function with no qualifying test still explains its own result. The zero-score disclosure now explains the sources of evidence and points to practice. Fine boundaries separate neighboring files, and selecting a territory on touch shows the name and value of the active metric. The same value appears when returning from source. [D3 zoomable treemap](https://observablehq.com/@d3/zoomable-treemap) · [esbuild bundle analyzer](https://esbuild.github.io/analyze/)

The ninth reviewer independently completed a codegraph exercise on desktop and a Django exercise on a 390-pixel touch viewport. They also found that Escape could close both the practice dialog and its underlying reader. Global shortcuts now pause while a modal is open, and a stage change that removes the focused control returns focus to the dialog heading. A function with no known test now offers **Check for an exercise**. If it declines, an available guide link opens a different function’s source. Following it preserves the original location in browser history and starts no test.

The tenth reviewer passed exercises in both repositories, then paged to Django’s `options.py` L241 on a phone. The selected method’s declaration had scrolled out of view and the persistent action omitted its name. The action now displays the selected callable beside its label, including for long names on small screens. [OpenStreetMap](https://www.openstreetmap.org/) · [GitHub’s Django source reader](https://github.com/django/django/blob/main/django/utils/text.py)

The eleventh reviewer returned to the Django root and opened its “Recorded evidence” count. It showed the number of scored files but gave no way to reopen the practice. The disclosure now links to the recorded files in the selected folder or map range, with practiced files first. A receipt opens the first practiced line. Other positive scores open the file’s Evidence tab. Links are paged six at a time and follow the map filters.

The twelfth reviewer used Django at 360 × 780. The project test was two source lines, but wrapping put its indentation on a line by itself and split the four-letter literal “Test”. The reader now permits soft wrapping at expression punctuation and keeps short quoted literals together. The regression checks that the declaration and assertion start exactly one visual row apart and the literal stays on one line. The reviewer also found that a disclosure stayed open over the destination; following an evidence link now dismisses it so the selected source is visible. [Map of GitHub](https://anvaka.github.io/map-of-github/) · [GitHub’s Django source view](https://github.com/django/django/blob/main/django/utils/termcolors.py)

The thirteenth reviewer found no material defects on the corrected build. Codegraph on desktop and Django on a Pixel 7–sized viewport both accepted the correct prediction. Restarting at the root, opening the recorded-evidence count and selecting its link restored the highlighted line. The Evidence tab retained the exact passing assertion. The reviewer described the fog alone as subtle at 10/100 and 19/100 and could identify the result by its file outline, checkmark, range and score. [esbuild Bundle Size Analyzer](https://esbuild.github.io/analyze/) · [GitHub’s Django source view](https://github.com/django/django/blob/main/django/utils/termcolors.py)

The fourteenth independent reviewer also returned a clean verdict on the same frozen interface with new learner state. Both project tests passed, both Evidence panels retained the assertions after a full reload, and Back retraced the file and map. The 390 × 844 reduced-motion map stayed pixel-identical across captures 650 ms apart. At 320 × 640, both timeline dates were fully painted, including the last row of each glyph. These were the first two consecutive review rounds with no material defects. [Open Infrastructure Map](https://openinframap.org/) · [Sourcegraph code search](https://sourcegraph.com/search)

The reviewers compared explicit area and proximity encodings, directed first tasks, mobile map panels, source navigation and time-range controls. [GitHub Next’s repository visualization](https://githubnext.com/projects/repo-visualization/) · [Map of GitHub](https://github.com/anvaka/map-of-github) · [Felt’s mobile map](https://help.felt.com/field-app/tour-the-field-app) · [Chrome DevTools navigation](https://developer.chrome.com/blog/devtools-navigate-and-filter)

[Independent grader review](drills/security-review.md) · [Grading and availability](drills/README.md) · [Camera benchmarks](living-fog/README.md)
