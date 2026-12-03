import type { Bundle, Files } from "./bundle/data";
import type { Region } from "./bundle/generated";

export const evidenceDefaults = { edit: 0.45, review: 0.35, halfLifeDays: 365 } as const;
type Weights = { edit: number; review: number; halfLifeDays: number };

function decay(date: number | null, head: number, halfLifeDays: number): number {
  if (date === null || date <= 0 || date > head) return 0;
  return 2 ** (-(head - date) / (halfLifeDays * 86400));
}

/** Relative evidence at the pinned revision. Weights are documented in the model card. */
export function evidence(
  region: Region,
  lines: number,
  head: number,
  unsigned: number,
  weights: Weights = evidenceDefaults,
) {
  if (lines <= 0) return null;
  const recorded = Math.min(1, region.human_lines / lines);
  // Positive line statements outrank unsigned commit estimates. Identities
  // are not linked across the note and the two aggregate origin counts.
  const remaining = lines - region.human_lines;
  const unrecorded = remaining > 0 ? 1 - (region.agent_lines ?? 0) / remaining : 0;
  const edit =
    weights.edit *
    decay(region.edit_at, head, weights.halfLifeDays) *
    Math.min(unsigned, unrecorded);
  const review = weights.review * decay(region.review_at, head, weights.halfLifeDays);
  // A human note covers specific current lines. Do not apply it to the rest.
  return recorded + (1 - recorded) * Math.max(edit, review);
}

export function fileEvidence(
  data: Bundle,
  files: Files,
  i: number,
  weights: Weights = evidenceDefaults,
) {
  const r = data.timeline.regions?.[i];
  if (data.manifest.options.history !== "all" || !r || !(files.commits[i] ?? 0)) return null;
  const lines = files.lines[i] ?? 0;
  // The historical fraction is a labelled fallback until surviving counts arrive.
  const share =
    files.surviving_agent && files.surviving_automation
      ? ((files.surviving_agent[i] ?? 0) + (files.surviving_automation[i] ?? 0)) /
        Math.max(1, lines)
      : ((files.added_agent[i] ?? 0) + (files.added_automation[i] ?? 0)) /
        Math.max(1, files.added[i] ?? 0);
  return evidence(r, lines, data.manifest.repo.head.committed_at, Math.max(0, 1 - share), weights);
}

export function priorities(
  data: Bundle,
  files: Files,
  incoming: Uint32Array,
  weights: Weights = evidenceDefaults,
) {
  const fog = files.path.map((_, i) => fileEvidence(data, files, i, weights));
  const risk = fog.map((score, i) =>
    score === null
      ? null
      : (1 - score) *
        (1 + Math.log2(1 + (files.commits[i] ?? 0))) *
        (1 + Math.log2(1 + (incoming[i] ?? 0))),
  );
  const order = Array.from({ length: files.n }, (_, i) => i).filter(
    (i) => risk[i] != null && (files.lines[i] ?? 0) > 0 && !((files.flags[i] ?? 0) & 15),
  );
  order.sort((a, b) => (risk[b] ?? 0) - (risk[a] ?? 0) || a - b);
  return { fog, risk, order, maxRisk: risk[order[0] ?? -1] ?? 0 };
}

/** Turn sparse additions into prefix sums once per map, then seek without replaying history. */
export function playback(regions: Region[] | undefined) {
  return regions?.map((r) => {
    const sums = [...r.months];
    for (let p = 3; p < sums.length; p += 3) {
      sums[p + 1] = (sums[p + 1] ?? 0) + (sums[p - 2] ?? 0);
      sums[p + 2] = (sums[p + 2] ?? 0) + (sums[p - 1] ?? 0);
    }
    return sums;
  });
}
export function atMonth(sums: number[] | undefined, month: number): number | null {
  if (!sums) return null;
  let lo = 0,
    hi = sums.length / 3;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((sums[3 * mid] ?? 0) <= month) lo = mid + 1;
    else hi = mid;
  }
  const added = sums[3 * lo - 2] ?? 0;
  return added ? (sums[3 * lo - 1] ?? 0) / added : null;
}
