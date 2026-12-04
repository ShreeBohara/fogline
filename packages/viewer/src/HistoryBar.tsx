import { useEffect, useMemo, useState } from "react";
import type { calendarMonths } from "./calendar";
import { quantity } from "./facts";
export function HistoryBar({
  calendar,
  compact,
  available,
  month,
  onMonth,
}: {
  calendar: ReturnType<typeof calendarMonths>;
  available: boolean;
  compact: boolean;
  month: string;
  onMonth: (m: string, replace: boolean) => void;
}) {
  const [playing, play] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [focusYear, setFocusYear] = useState(false);
  useEffect(() => {
    if (compact) play(false);
    setExpanded(false);
  }, [compact]);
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
  const shown = Math.max(0, Math.min(n - 1, pos < 0 ? n - 1 : pos));
  const year = calendar.dates[shown]?.slice(0, 4) ?? "";
  const start = focusYear ? calendar.dates.findIndex((date) => date.startsWith(year)) : 0;
  const end = focusYear ? calendar.dates.findLastIndex((date) => date.startsWith(year)) : n - 1;
  const bars = calendar.commits.slice(start, end + 1);
  const peak = bars.reduce((a, b) => Math.max(a, b), 0);
  return (
    <footer className={compact ? "history-bar compact-history" : "history-bar"}>
      {compact && (
        <button
          type="button"
          className="history-disclosure"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Hide history" : "History"} <span>{month || "Present revision"}</span>
        </button>
      )}
      {(!compact || expanded) && (
        <>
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
              <span className="history-years">
                {calendar.dates[0]?.slice(0, 4)}
                {calendar.dates.at(-1)?.slice(0, 4) !== calendar.dates[0]?.slice(0, 4)
                  ? `–${calendar.dates.at(-1)?.slice(0, 4)}`
                  : ""}
              </span>
              <small>
                <span>
                  {pos < 0 || pos === n
                    ? quantity(n, calendar.sparse ? "active month" : "month")
                    : quantity(calendar.commits[pos] ?? 0, "commit")}
                </span>
                <span className="phone-axis-scale"> · 0–{peak.toLocaleString("en-US")} / mo</span>
              </small>
            </div>
            <span className="time-edge">
              0–{peak.toLocaleString("en-US")}
              <small>commits / month</small>
            </span>
            <div className="time-track">
              <svg viewBox="0 0 600 32" preserveAspectRatio="none" aria-hidden="true">
                <title>Monthly commit activity</title>
                <HistoryShape commits={bars} />
              </svg>
              <input
                aria-label="History month"
                type="range"
                min={start}
                max={focusYear ? end : n}
                value={focusYear ? shown : pos < 0 ? n : pos}
                aria-valuetext={month || "Current revision"}
                onChange={(e) => {
                  play(false);
                  onMonth(calendar.dates[Number(e.target.value)] ?? "", true);
                }}
              />
              <span className="time-axis" aria-hidden="true">
                <span>{calendar.dates[start]}</span>
                <span>{calendar.dates[end]}</span>
              </span>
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
          <p className="timeline-note">
            <span aria-hidden={pos >= 0 && pos < n}>
              Present revision · Scrub the timeline to explore historical additions.
            </span>
            <span aria-hidden={pos < 0 || pos >= n}>
              Showing agent-attributed additions through this month. Gray means no additions yet.
            </span>
            {n > 24 && (
              <button
                type="button"
                className="year-focus"
                aria-pressed={focusYear}
                onClick={() => setFocusYear(!focusYear)}
              >
                {focusYear ? "Show all years" : `Focus ${year}`}
              </button>
            )}
          </p>
        </>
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
      return `M${x},32v-${(29 * v) / max}h${w * 0.82}V32Z`;
    })
    .join("");
  return <path d={d} />;
}
