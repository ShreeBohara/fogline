import { useMemo } from "react";
import type { Bundle, Files } from "../bundle/data";
import { calendarMonths } from "../calendar";
import { atMonth, playback, priorities } from "../evidence";
import { survivingShare } from "../facts";
import type { Structure } from "../structure";
import type { Layer } from "./colors";
import type { Route } from "./route";

export function useAtlasLayers(
  data: Bundle,
  files: Files,
  structure: Structure | null,
  route: Route,
  verifiedByFile?: ReadonlyMap<number, number>,
) {
  const { timeline, manifest: m } = data;
  const available = useMemo(
    () =>
      (["fog", "surviving", "risk", "churn", "ownership", "share"] as Layer[]).filter((l) => {
        if (l === "fog" || l === "risk" || l === "ownership") return !!timeline.regions;
        if (l === "surviving") return !!files.surviving_agent && files.lines.some((v) => v > 0);
        return true;
      }),
    [files.surviving_agent, files.lines, timeline.regions],
  );
  const defaultLayer: Layer = timeline.regions
    ? "fog"
    : available.includes("surviving")
      ? "surviving"
      : m.totals.commits_agent
        ? "share"
        : "churn";
  const calendar = useMemo(() => calendarMonths(timeline), [timeline]);
  const month = timeline.regions
    ? (calendar.buckets[calendar.dates.indexOf(route.month)] ?? -1)
    : -1;
  const layer =
    month >= 0 && timeline.regions
      ? "share"
      : available.includes(route.layer)
        ? route.layer
        : defaultLayer;
  const blankIncoming = useMemo(() => new Uint32Array(files.n), [files.n]);
  const counts = structure?.counts ?? blankIncoming;
  const model = useMemo(
    () => priorities(data, files, counts, verifiedByFile),
    [data, files, counts, verifiedByFile],
  );
  const playingHistory = month >= 0;
  const history = useMemo(
    () => (playingHistory ? playback(timeline.regions) : undefined),
    [playingHistory, timeline.regions],
  );
  const values = useMemo(() => {
    if (month >= 0 && history) return history.map((s) => atMonth(s, month));
    if (layer === "fog") return model.fog;
    if (layer === "risk") {
      const highest = route.generated
        ? model.risk.reduce<number>(
            (top, v, i) => ((files.flags[i] ?? 0) & 9 ? top : Math.max(top, v ?? 0)),
            1,
          )
        : Math.max(model.maxRisk, 1);
      return model.risk.map((v) => (v === null ? null : Math.min(1, v / highest)));
    }
    const max = files.commits.reduce((a, b) => Math.max(a, b), 1);
    return files.path.map((_, i) => {
      const commits = files.commits[i] ?? 0,
        added = files.added[i] ?? 0;
      if (layer === "surviving") return survivingShare(files, i);
      if (layer === "ownership") {
        const top = timeline.regions?.[i]?.top_commits ?? 0;
        return commits && top ? top / commits : null;
      }
      if (layer === "share") return added ? (files.added_agent[i] ?? 0) / added : null;
      return commits ? Math.log1p(commits) / Math.log1p(max) : null;
    });
  }, [layer, month, history, model, files, timeline.regions, route.generated]);
  return { available, layer, calendar, month, model, counts, values };
}
