# ADR-0003 · Renderer for the first map

Accepted for Phase 1 · 2026-12-02 · [PR 19](https://github.com/ShreeBohara/fogline/pull/19)

Use WebGL2 instanced rectangles for file fills and Canvas 2D for text. Keep keyboard selection, camera and file facts outside the renderer. The production viewer can draw fills on Canvas 2D when WebGL2 is unavailable or the context is lost.

Three adapters ran the same 50,000-file scene, at 1600 × 1000 CSS pixels and device pixel ratio 2, in headed Chrome 158 on an Apple M3 Pro. Each timing pair below gives the unthrottled and 4× CPU-throttled observations. First frame includes JSON decoding, layout and the initial draw. The comparison used the limits and weights in [spec §9](../specs/phase-1.md#9-renderer-spike).

| Adapter | First frame, ms | Camera p95, ms | Worst recolor, ms | Scrub, frames/s | Loaded JS, gzip bytes |
|---|---:|---:|---:|---:|---:|
| A · MapLibre + deck.gl | 1,530 / 2,363 | 9.7 / 10.8 | 23.1 / 37.5 | 117 / 42 | 685,353 |
| B · deck.gl orthographic | 408 / 810 | 9.9 / 11.2 | 13.9 / 34.0 | 120 / 46 | 246,378 |
| C · WebGL2 + Canvas text | 165 / 543 | 9.2 / 9.5 | 8.6 / 9.3 | 120 / 120 | 6,553 |

A exceeded the one-second first-frame ceiling. B and C met the numeric limits and picked the same 153 of 200 probe positions. B offers the simplest path to Phase 4 edges, but its text layer produced faint labels and separated Arabic glyphs in the detail view. C preserved browser text shaping at both zoom levels. Safari and Firefox drew the maps. These browser checks were visual smokes. Chrome supplied the timed runs.

| Candidate | Labels 30% | Phase 4 fit 25% | Interaction 20% | Adapter effort 15% | Download 10% | Weighted |
|---|---:|---:|---:|---:|---:|---:|
| B | 2 | 5 | 4 | 4 | 3 | 3.55 |
| C | 5 | 2 | 5 | 3 | 5 | 3.95 |

The scores are engineering judgments. C requires us to maintain picking, zoom-band labels and future edge drawing. Revisit the choice when Phase 4 has a representative edge overlay or label collisions make dense maps hard to read.

In a historical spike run using the pinned Django bundle from the November 30 Phase 1 candidate, all three adapters drew 4,912 cells. C reached first frame in 56 ms native and 129 ms at 4× slowdown, with camera p95 of 9.2 and 9.6 ms. It picked 177 of 200 positions, matching direct rectangle containment. A and B each picked 174. [Django spike measurements and bundle checksum](../../packages/viewer/spike/results/2026-11-30/django.json)

[Reproduce the comparison and inspect the screenshots](../../packages/viewer/spike/README.md).
