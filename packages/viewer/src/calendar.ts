import type { Timeline } from "./bundle/data";

/** Git emits buckets for active months. A slider step normally represents one calendar month. */
export function calendarMonths(timeline: Pick<Timeline, "t" | "commits">) {
  const active = {
    dates: timeline.t,
    commits: timeline.commits,
    buckets: timeline.t.map((_, i) => i),
    sparse: false,
  };
  if (timeline.t.length < 2) return active;
  const stamps = timeline.t.map((date) => {
    const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(date);
    return match ? Number(match[1]) * 12 + Number(match[2]) - 1 : NaN;
  });
  const first = stamps[0] ?? 0;
  const last = stamps.at(-1) ?? 0;
  // Implausibly distant Git timestamps must not allocate centuries of empty picker options.
  if (
    stamps.some((s, i) => !Number.isFinite(s) || (i > 0 && s <= (stamps[i - 1] ?? s))) ||
    last - first >= 1200
  )
    return { ...active, sparse: true };
  if (last - first + 1 === stamps.length) return active;
  const dates: string[] = [],
    commits: number[] = [],
    buckets: number[] = [];
  let observed = -1;
  for (let month = first; month <= last; month++) {
    const changed = stamps[observed + 1] === month;
    if (changed) observed++;
    dates.push(
      `${String(Math.floor(month / 12)).padStart(4, "0")}-${String((month % 12) + 1).padStart(2, "0")}`,
    );
    commits.push(changed ? (timeline.commits[observed] ?? 0) : 0);
    buckets.push(observed);
  }
  return { dates, commits, buckets, sparse: false };
}
