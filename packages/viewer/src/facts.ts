import type { Bundle, Files } from "./bundle/data";

const numbers = new Intl.NumberFormat("en-US");
export const num = (n: number) => numbers.format(n);
export function quantity(value: number, singular: string) {
  return `${num(value)} ${singular}${value === 1 ? "" : "s"}`;
}

/** Keep a weak but positive signal distinct from a measured zero in compact labels. */
export function evidencePoints(value: number): string {
  if (value > 0 && value < 0.01) return "<1";
  if (value > 0.99 && value < 1) return ">99";
  return String(Math.round(value * 100));
}

export function survivingShare(files: Files, i: number): number | null {
  const agent = files.surviving_agent?.[i];
  const lines = files.lines[i] ?? 0;
  return agent !== undefined && lines > 0 ? agent / lines : null;
}

export function fileFacts({ files, manifest }: Pick<Bundle, "manifest" | "files">, i: number) {
  const history = manifest.options.history === "all";
  const tracked = history && (files.commits[i] ?? 0) > 0;
  const added = files.added[i] ?? 0;
  const at = files.last_at[i] ?? 0;
  const lines = files.lines[i] ?? -1;
  const date = new Date(at * 1000);
  const surviving = survivingShare(files, i);
  const agent = files.surviving_agent?.[i] ?? 0;
  const automation = files.surviving_automation?.[i] ?? 0;
  return {
    lines: lines < 0 ? "Binary" : num(lines),
    commits: history ? num(files.commits[i] ?? 0) : "Unavailable",
    share: !history
      ? "Unavailable"
      : added
        ? `${Math.round((100 * (files.added_agent[i] ?? 0)) / added)}% estimated`
        : "No data",
    surviving: surviving === null ? "No data" : `${Math.round(100 * surviving)}%`,
    origins:
      surviving === null
        ? []
        : [
            ["Agent-attributed lines", num(agent)],
            ["Bot lines", num(automation)],
            ["Unsigned lines", num(lines - agent - automation)],
          ],
    date:
      tracked && Number.isFinite(date.valueOf()) ? date.toISOString().split("T")[0] : "Unavailable",
    lang: files.langs[files.lang[i] ?? -1] ?? "Unknown",
  };
}

export function formatDate(v: number | null | undefined) {
  if (v == null) return "None recorded";
  const date = new Date(v * 1000);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : "Unknown date";
}
