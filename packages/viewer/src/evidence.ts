import type { Bundle, Files } from "./bundle/data";
import type { Region } from "./bundle/generated";

export const evidenceModel = "fogline.evidence/2";
export const evidenceDefaults = { human: 0.55, review: 0.35, halfLifeDays: 365 } as const;
type Weights = { human: number; review: number; halfLifeDays: number };

/** Receipts selected for this exact file and revision, with inclusive line numbers. */
export function verifiedLineCount(
  ranges: readonly { first: number; last: number }[],
  lines: number,
) {
  const ordered = ranges
    .filter(
      ({ first, last }) =>
        Number.isSafeInteger(first) &&
        Number.isSafeInteger(last) &&
        first > 0 &&
        first <= last &&
        last <= lines,
    )
    .toSorted((a, b) => a.first - b.first);
  let end = 0;
  let total = 0;
  for (const range of ordered) {
    total += Math.max(0, range.last - Math.max(end, range.first - 1));
    end = Math.max(range.last, end);
  }
  return total;
}

export function evidence(
  region: Region,
  lines: number,
  head: number,
  passed = 0,
  weights: Weights = evidenceDefaults,
) {
  if (lines <= 0) return null;
  const verified = Math.min(lines, Math.max(0, passed));
  const review =
    region.review_at !== null && region.review_at > 0 && region.review_at <= head
      ? weights.review * 2 ** (-(head - region.review_at) / (86400 * weights.halfLifeDays))
      : 0;
  // Count each line once. The bundle carries human-line totals, so assume
  // maximum overlap with passed ranges when both kinds of evidence exist.
  const human = Math.max(0, Math.min(lines, region.human_lines) - verified);
  return (
    (verified + human * Math.max(weights.human, review) + (lines - verified - human) * review) /
    lines
  );
}

export function fileEvidence(
  data: Bundle,
  files: Files,
  i: number,
  passed = 0,
  weights: Weights = evidenceDefaults,
) {
  const region = data.timeline.regions?.[i];
  const lines = files.lines[i] ?? 0;
  if (lines <= 0) return null;
  if (!region || data.manifest.options.history !== "all") {
    return passed > 0 ? Math.min(lines, passed) / lines : null;
  }
  if (!(files.commits[i] || region.human_lines || passed)) return null;
  if (
    passed === 0 &&
    weights === evidenceDefaults &&
    data.timeline.evidence_model === evidenceModel &&
    region.score !== undefined
  )
    return region.score;
  return evidence(region, lines, data.manifest.repo.head.committed_at, passed, weights);
}

export function priorities(
  data: Bundle,
  files: Files,
  incoming: Uint32Array,
  verified?: ReadonlyMap<number, number>,
  weights: Weights = evidenceDefaults,
) {
  const fog = files.path.map((_, i) =>
    fileEvidence(data, files, i, verified?.get(i) ?? 0, weights),
  );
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
