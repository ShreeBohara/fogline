# Directory atlas and fog

The atlas brings together an inventory of the tree, a rename-following history, per-file evidence, parser-derived structure and on-demand source. Opening a repository and exporting one use the same viewer. [User guide](../ui.md) · [Design decision](../adr/0007-map-visual-direction.md)

## Data at a revision

The manifest pins the Git commit. The file index is the position of the path in the pinned inventory. `files.json` and `timeline.json` are checksum-bound to the manifest. The initial requests carry the facts needed for the first frame. The optional region array adds dated edits and reviews, recorded line counts, contributor concentration and sparse monthly additions. Older bundles retain the layers their columns support.

The evidence score is a model of recorded engagement. Risk and the ranked suggestions combine the same score with changing commits and distinct resolved importing files. The risk layer initially uses changing commits. The guide waits for the import index when one is available. Both read the versioned evidence score independently of surviving-line counts. A button under the pointer or keyboard focus keeps its place until the visitor leaves the list. Every date comes from the scan. [Weights, limits and formulas](../evidence-model.md)

The viewer asks separately for surviving-line totals when a live manifest advertises them. The server uses the same pinned history for every request. When all reachable commits have the same class, the inventory determines the exact totals directly. Otherwise the engine traces the surviving lines. Reading a file still resolves its individual origin commits. [Line tracking](phase-2.md)

Tree-sitter extracts named declarations and static imports from pinned Git blobs. The structure sidecar carries line ranges, identifiers, dependency targets and its pinned revision. Incoming edges are derived from resolved outgoing edges. A search hit for a declaration opens its first line. [Coverage and import resolution](structure.md)

## Navigation

The browser computes geometry for visible directories as the camera reaches them and caches it for that layout. In wide directories it keeps the largest real folders as landmarks, then groups remaining siblings by filename stem and disjoint ranges. Directory and range tooltips give an area-weighted mean over files with a known value. The camera changes the amount of detail shown. Zooming into a territory opens its folder or pinned source. Reversing the wheel over the source title and map retraces those scopes. A paused or reduced-motion viewer retains the same evidence shading without ambient weather movement. Opening a folder or a range fits its children to the window. Files and the reading guide use the same territory. The breadcrumb returns to any parent folder or range. Opening a range with at most 80 members displays its direct children. Older links to smaller ranges stay valid. On narrow screens, labels put the distinguishing parts of range endpoints first. Source lines wrap by default and an explicit wrapping choice survives a shared address. A file reader highlights its visible territory. Locate on map takes the reader to the exact file in its directory. Counts and tooltips explain grouped cells. Generated and vendored entries can be included on demand. Binary and empty files appear in the path index and file list. Camera movement, history playback and opening a file preserve the current directory layout.

Links use a URL fragment so a static server needs no routing rules. The state includes the path, source line, reader tab, source colour and wrapping modes, structure section, filter, page and focused result, selected dependency, layer, folder, nested range boundaries, camera, generated-file scope, table filter and page, and selected month. Opening a directory, file or layout range creates a browser history entry. A range link records its enclosing directory and member boundaries. Files and the reading guide use that same membership. Panning and selecting source lines replace the current entry. Guide and search dialogs are transient controls. Wrapped source pages keep physical line numbers and links. The precision month picker and slider seek to the same calendar month. Quiet months preserve the previous cumulative totals. A source reader over a historical map names the date of the current scanned revision. An invalid line is replaced in the address with the displayed physical line. A link to a missing path shows its name and the scanned revision, with a way to clear it.

## Export boundary

`fogline open` serves source to the local reader on demand. `fogline export` omits source text and per-line source files by default. An export with `--include-source` contains the pinned source for supported text files. Each source response names its file index and revision. Switching to the commit-author gutter uses numbers assigned by first appearance within that file. Explicitly sharing such an export shares those files. Structure metadata includes identifiers and paths. The bundle omits commit author names and addresses.

## Gallery and revision comparison

The [local gallery](../../bench/showcase/README.md) offers ten source-free maps. Each fingerprint is a capture of the evidence layer at a fixed viewport. The build also emits a social card and a tracked-file-count badge for each revision.

A [two-revision comparison](../../bench/compare/README.md) measures additions and removals alongside the change in surviving agent-attributed lines. Selecting a path shows its base and head facts and opens either pinned atlas. A pull-request branch can be compared from its unique merge base. Generated and vendored paths start excluded.

## Verification

Three working prototypes were built against all four pinned repositories. The geometry decision records the independent reviewers' journeys and preferences. Subsequent first-time reviewers tried the integrated map on the same four live repositories. [Findings and fixes](../../bench/results/2026-12-02/fog-map/field-review.md)

The full browser suite and synthetic screenshot references live under `packages/viewer/test`. The startup and interactive-motion harnesses run the release CLI against real Git checkouts and fixed-size scenes. [Reproduce the benchmarks](../../bench/README.md)

| Check | Evidence |
|---|---|
| Three working designs on four real repositories | [Prototype runner and captures](../../bench/design-trial/README.md) and [selection rationale](../adr/0007-map-visual-direction.md) |
| Fog, historical colours and priorities | [Model inputs and weights](../evidence-model.md) and [sensitivity on the four pinned maps](../../bench/results/2026-12-02/fog-map/evidence.md) |
| Pinned source and anonymous author colours | [Line-by-line comparison with Git and a 477-author colour check](../../bench/results/2026-12-02/fog-map/author-audit.md) |
| Symbols and imports in five language families | [Per-language comparison with native tools](../../bench/results/2026-12-02/fog-map/structure.md) |
| Real Django startup and generated-file area | [Five-process startup trials and Codegraph scope counts](../../bench/results/2026-12-02/fog-map/README.md) |
| Pan and zoom at 50,000 files | [Living-fog draws, frame intervals and first paint](../../bench/results/2026-12-03/living-fog/README.md) |
| Desktop, phone, keyboard and reduced motion | [Cross-engine interaction and screenshot suite](../../packages/viewer/test/browser.mjs) and [first-time field visits](../../bench/results/2026-12-02/fog-map/field-review.md) |
