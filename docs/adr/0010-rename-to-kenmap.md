# ADR-0010: The name is Kenmap

Status: accepted · 2026-12-22

## Context

[ADR-0001](0001-repository-name-versions-conventions.md) took Fogline as a working name, to become final before the first publish. Since 2026-12-16 another tool with a similar aim has had that name on crates.io ([crates.io/crates/fogline](https://crates.io/crates/fogline)). Nothing of this project had been published, so a new name was still cheap.

## Decision

The project is called **Kenmap**: "Kenmap" in text, `kenmap` in commands, packages and paths. "Ken" is the range of what a person knows, so Kenmap is a map of what you know. This supersedes the third decision of ADR-0001. The others stand.

There is no compatibility layer. The program reads no folder, variable or format under the old name, because nothing was released.

The GitHub repository is renamed too, from `ShreeBohara/fogline` to `ShreeBohara/kenmap`. GitHub forwards the old address as long as nobody creates a new repository called `fogline` in the same account.

The old name stays in:

- dated results under `bench/results/`, whose commands belong to the commit they were measured at;
- the string `fogline-availability-v1`, which decides which functions the availability sample picks, so that the committed numbers can be repeated;
- the records of how the name was chosen: ADR-0001, the name check in the Phase 1 spec, and section 12 of the plan;
- this record and the changelog entry about the rename.

"Fog" as a picture of the map, as in living fog, describes how it looks and is not the name.

## Options considered

| Option | Why not |
|---|---|
| Keep Fogline | Another tool with a similar aim has it on crates.io, so people would confuse the two and the crate name could not be used. |

## Evidence

Checked on 2026-12-22:

- `kenmap` was free on npm, PyPI and crates.io.
- Three web searches found no product and no trademark with that name. No official trademark register was searched.
- The npm scope `@kenmap` cannot be checked without an account. If it is taken, the platform packages need unscoped names.

## Consequences

- Some people will read the name as "Ken's map".
- The name is only safe once something is published under it.
- Links to the old address in the dated results and ADR-0001 work only while GitHub forwards it, so no new repository called `fogline` may be created in that account.
