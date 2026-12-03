import type { Bundle } from "./bundle/data";

const numbers = new Intl.NumberFormat("en-US");
export const num = (n: number) => numbers.format(n);
export function fileFacts({ files, manifest }: Bundle, i: number) {
  const history = manifest.options.history === "all";
  const tracked = history && (files.commits[i] ?? 0) > 0;
  const added = files.added[i] ?? 0;
  const at = files.last_at[i] ?? 0;
  const lines = files.lines[i] ?? -1;
  const date = new Date(at * 1000);
  return {
    lines: lines < 0 ? "Binary" : num(lines),
    commits: history ? num(files.commits[i] ?? 0) : "Unavailable",
    share: !history
      ? "Unavailable"
      : added
        ? `${Math.round((100 * (files.added_agent[i] ?? 0)) / added)}% estimated`
        : "No data",
    date:
      tracked && Number.isFinite(date.valueOf()) ? date.toISOString().split("T")[0] : "Unavailable",
    lang: files.langs[files.lang[i] ?? -1] ?? "Unknown",
  };
}
