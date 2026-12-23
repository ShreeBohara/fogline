# Decision records

One page per decision that would be expensive to reverse: what was decided, what else was considered, and the evidence.

| # | Decision | Status |
|---|---|---|
| [0001](0001-repository-name-versions-conventions.md) | Repository, name, versions and conventions | Accepted; name superseded by 0010 |
| [0003](0003-map-renderer.md) | Renderer for the first map | Accepted |
| [0005](0005-scan-semantics-bundle-v0.md) | Scan semantics and bundle v0 | Accepted |
| [0006](0006-surviving-line-layer.md) | Current-line counts in bundle v0 | Proposed |
| [0007](0007-map-visual-direction.md) | Directory atlas, fog and semantic zoom | Accepted |
| [0008](0008-local-test-grading.md) | Local project-test grading | Proposed |
| [0009](0009-local-review-schedule.md) | Local review dates from passed exercises | Proposed |
| [0010](0010-rename-to-kenmap.md) | The name is Kenmap | Accepted |
| [0011](0011-four-kinds-of-ground.md) | Four kinds of ground on the map | Proposed |

Still to be written in Phase 1 (section numbers refer to the [Phase 1 spec](../specs/phase-1.md)):

| # | Decision | Decided by |
|---|---|---|
| 0002 | Engine language | The gate in section 10 |
| 0004 | Distribution through npm | Milestone M2, section 5.8 |

## Template

```markdown
# ADR-NNNN: Title

Status: proposed | accepted | superseded by ADR-NNNN · YYYY-MM-DD

## Context

What forced a decision, and the facts that shaped it.

## Decision

What was decided, stated so someone can act on it.

## Options considered

| Option | Why not |
|---|---|

## Evidence

Measurements, with the command that reproduces each one.

## Consequences

What becomes easier, what becomes harder, and what would make us revisit this.
```
