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

- The renderer sits behind one interface (spec section 5.7), and a two-day spike chooses it against criteria fixed in advance (spec section 9). WebGL2 for now. WebGPU when it is the better tool: on 2026-11-29 it shipped in the major browsers, and deck.gl called its own WebGPU support unfinished.
- React 19 for the shell, the camera's state outside React, and a URL for every view.
- The design system of plan section 7 (shadcn/ui on Base UI, Tailwind 4, OKLCH tokens), or the spec's one hand-written stylesheet until Phase 4. That choice is an open question in `STATUS.md`.
- A visual identity first, in two or three explorations, before any component work (plan Phase 4). The 2026-11-29 handoff recommends doing it before milestone M5 rather than in Phase 4, so that the first map anyone sees already looks designed.

## How a change is checked

- Playwright, as spec section 7 lists it: the `fogline:ready` event, cells drawn, the tooltip, a layer switch, the caveats listed, no outside requests, and one screenshot baseline. Add a performance trace on a synthetic bundle of 50,000 files (`cargo xtask synth`, task 4.1).
- Screenshots in the pull request, light and dark, at two zoom levels.
