# ADR-0006 · Current-line counts in bundle v0

Proposed for Phase 2 · 2026-12-02

Published bundles outlive the viewer that produced them. A reader needs to distinguish a true zero share from an older scan that never measured current lines.

Use two optional integer columns in `files.json`, `surviving_agent` and `surviving_automation`. A complete trace emits both in the same path order as the other columns. For a text file, its remaining lines are unsigned. Omit both for unavailable measurements. A shallow clone omits both because the remaining lines could include unknown origins at a missing parent. A file with zero text lines has no denominator. The existing SHA-256 checksum covers the new columns in static bundles.

The core engine keeps an exact origin commit index for each line. Including those indices in the initial viewer payload would make the size depend on total lines even though the map colours files. Keep the indices in memory and export the two counts. Later line-detail views can define their own fetchable format.

A local `open` with history sets `options.live_origins` and serves the two columns together at a fixed URL beside the manifest. The request starts after the base view can draw and uses the same pinned commit and file order. This preserves the original startup path even on a cold scan. A static site has no background worker and includes its finished counts directly. Neither path requires a service outside the machine.

[Implementation checks and replay comparison](../specs/phase-2.md) · [Bundle v0 conventions](0005-scan-semantics-bundle-v0.md)
