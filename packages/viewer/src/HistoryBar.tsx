import { useEffect, useMemo, useState } from "react";
import type { calendarMonths } from "./calendar";
import { quantity } from "./facts";
export function HistoryBar({
  calendar,
  available,
  month,
  onMonth,
}: {
  calendar: ReturnType<typeof calendarMonths>;
  available: boolean;
  month: string;
  onMonth: (m: string, replace: boolean) => void;
}) {
  const [playing, play] = useState(false);
  const n = calendar.dates.length;
  const pos = month ? calendar.dates.indexOf(month) : n;
  const years = useMemo(() => {
    const groups = new Map<string, string[]>();
    for (const date of calendar.dates) {
      const year = date.slice(0, 4);
      const dates = groups.get(year);
      if (dates) dates.push(date);
      else groups.set(year, [date]);
    }
    return [...groups];
  }, [calendar.dates]);
  useEffect(() => {
    if (!playing) return;
    if (pos < 0 || pos === n) {
      play(false);
      return;
    }
    const timer = setTimeout(() => {
      if (pos + 1 >= n) {
        play(false);
        return;
      }
      onMonth(calendar.dates[pos + 1] ?? "", true);
    }, 500);
    return () => clearTimeout(timer);
  }, [playing, pos, n, calendar.dates, onMonth]);
  if (!available || n === 0)
    return (
      <footer className="timeline no-play">
        Monthly file history is unavailable for this bundle.
      </footer>
    );
  return (
    <footer className="history-bar">
      <div className="timeline">
        <button
          type="button"
          className="play"
          aria-label={playing ? "Pause history" : "Play history"}
          title={playing ? "Pause history" : "Play monthly additions history"}
          onClick={() => {
            if (!playing && (pos >= n - 1 || pos < 0)) onMonth(calendar.dates[0] ?? "", false);
            play(!playing);
          }}
        >
          <span aria-hidden="true">{playing ? "Ⅱ" : "▶"}</span>
        </button>
        <div className="history-name">
          <b>Monthly commits</b>
          <small>
            {pos < 0 || pos === n
              ? quantity(n, calendar.sparse ? "active month" : "month")
              : quantity(calendar.commits[pos] ?? 0, "commit")}
          </small>
        </div>
        <span className="time-edge">{calendar.dates[0]}</span>
        <div className="time-track">
          <svg viewBox="0 0 600 32" preserveAspectRatio="none" aria-hidden="true">
            <title>Monthly commit activity</title>
            <HistoryShape commits={calendar.commits} />
          </svg>
          <input
            aria-label="History month"
            type="range"
            min={0}
            max={n}
            value={pos < 0 ? n : pos}
            aria-valuetext={month || "Current revision"}
            onChange={(e) => {
              play(false);
              onMonth(calendar.dates[Number(e.target.value)] ?? "", true);
            }}
          />
        </div>
        <select
          className="time-current"
          aria-label="Choose history month"
          value={pos < 0 ? "" : month}
          onChange={(e) => {
            play(false);
            onMonth(e.target.value, false);
          }}
        >
          <option value="">Present</option>
          {years.map(([year, dates]) => (
            <optgroup key={year} label={year}>
              {dates.map((date) => (
                <option key={date} value={date}>
                  {date}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>
      {pos >= 0 && pos < n && (
        <p className="timeline-note">
          Map colours show the agent-attributed share of all additions through this month. Gray
          means no additions yet.
        </p>
      )}
    </footer>
  );
}
function HistoryShape({ commits }: { commits: number[] }) {
  const max = commits.reduce((a, b) => Math.max(a, b), 1);
  const d = commits
    .map((v, i) => {
      const x = (i * 600) / commits.length,
        w = 600 / commits.length;
      if (v === 0) return "";
      return `M${x},32v-${3 + 26 * Math.sqrt(v / max)}h${w * 0.82}V32Z`;
    })
    .join("");
  return <path d={d} />;
}
