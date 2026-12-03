# ADR 0007 · Use a directory atlas for the fog map

Accepted for the Phase 4 map, December 2, 2026.

Three interactive designs used the same four pinned repositories, path search, local source preview, ranked files and model proxy. Atlas nested rectangular directory territories. Orbit placed successive levels on concentric rings. Sections gave each directory depth a column in an icicle diagram. The [working design trial](../../bench/design-trial/README.md) reproduces all three views and their twelve overview screenshots. The prototype scorer was replaced by the [documented evidence model](../evidence-model.md).

Three reviewers who did not build the prototypes tried them in Chromium. The engine reviewer entered codegraph’s src/resolution, read files, returned to src, and switched to Django. The structure reviewer navigated Django and CodebaseQA, including keyboard search and source reading. The browser-test reviewer compared the three root views on codegraph.

All three chose **Atlas**. On Django, core, db, forms, views and tests remained recognizable landmarks. Orbit spent too much of a wide screen on empty margins and rotated the labels on narrow wedges. Sections made ancestry clear, but short paths left gaps while deep paths collapsed into thin strokes. Reviewers asked for quieter overview hatching, unambiguous paths in the ranked list, and suggestions local to the current folder.

Keep WebGL2 rectangle fills and Canvas labels with a Canvas-only fallback. Collapse small subtrees into selectable directories, lighten the detail in small cells, and compute each directory as it becomes visible. Keep large real folders as landmarks when grouping a wide set of siblings. Opening one of the grouped ranges adds a browser-history entry. Area uses the square root of text lines to give small modules enough room to enter. Hide generated and vendored files by default and keep every tracked path searchable. Use a source drawer over the map. Cut the other two geometries and continuous force layout. Playback keeps the pinned tree in place so changes in colour are readable.
