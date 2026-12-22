import type { SourceOrigin } from "./bundle/generated";

export const classes = {
  "agent-attributed": "Agent-attributed",
  bot: "Bot",
  unsigned: "Unsigned",
  human: "Recorded human",
  mixed: "Recorded mixed",
  unknown: "Unknown",
} as const;
export const evidenceLabels = {
  commit: "commit estimate",
  "shallow-boundary": "earlier history unavailable",
  "git-ai": "Git AI record",
  "agent-trace": "Agent Trace record",
  "both-records": "Git AI and Agent Trace agree",
  "conflicting-records": "Git AI and Agent Trace disagree",
} as const;
// Older exports omitted origin_class, revision and evidence.
export type Origin = Omit<SourceOrigin, "origin_class" | "class" | "evidence" | "revision"> & {
  class: keyof typeof classes;
  evidence?: keyof typeof evidenceLabels;
  revision?: string;
};
export type Source = { lines: string[]; ranges: Origin[]; escaped: boolean } | { reason: string };
export function readSource(
  body: unknown,
  expected: { head: string; id: number; count: number; history: boolean },
): Source {
  const { head, id, count, history } = expected;
  if (typeof body !== "object" || body === null) throw Error("Invalid source response.");
  if (!("head" in body) || body.head !== head || !("id" in body) || body.id !== id)
    throw Error("Source belongs to a different file or revision.");
  if ("reason" in body && typeof body.reason === "string") return { reason: body.reason };
  if (
    !("text" in body) ||
    typeof body.text !== "string" ||
    !("ranges" in body) ||
    !Array.isArray(body.ranges)
  )
    throw Error("Invalid source response.");
  if (!history && body.ranges.length)
    throw Error("Unexpected attribution in a map without history.");
  const lines = body.text ? body.text.split("\n") : [];
  if (body.text.endsWith("\n")) lines.pop();
  if (lines.length !== count) throw Error("Source line count differs from this map.");
  let next = 1;
  let authors = 0;
  for (const r of body.ranges) {
    if (
      r === null ||
      typeof r !== "object" ||
      r.first !== next ||
      !Number.isSafeInteger(r.last) ||
      r.last < next ||
      r.last > count ||
      !Object.hasOwn(classes, r.class) ||
      (r.evidence !== undefined && !Object.hasOwn(evidenceLabels, r.evidence)) ||
      (r.revision !== undefined &&
        (typeof r.revision !== "string" || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(r.revision))) ||
      (r.author !== null &&
        (!Number.isSafeInteger(r.author) || r.author < 1 || r.author > authors + 1)) ||
      typeof r.commit !== "string" ||
      !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(r.commit)
    )
      throw Error("Invalid line attribution range.");
    if (r.author !== null) authors = Math.max(authors, r.author);
    next = r.last + 1;
  }
  if (history && next !== count + 1) throw Error("Attribution does not cover every line.");
  return {
    lines,
    ranges: body.ranges,
    escaped: "encoding" in body && body.encoding === "escaped-bytes",
  };
}
export function originAt(ranges: Origin[], line: number) {
  let lo = 0,
    hi = ranges.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((ranges[mid]?.last ?? 0) < line) lo = mid + 1;
    else hi = mid;
  }
  return ranges[lo];
}
