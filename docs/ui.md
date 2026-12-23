# Exploring the repository atlas

Run `kenmap open PATH`. The header names the repository and the exact revision. The map opens on **Evidence**. Mist hangs over territory with little recorded evidence. Its density reflects the score for the entire region. The legend shows the same rendered texture at scores of 0, 50 and 100. Open the count below it or in Files to see how tracked paths, paths included by the filters, drawable text files and scored files differ. Open **Recorded evidence** above the map to find the files with a positive score in this scope. Practiced files appear first and link to the first practiced line. Other entries open the file’s Evidence tab. The caption identifies scopes in which every scored file is at zero. **Pause fog** holds the field still, and reduced-motion mode starts with a still field. The neutral swatch means the model lacks data. None of these colours determines what a person knows. [Evidence model](evidence-model.md)

## Find your way

- **Start with a file.** Open **Guide** (or **Start here** on a phone) and choose a suggestion under **Look here first**. Each entry shows its path and the change or import counts behind its rank. Entering a folder narrows the suggestions to that folder. On a phone the guide starts closed.
- **Follow the map.** Select a named directory to enter it. A range of names represents a group of siblings. Open it to explore exactly those paths in the map, Files and reading guide. Its name and parent are in the breadcrumb. Touch and hold a territory to preview its full name, boundaries and metric. Release to keep reading the preview, then tap to open. Drag to pan or pinch to zoom. Scroll into a named folder, then into a file to reach its source. Scroll outward over the reader title to return to the file’s territory, then over the map to retrace the folders. A click opens the same destinations. The breadcrumb goes directly to an ancestor. Browser Back and Forward retrace your path.
- **Read code.** The source reader opens over the map. Select an underlined bare function call to preview the unique declaration with that name in the same file. Opening the declaration preserves a browser Back step to the call site. Select a line number to see its origin. Switch the gutter from Provenance to Commit author to distinguish contributors by a number and colour. Author numbers are local to the file. Choose Wrap lines to read long lines on a narrow screen. In landscape on a phone the reader uses the full display. Rotating the screen keeps the selected line in sight. Structure has separate lists for declarations, local imports and importing files. Long lists can be filtered by symbol name or full path. Open a result to read it, or choose its Map button to see the connection. The address remembers the filter, page and result. On shorter lists, choose Show on map. Select the other endpoint on the map to change which connection is shown. Full paths names both ends. A dashed line reaches a labelled strip when a file has no area or lies outside the current view. The Evidence tab explains the score, its inputs and the pinned date used for aging. **Copy link** in the reader copies the current file, panel and physical line, including on a full-screen phone. When clipboard access is unavailable, the reader selects the address for manual copying. Source, structure and evidence refer to the pinned revision in the header.
- **Find any path.** Press `/`, `Ctrl K` or `⌘ K` to search for a file, folder or symbol. Use the arrow keys and Enter to open a result. **Files** gives a keyboard-accessible list with the same folder and generated-file scope. Every tracked path is searchable, including binary and generated files.
- **Revisit a view.** Copy the address, or choose **About this data → Copy link to this view**. The link restores the selected file, line, tab, folder, filter, page, camera, layer and month. A loopback link works while that local server runs. A static export can have a permanent address. Exported source requires the explicit `--include-source` option.

Choose **Hide test paths** under the map to focus on production files. Search still includes tests. Generated and vendored files start hidden. Use **Map scope** in the guide to include them. Text files occupy area in proportion to the square root of their line count. Binary, empty and linked files have no drawable area and can still be inspected from search or Files.

## Layers and time

| Key | Layer | What it shows |
|---|---|---|
| 1 | Added lines | Estimated agent-attributed share of historical additions |
| 2 | Churn | Changing commits on a logarithmic scale |
| 3 | Surviving lines | Current lines whose origin commit is agent-attributed |
| 4 | Evidence | Estimated evidence of human engagement |
| 5 | Risk | Priority from weak evidence, changing commits and incoming local imports |
| 6 | Ownership | Largest recorded contributor address’s share of changing commits |

Only layers supported by the bundle appear. Tab to the map to focus one territory. The arrow keys move through visible folder headers, ranges, files and file previews in reading order. Home and End jump to the first and last targets. Enter opens the focused territory. Opening a symbol moves keyboard focus to its source line. Closing the reader restores focus to its file or guide recommendation, including after a visit to a connection map. With focus on a map navigation control, use arrows to pan and the zoom buttons to change scale. `Escape` closes a dialog or file, then moves up one range or folder. `0` returns to the repository. In the reader, the up and down arrows move focus to the selected line. Page Up and Page Down move by a page. Home and End jump to the first and last lines.

The history bar shows monthly commit counts on a calendar scale. A month without commits has no bar and keeps the preceding cumulative share. Choose a month or press Play to colour today's paths by cumulative historical additions through that month. The geography stays fixed as the colours change. File counts and tile sizes refer to the current tree and its displayed revision date. Bar heights use a linear commit-count scale. On long timelines **Focus year** expands the selected year across the track. When the local checkout has a known project-test exercise in view, the guide places **Start exercise** above the ranked reading list. Choosing it opens the pinned source and exercise. The guide and source reader keep the scanned revision. On a phone, source lines wrap by default and opening the reader pauses and collapses history. **Locate on map** frames the file in its own directory. The month selector jumps directly to a specific month. Choosing **Present** restores the selected present-day layer.

## The new map

A second look of the map grows next to this one: the repository as land seen from the air. Add `?look=land` to the address to see it. Nothing changes without that switch, and the code of the new map isn't even loaded. [What it shows and how it is checked](specs/land-map.md)

## Viewer checks

The first map frame has a 500 ms budget from the last core bundle response. On the pinned Django checkout the end-to-end budget for surviving-line colours is 10 seconds from starting the CLI. The renderer targets 60 frames per second while panning or zooming at 50,000 files and 30 on integrated graphics. The JavaScript budget is 700 kB gzipped. Reproduction commands and machine details accompany the [benchmark results](../bench/README.md).

`cargo xtask ci` runs the browser suite in Chromium, Firefox and WebKit. It exercises keyboard focus and links, phone layouts, light and dark themes, reduced motion, missing data, context loss and source-free exports. Screenshot checks cover an overview, a zoomed view and a phone reader. The viewer serves its own assets and makes no third-party requests. [Browser checks](../packages/viewer/test/browser.mjs) · [Design decision](adr/0007-map-visual-direction.md)

To reproduce the hosted screenshot checks, run these commands from the checkout root with Docker running. The pinned Linux image supplies the same browsers and system fonts on each run. Full-size screenshots from all three engines go to `target/bench/e2e/screenshots/`.

```sh
pnpm install --frozen-lockfile
pnpm --filter @kenmap/viewer run build
sh scripts/viewer-browser-ci.sh
```

On a touch screen, a first tap in the Churn or Risk layer selects the region and shows its name and metric. Tap the same region again to open it. A checkmark follows practiced lines from the repository through directory and file ranges. Selecting the marked file opens those lines. In the reader, an underlined call can open a preview of a unique declaration in the same file. Open that declaration to read it, then use Back to return to the call.
