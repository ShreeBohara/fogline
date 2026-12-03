import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import caveats from "./bundle/caveats.json";
import type { Bundle, SurvivingColumns } from "./bundle/data";
import { type LoadState, loadBundle, loadSurviving, SUPPORTED_SCHEMA } from "./bundle/load";
import { fileFacts, num } from "./facts";
import { MapView } from "./MapView";
import { type Layer, missingColor, ramps } from "./map/colors";

export function App({ bundleUrl }: { bundleUrl: URL }) {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  useEffect(() => {
    const abort = new AbortController();
    setState({ kind: "loading" });
    loadBundle(bundleUrl, abort.signal).then((s) => {
      if (!abort.signal.aborted) setState(s);
    });
    return () => abort.abort();
  }, [bundleUrl]);
  if (state.kind === "ready") return <Atlas data={state.bundle} bundleUrl={bundleUrl} />;
  const notice =
    state.kind === "none"
      ? ["No bundle loaded", "Run npx fogline inside a git repository to scan it and open its map."]
      : state.kind === "unsupported"
        ? [
            "This bundle needs a different viewer",
            `This viewer reads ${SUPPORTED_SCHEMA}. The bundle uses ${state.schema}.`,
          ]
        : state.kind === "error"
          ? ["The bundle could not be loaded", state.message]
          : ["Opening repository map…", "Reading the bundle."];
  return (
    <main className="notice">
      <Brand />
      <h1>{notice[0]}</h1>
      <p>{notice[1]}</p>
    </main>
  );
}
function Brand() {
  return (
    <div className="brand">
      <span aria-hidden="true" className="brand-mark">
        ≋
      </span>{" "}
      Fogline
    </div>
  );
}
const layerLabels = {
  surviving: "Surviving-line share",
  share: "Estimated added-line share",
  churn: "Churn",
};

function Atlas({ data, bundleUrl }: { data: Bundle; bundleUrl: URL }) {
  const { manifest: m, timeline } = data;
  const [liveOrigins, setLiveOrigins] = useState<SurvivingColumns | "error" | null>(null);
  const files = useMemo(
    () => (liveOrigins && liveOrigins !== "error" ? { ...data.files, ...liveOrigins } : data.files),
    [data.files, liveOrigins],
  );
  useEffect(() => {
    if (!m.options.live_origins) return;
    const abort = new AbortController();
    function request() {
      loadSurviving(bundleUrl, data.files.lines, abort.signal).then(
        (columns) => {
          if (!abort.signal.aborted) setLiveOrigins(columns);
        },
        () => {
          if (!abort.signal.aborted) setLiveOrigins("error");
        },
      );
    }
    if (window.__fogline?.ready) request();
    else window.addEventListener("fogline:ready", request, { once: true, signal: abort.signal });
    return () => abort.abort();
  }, [bundleUrl, data.files.lines, m.options.live_origins]);
  const history = m.options.history === "all";
  const hasSurviving = history && files.surviving_agent !== undefined;
  const hasSurvivingLines = useMemo(
    () => hasSurviving && files.lines.some((lines) => lines > 0),
    [files, hasSurviving],
  );
  const [chosenLayer, setLayer] = useState<Layer | null>(null);
  const layer =
    chosenLayer ??
    (hasSurvivingLines ? "surviving" : history && m.totals.commits_agent > 0 ? "share" : "churn");
  const [tab, setTab] = useState<"map" | "files">("map");
  const [selected, setSelected] = useState<number | null>(null);
  const [page, setPage] = useState(0);
  const [copied, setCopied] = useState("");
  const about = useRef<HTMLDialogElement>(null);
  const aboutButton = useRef<HTMLButtonElement>(null);
  const aboutTitle = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const mapTab = useRef<HTMLButtonElement>(null);
  const filesTab = useRef<HTMLButtonElement>(null);
  const firstFile = useRef<HTMLButtonElement>(null);
  const selectedBy = useRef<HTMLButtonElement | null>(null);
  const previousPage = useRef(page);
  const order = useMemo(
    () =>
      Array.from({ length: data.files.n }, (_, i) => i).sort(
        (a, b) => (data.files.added_agent[b] ?? 0) - (data.files.added_agent[a] ?? 0) || a - b,
      ),
    [data.files],
  );
  const maxChurn = useMemo(
    () => data.files.commits.reduce((a, b) => Math.max(a, b), 0),
    [data.files.commits],
  );
  const hasAdditions = useMemo(
    () => data.files.added.some((lines) => lines > 0),
    [data.files.added],
  );
  const showScale =
    history &&
    {
      surviving: hasSurvivingLines,
      share: hasAdditions,
      churn: maxChurn > 0,
    }[layer];
  const layerChoices: Layer[] = hasSurvivingLines
    ? ["share", "churn", "surviving"]
    : ["share", "churn"];
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.ctrlKey ||
        e.altKey ||
        e.metaKey ||
        about.current?.open ||
        e.target instanceof HTMLInputElement
      )
        return;
      if (e.key === "1") setLayer("share");
      if (e.key === "2") setLayer("churn");
      if (e.key === "3" && hasSurvivingLines) setLayer("surviving");
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [hasSurvivingLines]);
  // Move focus with the DOM update so a later keystroke reaches its target.
  useLayoutEffect(() => {
    if (selected !== null) {
      title.current?.focus();
    } else {
      selectedBy.current?.focus();
      selectedBy.current = null;
    }
  }, [selected]);
  useLayoutEffect(() => {
    // The activated button becomes disabled at either end of the table.
    if (previousPage.current !== page && (page === 0 || (page + 1) * 20 >= files.n)) {
      firstFile.current?.focus();
    }
    previousPage.current = page;
  }, [page, files.n]);
  function pick(i: number, opener = mapTab.current) {
    selectedBy.current = opener;
    if (i === selected) title.current?.focus();
    setSelected(i);
    setCopied("");
  }
  function close() {
    const opener = selectedBy.current;
    if (!opener?.isConnected || (opener === mapTab.current && tab !== "map")) {
      selectedBy.current = tab === "map" ? mapTab.current : filesTab.current;
    }
    setSelected(null);
  }
  const metrics = [
    [num(files.n), "Files"],
    [num(m.totals.lines), "Lines"],
    [history ? num(m.totals.commits) : "Unavailable", "Commits scanned"],
  ];
  const facts = selected === null ? null : fileFacts({ manifest: m, files }, selected);
  return (
    <main className="atlas">
      <header className="mast">
        <Brand />
        <button
          type="button"
          className="about-trigger"
          ref={aboutButton}
          onClick={() => about.current?.showModal()}
        >
          <span aria-hidden="true">ⓘ</span> About this data
        </button>
      </header>
      <section className="overview">
        <div>
          <div className="ref">
            <span aria-hidden="true">⑂</span> {m.repo.head.ref ?? "Detached HEAD"} <span> / </span>
            <code>{m.repo.head.sha.slice(0, 8)}</code>
          </div>
          <h1>{m.repo.name}</h1>
        </div>
        <dl className="metrics">
          {metrics.map(([value, name]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="workspace">
        <div className="workspace-head">
          <h2>Repository map</h2>
          <fieldset className="tabs" aria-label="View">
            {(["map", "files"] as const).map((v) => (
              <button
                type="button"
                key={v}
                ref={v === "map" ? mapTab : filesTab}
                aria-pressed={tab === v}
                onClick={() => setTab(v)}
              >
                {v === "map" ? "Map" : "Files"}
              </button>
            ))}
          </fieldset>
        </div>
        <div className="toolbar">
          <fieldset className="layers" aria-label="Map layer">
            {layerChoices.map((l, i) => (
              <button type="button" key={l} aria-pressed={layer === l} onClick={() => setLayer(l)}>
                <kbd>{i + 1}</kbd> {layerLabels[l]}
              </button>
            ))}
          </fieldset>
          <span className="attribution">
            {history ? (
              <>
                At least <b>{num(m.totals.commits_agent)}</b> agent-attributed{" "}
                {m.totals.commits_agent === 1 ? "commit" : "commits"}
              </>
            ) : (
              "History was skipped"
            )}
          </span>
        </div>
        {m.options.live_origins && !hasSurviving && (
          <p className="history-note" role="status">
            {liveOrigins === "error"
              ? "Surviving-line counts could not be loaded."
              : "Tracing surviving lines…"}
          </p>
        )}
        {(!history || !m.totals.commits_agent) && (
          <p className="history-note">
            {history
              ? "No agent-attributed commits were found in the history scan."
              : "This scan skipped history. File sizes are available. History metrics are unavailable."}
          </p>
        )}
        <div className={selected === null ? "content" : "content with-details"}>
          <div className="primary">
            <div hidden={tab !== "map"}>
              <MapView
                data={data}
                files={files}
                layer={layer}
                selected={selected}
                onSelect={pick}
              />
            </div>
            {tab === "files" && (
              <>
                {/* biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users need to scroll the table horizontally. */}
                <section className="table-wrap" aria-label="File metrics table" tabIndex={0}>
                  <table>
                    <caption>
                      {history
                        ? "Files ordered by agent-attributed added lines"
                        : "Files ordered by path"}
                    </caption>
                    <thead>
                      <tr>
                        {[
                          "Path",
                          "Lines",
                          ...(hasSurviving ? ["Agent-attributed surviving share"] : []),
                          "Estimated added-line share",
                          "Commits",
                          "Last change (UTC)",
                        ].map((t) => (
                          <th key={t} scope="col">
                            {t}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {order.slice(page * 20, page * 20 + 20).map((i, row) => {
                        const f = fileFacts({ manifest: m, files }, i);
                        return (
                          <tr key={i}>
                            <td>
                              <button
                                type="button"
                                ref={row === 0 ? firstFile : undefined}
                                onClick={(e) => pick(i, e.currentTarget)}
                              >
                                {files.path[i]}
                              </button>
                            </td>
                            <td>{f.lines}</td>
                            {hasSurviving && <td>{f.surviving}</td>}
                            <td>{f.share}</td>
                            <td>{f.commits}</td>
                            <td>{f.date}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </section>
                <div className="pagination">
                  <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>
                    Previous
                  </button>
                  <span role="status">
                    {files.n
                      ? `${num(page * 20 + 1)}–${num(Math.min(files.n, page * 20 + 20))} of ${num(files.n)}`
                      : "0 files"}
                  </span>
                  <button
                    type="button"
                    disabled={(page + 1) * 20 >= files.n}
                    onClick={() => setPage(page + 1)}
                  >
                    Next
                  </button>
                </div>
              </>
            )}
          </div>
          {selected !== null && facts && (
            <aside className="details">
              <div className="details-head">
                <h3 ref={title} tabIndex={-1}>
                  File details
                </h3>
                <button type="button" onClick={close} aria-label="Close file details">
                  ×
                </button>
              </div>
              <p className="filepath">{files.path[selected]}</p>
              <dl>
                {[
                  ["Language", facts.lang],
                  ["Lines", facts.lines],
                  ...(hasSurviving
                    ? [
                        ["Agent-attributed share of surviving lines", facts.surviving],
                        ...facts.origins,
                      ]
                    : []),
                  ["Estimated agent-attributed share of added lines", facts.share],
                  ["Commits", facts.commits],
                  ["Last change (UTC)", facts.date],
                ].map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(files.path[selected] ?? "");
                    setCopied("Copied");
                  } catch {
                    setCopied("Select the path above to copy it.");
                  }
                }}
              >
                Copy path
              </button>
              <span role="status">{copied}</span>
            </aside>
          )}
        </div>
        {tab === "map" && (
          <footer className="legend">
            <div>
              <strong>
                {layer === "share"
                  ? "Estimated agent-attributed share of added lines"
                  : layer === "surviving"
                    ? "Agent-attributed share of surviving lines"
                    : "Commits per file · log scale"}
              </strong>
              <div className="scale">
                {showScale && (
                  <>
                    <span>{layer === "churn" ? "1" : "0%"}</span>
                    <div aria-hidden="true">
                      {ramps[layer].map((c) => (
                        <i key={c} style={{ backgroundColor: c }} />
                      ))}
                    </div>
                    <span>{layer === "churn" ? num(maxChurn) : "100%"}</span>
                  </>
                )}
                <span className="legend-missing">
                  <i
                    className="swatch"
                    aria-hidden="true"
                    style={{ backgroundColor: missingColor }}
                  />
                  No data
                </span>
              </div>
            </div>
            <span className="map-help">Area = lines · Scroll to zoom · Drag to pan</span>
          </footer>
        )}
      </section>
      {timeline.t.length > 0 && (
        <div className="history-strip">
          <span>Monthly commits</span>
          <div className="spark" aria-hidden="true">
            {timeline.commits.slice(-48).map((c, i, cs) => (
              <i
                key={timeline.t[timeline.t.length - cs.length + i]}
                style={{ height: `${10 + (90 * c) / Math.max(1, ...cs)}%` }}
              />
            ))}
          </div>
          <span>{timeline.t.at(-1)}</span>
        </div>
      )}
      <dialog
        ref={about}
        className="about"
        aria-labelledby={aboutTitle}
        onClose={() => aboutButton.current?.focus()}
      >
        <form method="dialog">
          <button aria-label="Close about this data" type="submit">
            Close
          </button>
        </form>
        <h2 id={aboutTitle}>About this data</h2>
        <ul>
          {m.caveats.map((c) => (
            <li key={c}>{Object.hasOwn(caveats, c) ? caveats[c as keyof typeof caveats] : c}</li>
          ))}
        </ul>
      </dialog>
    </main>
  );
}
