# The viewer: what good looks like

The map is the product's face (plan section 4.5, "the hero screen"). The engine can be right and the project still fail if the map is slow, cluttered or dated. This page is the bar every change to the viewer is held to. How to meet it is up to whoever builds it; write the choices into the spec or an ADR.

## The bar

- **Fast.** These targets come from spec section 11 and plan Phase 4. The first frame shows within 500 ms of the bundle arriving, at 7,000 files. Pan and zoom run at 60 frames per second at 7,000 files in Phase 1, and at 50,000 by Phase 4 (30 on integrated graphics). The skeleton appears in under 1 s, and the page is interactive in under 2.5 s. The JavaScript stays under 700 kB gzipped. Each one is measured in CI, not judged by eye.
- **Clean.** One screen: the map, a header with the essentials, and a side panel on demand. Labels never collide. Colour carries one meaning at a time, and a legend gives it in plain units. Nothing is on screen that nobody uses.
- **Modern.** A visual identity of its own, not a template: its own typeface (not Inter), colour tokens in OKLCH, light or dark from the system, and motion that shows what changed and stops when the system asks for reduced motion. Keyboard first: number keys switch layers, `0` resets the view, and a command palette searches.
- **Honest.** The caveats are one click away at all times. Estimates look like estimates, "no data" has a colour of its own, and the wording is "agent-attributed".
- **Accessible.** Colour ramps that colour-blind people can read, contrast that passes, a table as the accessible alternative to the map, and every action reachable by keyboard.
- **Self-contained.** The page asks for nothing but its own files and the bundle, so it works from a static folder with no network.

## How it is built: the plan, open to better ideas

- The first map uses WebGL2 instanced rectangles and Canvas 2D labels. [Renderer decision](adr/0003-map-renderer.md) The production map falls back to Canvas 2D fills when WebGL2 is unavailable. Revisit the choice when Phase 4 has a representative edge overlay.
- React 19 owns the shell. Camera state stays outside React. Stable URLs for layer and focus arrive with the Phase 4 gallery.
- Keys `1` and `2` select estimated additions and churn. Key `3` selects the share of surviving lines attributed to agent-marked commits when those counts are available. The live viewer paints the initial map before requesting those counts and selects the surviving-line layer when they arrive if the reader has yet to choose a layer.
- The scoped stylesheet sets the first map’s type, spacing, focus states, colour ramps and light and dark tokens. The broader component system and command palette arrive in Phase 4.
- Keep the reader’s zoom and centered file when opening or closing details resizes the map. If paging disables the focused button, move focus to the first file on the new page. Check both behaviors in Playwright.

## How a change is checked

- Playwright, as spec section 7 lists it: the `fogline:ready` event, cells drawn, the tooltip, a layer switch, the caveats listed, no outside requests, and one screenshot baseline. Check delayed provenance, failed provenance, and the static layer. Record initial map startup and surviving-line availability as separate timings. Add a performance trace on a synthetic bundle of 50,000 files (`cargo xtask synth`, task 4.1).
- Screenshots in the pull request, light and dark, at two zoom levels.
