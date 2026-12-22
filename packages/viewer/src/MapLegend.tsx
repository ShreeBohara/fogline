import { useLayoutEffect, useRef } from "react";
import { formatDate, num } from "./facts";
import { type Layer, ramps } from "./map/colors";
import { drawEvidenceSwatch } from "./map/fog";
import { type Counts, type EvidenceFile, EvidenceFiles, ScopeCounts } from "./ScopeCounts";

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

export function MapScope({
  counts,
  layer,
  locator,
  readerOpen,
  evidenceFile,
  onFollow,
}: {
  counts: Counts & { recordedFiles: number[] };
  evidenceFile: (id: number) => EvidenceFile;
  onFollow: (link: HTMLAnchorElement) => void;
  layer: Layer;
  locator: string;
  readerOpen: boolean;
}) {
  const describe = layer === "fog" && counts.scored > 0;
  const positive = counts.recordedFiles.length;
  return (
    <div className="map-scope">
      {locator ? (
        <output className="proof-location">{locator}</output>
      ) : (
        <ScopeCounts
          counts={counts}
          readerOpen={readerOpen}
          zero={describe && positive === 0}
          label={
            describe ? (
              positive === 0 ? (
                <>
                  <strong>No recorded evidence</strong> · 0/100 in all {num(counts.scored)} scored{" "}
                  {counts.scored === 1 ? "file" : "files"}
                </>
              ) : (
                <>
                  <strong>Recorded evidence</strong> · {num(positive)} of {num(counts.scored)}{" "}
                  scored {counts.scored === 1 ? "file" : "files"}
                </>
              )
            ) : undefined
          }
        >
          {describe && positive > 0 && (
            <EvidenceFiles files={counts.recordedFiles} entry={evidenceFile} onFollow={onFollow} />
          )}
        </ScopeCounts>
      )}
    </div>
  );
}

export function MapLegend({
  practiced,
  layer,
  hasMetric,
  treeDate,
  month,
  tests,
  hideTests,
  onHideTests,
}: {
  layer: Layer;
  practiced: boolean;
  hasMetric: boolean;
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
        <span className="metric-title">{conventional?.[2] ?? "Evidence per file"}</span>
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
        {practiced && (
          <span className="practice-key">
            <i aria-hidden="true">✓</i> Practiced code
          </span>
        )}
        <span className="map-size-rule">Current tree · {formatDate(treeDate)} · Area = √lines</span>
        <span className="no-data">{month >= 0 ? "No additions yet" : "No data"}</span>
        {tests > 0 && (
          <button
            className="test-path-filter"
            type="button"
            aria-pressed={hideTests}
            onClick={() => onHideTests(!hideTests)}
          >
            {hideTests ? "Show test paths" : "Hide test paths"}
          </button>
        )}
      </div>
    </div>
  );
}
