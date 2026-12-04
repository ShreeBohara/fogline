import { useLayoutEffect, useRef } from "react";
import { formatDate, num } from "./facts";
import { type Layer, ramps } from "./map/colors";
import { drawEvidenceSwatch } from "./map/fog";
import { type Counts, ScopeCounts } from "./ScopeCounts";

const legends: Record<Exclude<Layer, "fog">, [string, string, string]> = {
  surviving: ["0%", "100%", "Agent-attributed surviving lines"],
  share: ["0%", "100%", "Estimated agent-attributed additions"],
  risk: ["Lower", "Higher", "Priority from evidence, changes and local imports"],
  churn: ["1 commit", "Most", "Changing commits · logarithmic scale"],
  ownership: ["0%", "100%", "Largest recorded address’s share of changing commits"],
};

function EvidenceSample({ score }: { score: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    if (canvas.current) drawEvidenceSwatch(canvas.current, score / 100);
  }, [score]);
  return (
    <span className="evidence-sample">
      <canvas ref={canvas} width={76} height={28} inert />
      {score}
    </span>
  );
}

export function MapLegend({
  layer,
  hasMetric,
  locator,
  counts,
  treeDate,
  month,
  tests,
  hideTests,
  onHideTests,
}: {
  layer: Layer;
  hasMetric: boolean;
  locator: string;
  counts: Counts & { allZero: boolean };
  treeDate: number;
  month: number;
  tests: number;
  hideTests: boolean;
  onHideTests: (hide: boolean) => void;
}) {
  const conventional = layer === "fog" ? null : legends[layer];
  return (
    <div className="map-caption">
      <div className="legend">
        <span className="metric-title">{conventional?.[2] ?? "Evidence · one score per tile"}</span>
        {hasMetric &&
          (layer === "fog" ? (
            <span
              className="evidence-samples"
              role="img"
              aria-label="Evidence scale from zero to 100"
            >
              <EvidenceSample score={0} />
              <EvidenceSample score={50} />
              <EvidenceSample score={100} />
            </span>
          ) : (
            <>
              <span>{conventional?.[0]}</span>
              <span aria-hidden="true" className="ramp">
                {ramps[layer].map((c) => (
                  <i key={c} style={{ background: c }} />
                ))}
              </span>
              <span>{conventional?.[1]}</span>
            </>
          ))}
        <span className="map-size-rule">Current tree · {formatDate(treeDate)} · Area = √lines</span>
        <span className="no-data">{month >= 0 ? "No additions yet" : "No data"}</span>
      </div>
      <div className="scope-caption">
        {locator ? (
          <output className="proof-location">{locator}</output>
        ) : (
          <ScopeCounts
            counts={counts}
            label={
              layer === "fog" && counts.allZero && counts.scored > 0
                ? `All ${num(counts.scored)} scored ${counts.scored === 1 ? "file is" : "files are"} at 0.`
                : undefined
            }
          />
        )}
        {tests > 0 && (
          <button type="button" aria-pressed={hideTests} onClick={() => onHideTests(!hideTests)}>
            {hideTests ? "Show test paths" : "Hide test paths"}
          </button>
        )}
      </div>
    </div>
  );
}
