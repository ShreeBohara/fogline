import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { About } from "./About";
import type { Bundle } from "./bundle/data";
import { type LoadState, loadBundle, SUPPORTED_SCHEMA } from "./bundle/load";
import { useMapIndices } from "./bundle/useMapIndices";
import { CodeReader } from "./CodeReader";
import { ConnectionBar } from "./ConnectionBar";
import { calendarMonths } from "./calendar";
import { atMonth, playback, priorities } from "./evidence";
import { FileTable } from "./FileTable";
import { survivingShare } from "./facts";
import { HistoryBar } from "./HistoryBar";
import { MapView } from "./MapView";
import { type Layer, ramps } from "./map/colors";
import { type Node, tree } from "./map/layout";
import { enteredRanges, rangeFiles, rangeKey, readRanges } from "./map/ranges";
import { useRoute } from "./map/route";
import { ReadingGuide } from "./ReadingGuide";
import { destinations, Search } from "./Search";
import { filterPaths, OUTLINE_PAGE, relatedFiles } from "./structure";

function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark" aria-hidden="true">
        ≋
      </span>
      Fogline
    </div>
  );
}
export function App({ bundleUrl }: { bundleUrl: URL }) {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  useEffect(() => {
    const a = new AbortController();
    loadBundle(bundleUrl, a.signal).then((s) => {
      if (!a.signal.aborted) setState(s);
    });
    return () => a.abort();
  }, [bundleUrl]);
  if (state.kind === "ready") return <Atlas data={state.bundle} bundleUrl={bundleUrl} />;
  const message =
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
      <h1>{message[0]}</h1>
      <p>{message[1]}</p>
    </main>
  );
}

const names: Record<Layer, string> = {
  fog: "Evidence",
  surviving: "Surviving lines",
  risk: "Risk",
  churn: "Churn",
  ownership: "Ownership",
  share: "Added lines",
};
const legends: Record<Layer, [string, string, string]> = {
  fog: ["Little evidence", "Strong", "Estimated evidence of understanding"],
  surviving: ["0%", "100%", "Agent-attributed surviving lines"],
  share: ["0%", "100%", "Estimated agent-attributed additions"],
  risk: ["Lower", "Higher", "Priority from evidence, changes and local imports"],
  churn: ["1 commit", "Most", "Changing commits · logarithmic scale"],
  ownership: ["0%", "100%", "Largest recorded address’s share of changing commits"],
};
const keys: Layer[] = ["share", "churn", "surviving", "fog", "risk", "ownership"];
function Atlas({ data, bundleUrl }: { data: Bundle; bundleUrl: URL }) {
  const { manifest: m, timeline } = data;
  const { route, go } = useRoute();
  const { files, structure, structureError, originsError, indexing, guidePending, originsPending } =
    useMapIndices(data, bundleUrl);
  const [search, setSearch] = useState(false),
    [about, setAbout] = useState(false);
  const [guide, setGuide] = useState(() => matchMedia("(min-width: 900px)").matches);
  const [phone, setPhone] = useState(() => matchMedia("(max-width: 620px)").matches);
  useEffect(() => {
    const rail = matchMedia("(min-width: 900px)");
    const narrow = matchMedia("(max-width: 620px)");
    const railChanged = () => setGuide(rail.matches);
    const phoneChanged = () => setPhone(narrow.matches);
    rail.addEventListener("change", railChanged);
    narrow.addEventListener("change", phoneChanged);
    return () => {
      rail.removeEventListener("change", railChanged);
      narrow.removeEventListener("change", phoneChanged);
    };
  }, []);
  const firstFocus = useRef<HTMLElement | null>(null);
  const aboutButton = useRef<HTMLButtonElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const searchFromReader = useRef<HTMLElement | null>(null);
  const guideButton = useRef<HTMLButtonElement>(null);
  const dismissGuide = useCallback(() => {
    setGuide(false);
    guideButton.current?.focus();
  }, []);
  const options = m.options;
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
  const root = useMemo(
    () => tree(data.files, route.generated, true),
    [data.files, route.generated],
  );
  const folders = useMemo(() => {
    const dirs = new Map<string, Node>();
    function add(n: Node) {
      if (n.index !== null) return;
      dirs.set(n.path, n);
      for (const c of n.children) add(c);
    }
    add(root);
    return dirs;
  }, [root]);
  const folder = useMemo(() => {
    const drawn = folders.get(route.folder);
    if (drawn) return drawn;
    // Search includes folders whose children are all empty, binary or hidden by the map scope.
    if (data.files.path.some((p) => p.startsWith(`${route.folder}/`)))
      return {
        name: route.folder.split("/").at(-1) ?? "",
        path: route.folder,
        index: null,
        weight: 0,
        files: 0,
        children: [],
      } satisfies Node;
    return root;
  }, [root, folders, route.folder, data.files.path]);
  const ranges = useMemo(
    () => readRanges(route.range, folder.path, folders),
    [route.range, folder.path, folders],
  );
  const lastRange = ranges.at(-1);
  const range = lastRange?.path === folder.path ? lastRange : undefined;
  const members = useMemo(() => (range ? rangeFiles(range) : null), [range]);
  const trail = useMemo(() => {
    const crumbs: { label: string; folder: string; range: string }[] = [];
    const parts = folder.path.split("/").filter(Boolean);
    const parents: Node[] = [];
    for (let i = 0; i <= parts.length; i++) {
      const dir = parts.slice(0, i).join("/");
      crumbs.push({ label: parts[i - 1] ?? m.repo.name, folder: dir, range: rangeKey(parents) });
      for (const n of ranges.filter((r) => r.path === dir)) {
        parents.push(n);
        crumbs.push({ label: `Range · ${n.name}`, folder: dir, range: rangeKey(parents) });
      }
    }
    return crumbs;
  }, [folder.path, ranges, m.repo.name]);
  const pathIds = useMemo(() => new Map(data.files.path.map((p, i) => [p, i])), [data.files.path]);
  const id = pathIds.get(route.file) ?? null;
  const missingFile = id === null && route.file;
  const missingFolder = route.folder !== folder.path && route.folder;
  const missingRange = !!route.range && !ranges.length;
  const blankIncoming = useMemo(() => new Uint32Array(files.n), [files.n]);
  const counts = structure?.counts ?? blankIncoming;
  const model = useMemo(() => priorities(data, files, counts), [data, files, counts]);
  const history = useMemo(() => playback(timeline.regions), [timeline.regions]);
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
  const connectionsOpen = id !== null && route.panel === "structure" && !!route.connection;
  const incoming = route.outline === "incoming";
  const related = useMemo(() => {
    if (!connectionsOpen || id === null || !structure) return [];
    return relatedFiles(structure, id, incoming);
  }, [connectionsOpen, id, incoming, structure]);
  const target = pathIds.get(route.connection) ?? -1;
  const connection = useMemo(() => {
    if (!connectionsOpen || id === null || !related.includes(target)) return null;
    function endpoint(i: number) {
      const flags = files.flags[i] ?? 0;
      let noArea = "";
      if (flags & 1) noArea = "Binary file";
      else if (flags & 8) noArea = "Symbolic link";
      else if (!files.lines[i]) noArea = "0 lines";
      else if (!route.generated && flags & 6) noArea = "Hidden by the generated/vendor filter";
      return { id: i, path: files.path[i] ?? "", noArea };
    }
    const selected = endpoint(id);
    const other = endpoint(target);
    return incoming ? { from: other, to: selected } : { from: selected, to: other };
  }, [connectionsOpen, id, related, target, files, route.generated, incoming]);
  const visibleView = connectionsOpen ? "map" : route.view;
  const mapFolder = useMemo(() => {
    if (!connectionsOpen) return range ?? folder;
    if (!connection) return root;
    const a = connection.from.path.split("/").slice(0, -1);
    const b = connection.to.path.split("/").slice(0, -1);
    let same = 0;
    while (same < a.length && a[same] === b[same]) same++;
    return folders.get(a.slice(0, same).join("/")) ?? root;
  }, [connection, connectionsOpen, folder, folders, root, range]);
  const returnToStructure = useCallback(() => go({ connection: "", connectionCamera: "" }), [go]);
  const index = useMemo(
    () => (search ? destinations(files.path, structure) : []),
    [search, files.path, structure],
  );
  const scope = useMemo(() => {
    const prefix = folder.path ? `${folder.path}/` : "";
    let total = 0,
      hidden = 0;
    const ids: number[] = [];
    for (const [i, p] of files.path.entries()) {
      if (members ? !members.has(i) : !p.startsWith(prefix)) continue;
      total++;
      if ((files.flags[i] ?? 0) & 6) {
        hidden++;
        if (!route.generated) continue;
      }
      ids.push(i);
    }
    return {
      ids,
      hidden,
      total,
      members,
      mapped: range?.files ?? folder.files,
      generated: route.generated,
      folder: folder.path,
    };
  }, [files.path, files.flags, folder.path, folder.files, route.generated, members, range]);
  const hasMetric = useMemo(() => values.some((v) => v !== null), [values]);
  const pickFile = (i: number, line = 1, opener?: HTMLElement) => {
    if (id === null) {
      const active = opener ?? document.activeElement;
      firstFocus.current =
        active instanceof HTMLElement && !active.closest("dialog") && active !== document.body
          ? active
          : searchButton.current;
    }
    go({
      file: files.path[i] ?? "",
      line,
      panel: "code",
      outline: "symbols",
      outlinePage: 0,
      outlineFilter: "",
      outlineRow: 0,
    });
  };
  const previousFile = useRef(id);
  useLayoutEffect(() => {
    if (id === null && previousFile.current !== null) {
      const el = firstFocus.current;
      // The connection view temporarily unmounts the guide and file table.
      const origin = el?.isConnected ? el : el?.id ? document.getElementById(el.id) : null;
      (origin && !origin.closest("dialog") ? origin : searchButton.current)?.focus();
      firstFocus.current = null;
    }
    previousFile.current = id;
  }, [id]);
  const close = useCallback(() => go({ file: "", line: 1, panel: "code" }), [go]);
  const changeFolder = useCallback(
    (path: string, range = "") =>
      go({ folder: path, range, file: "", line: 1, camera: "", filter: "", page: 0 }),
    [go],
  );
  const setMonth = useCallback(
    (value: string, replace: boolean) => go({ month: value }, replace),
    [go],
  );
  const setCamera = useCallback(
    (camera: string, replace = true) =>
      go(connectionsOpen ? { connectionCamera: camera } : { camera }, replace),
    [go, connectionsOpen],
  );
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.defaultPrevented || search || about || e.altKey || e.isComposing) return;
      if (
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") ||
        (e.key === "/" && !(e.target instanceof HTMLInputElement))
      ) {
        e.preventDefault();
        searchFromReader.current =
          e.target instanceof HTMLElement && e.target.closest(".reader") ? e.target : null;
        setSearch(true);
        return;
      }
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.ctrlKey ||
        e.metaKey
      )
        return;
      const k = keys[Number(e.key) - 1];
      if (k && available.includes(k)) go({ layer: k, month: "" });
      if (e.key === "Escape") {
        if (connectionsOpen) returnToStructure();
        else if (id !== null) close();
        else if (phone && guide) dismissGuide();
        else if (trail.length > 1) {
          const parent = trail[trail.length - 2];
          if (parent) changeFolder(parent.folder, parent.range);
        } else if (guide) dismissGuide();
      }
      if (e.key === "0") changeFolder("");
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [
    search,
    about,
    id,
    trail,
    changeFolder,
    available,
    go,
    close,
    phone,
    guide,
    dismissGuide,
    connectionsOpen,
    returnToStructure,
  ]);
  const crumbs = connectionsOpen
    ? [
        { label: m.repo.name, folder: "", range: "" },
        ...mapFolder.path
          .split("/")
          .filter(Boolean)
          .map((label, i, parts) => ({
            label,
            folder: parts.slice(0, i + 1).join("/"),
            range: "",
          })),
      ]
    : trail;
  const crumbBar = useRef<HTMLElement>(null);
  const currentCrumb = crumbs.at(-1);
  useLayoutEffect(() => {
    const bar = crumbBar.current;
    if (!bar || !currentCrumb) return;
    // Keep the current location visible on entry and rotation. The remaining
    // ancestors stay reachable by swiping the trail or tabbing backwards.
    const showOverflow = () => {
      bar.toggleAttribute("data-scrolled", bar.scrollLeft > 1);
    };
    const revealCurrent = () => {
      bar.scrollLeft = bar.scrollWidth;
      showOverflow();
    };
    revealCurrent();
    const size = new ResizeObserver(revealCurrent);
    size.observe(bar);
    bar.addEventListener("scroll", showOverflow, { passive: true });
    return () => {
      size.disconnect();
      bar.removeEventListener("scroll", showOverflow);
    };
  }, [currentCrumb]);
  const [low, high, description] = legends[layer];
  return (
    <main className="atlas">
      <header className="mast">
        <Brand />
        <i className="mast-divider" />
        <div className="repo-lockup">
          <strong>{m.repo.name}</strong>
          <span>
            {m.repo.head.ref ?? "Detached HEAD"} <code>{m.repo.head.sha.slice(0, 7)}</code>
          </span>
        </div>
        <div className="mast-actions">
          <button
            type="button"
            className="search-trigger"
            ref={searchButton}
            aria-label="Search repository"
            onClick={() => {
              searchFromReader.current = null;
              setSearch(true);
            }}
          >
            <span className="magnifier" aria-hidden="true" />
            <span>Search repository</span>
            <kbd>/</kbd>
          </button>
          <button
            type="button"
            ref={aboutButton}
            className="info-trigger"
            aria-label="About this data"
            title="About this data"
            onClick={() => setAbout(true)}
          >
            i
          </button>
        </div>
      </header>
      <div className="map-heading">
        <div>
          <nav className="breadcrumbs" aria-label="Folder path" ref={crumbBar}>
            {crumbs.map((crumb, i) => (
              <span key={JSON.stringify([crumb.folder, crumb.range])}>
                {i > 0 && <em>/</em>}
                <button
                  type="button"
                  aria-current={i === crumbs.length - 1 ? "location" : undefined}
                  onClick={() => changeFolder(crumb.folder, crumb.range)}
                >
                  {crumb.label}
                </button>
              </span>
            ))}
          </nav>
          <h1>
            {connectionsOpen
              ? "Local imports"
              : range
                ? range.name
                : folder === root
                  ? "Repository atlas"
                  : folder.name}
          </h1>
        </div>
        <div className="map-settings">
          <label className="layer-select">
            <span>Layer</span>
            <select
              aria-label="Map layer"
              value={layer}
              onChange={(e) => go({ layer: e.target.value as Layer, month: "" })}
            >
              {available.map((l) => (
                <option value={l} key={l}>
                  {month < 0
                    ? names[l]
                    : l === "share"
                      ? `Added lines · ${route.month}`
                      : `${names[l]} · present`}
                </option>
              ))}
            </select>
          </label>
          <div className="view-switch">
            {(["map", "files"] as const).map((v) => (
              <button
                type="button"
                key={v}
                aria-pressed={visibleView === v}
                onClick={(e) => {
                  if (id !== null) firstFocus.current = e.currentTarget;
                  if (phone) setGuide(false);
                  go({ view: v, file: "", line: 1, panel: "code" });
                }}
              >
                {v === "map" ? "Map" : "Files"}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="guide-trigger"
            ref={guideButton}
            aria-expanded={guide && id === null}
            title="Look here first"
            onClick={(e) => {
              if (id === null) setGuide(!guide);
              else {
                firstFocus.current = e.currentTarget;
                close();
                setGuide(true);
              }
            }}
          >
            <span aria-hidden="true">☷</span>
            <span className="guide-label">{phone ? "Start here" : "Guide"}</span>
          </button>
        </div>
      </div>
      <div className={`workspace ${guide && !connectionsOpen ? "guide-open" : ""}`}>
        <section
          className={`map-pane${connectionsOpen ? " with-connection" : ""}`}
          aria-label="Repository exploration"
          inert={phone && !connectionsOpen && (guide || id !== null)}
        >
          {connectionsOpen && (
            <ConnectionBar
              file={route.file}
              other={route.connection}
              incoming={incoming}
              paths={files.path}
              related={related}
              filter={route.outlineFilter}
              connection={connection}
              loading={indexing}
              onBack={returnToStructure}
              onChange={(connection, outlineFilter = route.outlineFilter) => {
                const target = pathIds.get(connection);
                const matches = filterPaths(related, files.path, outlineFilter);
                const index = target === undefined ? -1 : matches.indexOf(target);
                if (index < 0) return;
                go({
                  connection,
                  connectionCamera: "",
                  outlineFilter,
                  outlinePage: Math.floor(index / OUTLINE_PAGE),
                  outlineRow: (index % OUTLINE_PAGE) + 1,
                });
              }}
            />
          )}
          {visibleView === "map" ? (
            <MapView
              root={mapFolder}
              files={files}
              selected={id}
              connection={connection}
              values={values}
              layer={layer}
              camera={connectionsOpen ? route.connectionCamera : route.camera}
              onCamera={setCamera}
              onPick={(cell) => {
                const n = cell.node;
                if (n.index !== null) pickFile(n.index);
                else changeFolder(n.path, rangeKey([...ranges, ...enteredRanges(cell)]));
              }}
            />
          ) : (
            <FileTable
              key={JSON.stringify([folder.path, route.range])}
              data={data}
              files={files}
              scope={scope.ids}
              month={month >= 0 ? route.month : ""}
              layer={layer}
              values={values}
              query={route.filter}
              requestedPage={route.page}
              onQuery={(filter) => go({ filter, page: 0 }, true)}
              onPage={(page) => go({ page })}
              onPick={pickFile}
            />
          )}
          {visibleView === "map" && (
            <div className="map-caption">
              <div className="legend">
                <span className="metric-title">
                  {layer === "fog"
                    ? "Hatching marks little evidence of human engagement."
                    : description}
                </span>
                {hasMetric && (
                  <>
                    <span className={layer === "fog" ? "hatch-key" : undefined}>{low}</span>
                    <span aria-hidden="true" className="ramp">
                      {ramps[layer].map((c) => (
                        <i key={c} style={{ background: c }} />
                      ))}
                    </span>
                    <span>{high}</span>
                  </>
                )}
                <span className="no-data">{month >= 0 ? "No additions yet" : "No data"}</span>
              </div>
            </div>
          )}
        </section>
        {guide && !connectionsOpen && (
          <ReadingGuide
            key={JSON.stringify([folder.path, route.range, route.generated])}
            files={files}
            order={model.order}
            counts={counts}
            indexed={!!structure}
            evidenceAvailable={!!timeline.regions}
            pending={guidePending}
            originsPending={originsPending}
            historical={month >= 0}
            covered={id !== null}
            scope={scope}
            onClose={dismissGuide}
            onPick={pickFile}
            onScopeChange={(generated) => go({ generated, range: "", camera: "", page: 0 })}
          />
        )}
        {id !== null && !connectionsOpen && (
          <CodeReader
            key={`${m.repo.head.sha}:${id}`}
            id={id}
            data={data}
            files={files}
            score={model.fog[id] ?? null}
            colour={route.colour}
            wrap={route.wrap}
            setWrap={(wrap) => go({ wrap })}
            setColour={(colour) => go({ colour })}
            sourceAvailable={options.source === true}
            panel={route.panel}
            setPanel={(panel) => go({ panel })}
            historyMonth={month >= 0 ? route.month : ""}
            outline={route}
            onOutline={go}
            onMap={(outline, target) =>
              go({
                outline,
                panel: "structure",
                connection: files.path[target] ?? "",
                connectionCamera: "",
              })
            }
            line={route.line}
            bundleUrl={bundleUrl}
            structure={structure}
            structureLoading={indexing}
            onClose={close}
            onLine={(line) => go({ line }, true)}
            onFile={pickFile}
          />
        )}
      </div>
      {(missingFile ||
        missingFolder ||
        missingRange ||
        originsError ||
        structureError ||
        m.repo.shallow ||
        m.options.history === "none") && (
        <div className="data-status" role="status">
          {(missingFile || missingFolder) && (
            <span>
              {missingFile ? "File" : "Folder"} <code>{missingFile || missingFolder}</code> is
              absent at revision <code>{m.repo.head.sha.slice(0, 8)}</code>.{" "}
              <button
                type="button"
                onClick={() =>
                  go(
                    {
                      ...(missingFile && {
                        file: "",
                        line: 1,
                        panel: "code" as const,
                        connection: "",
                      }),
                      ...(missingFolder && { folder: "", range: "", camera: "", page: 0 }),
                    },
                    true,
                  )
                }
              >
                Clear missing path
              </button>{" "}
            </span>
          )}
          {missingRange && !missingFolder && (
            <span>
              This range is unavailable at this revision.{" "}
              <button type="button" onClick={() => changeFolder(folder.path)}>
                Clear range
              </button>{" "}
            </span>
          )}
          {originsError ? "Surviving-line counts could not be loaded. " : ""}
          {structureError ? "Structure index unavailable. " : ""}
          {m.options.history === "none"
            ? "History was skipped."
            : m.repo.shallow
              ? "Shallow clone. Earlier line origins and surviving-line totals are unavailable."
              : ""}
        </div>
      )}
      <HistoryBar
        calendar={calendar}
        available={!!timeline.regions}
        month={route.month}
        onMonth={setMonth}
      />
      {search && (
        <Search
          items={index}
          initial=""
          onClose={() => {
            setSearch(false);
            requestAnimationFrame(() => {
              const origin = searchFromReader.current;
              if (origin?.isConnected) origin.focus({ preventScroll: true });
              else searchButton.current?.focus();
            });
          }}
          onPick={(d) => {
            setSearch(false);
            if (d.folder) {
              changeFolder(d.path);
              requestAnimationFrame(() => searchButton.current?.focus());
            } else {
              const i = pathIds.get(d.path);
              if (i !== undefined) pickFile(i, d.line);
            }
          }}
        />
      )}
      {about && (
        <About
          caveatIds={m.caveats}
          date={m.repo.head.committed_at}
          onClose={() => {
            setAbout(false);
            requestAnimationFrame(() => aboutButton.current?.focus());
          }}
        />
      )}
    </main>
  );
}
