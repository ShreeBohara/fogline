import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { About } from "./About";
import { AtlasMast, AtlasToolbar, Brand } from "./AtlasNavigation";
import type { Bundle } from "./bundle/data";
import { type LoadState, loadBundle, SUPPORTED_SCHEMA } from "./bundle/load";
import { useMapIndices } from "./bundle/useMapIndices";
import { CodeReader } from "./CodeReader";
import { ConnectionBar } from "./ConnectionBar";
import { FileTable } from "./FileTable";
import { evidencePoints, quantity } from "./facts";
import { HistoryBar } from "./HistoryBar";
import { Trouble } from "./land/Trouble";
import { MapLegend, MapScope } from "./MapLegend";
import { MapView } from "./MapView";
import { type Layer, metricSummary } from "./map/colors";
import { testPath } from "./map/layout";
import { practicedFunction, practiceIndex } from "./map/practice";
import { enteredRanges, rangeKey } from "./map/ranges";
import { routeHash, useRoute } from "./map/route";
import { useAtlasDirectory } from "./map/useAtlasDirectory";
import { useAtlasLayers } from "./map/useAtlasLayers";
import { ReadingGuide } from "./ReadingGuide";
import { destinations, Search } from "./Search";
import { filterPaths, OUTLINE_PAGE, relatedFiles, type SymbolSpan } from "./structure";
import { useProofs } from "./useProofs";

/**
 * `?look=land` in the address opens the new map while it grows beside this one. Its code is a
 * file of its own, so nothing here gets larger or slower without the switch.
 */
const landLook = new URLSearchParams(window.location.search).get("look") === "land";
const landCode = landLook ? import("./land/Land") : null;
const Land = lazy(async () => ({
  default: (landCode ? await landCode : await import("./land/Land")).Land,
}));
/** The colour of the water at night, so that nothing flashes before the land is there. */
const beforeLand = <div style={{ height: "100%", background: "#0a1a1d" }} />;
const withoutLand = (
  <main className="notice">
    <Brand />
    <h1>The map could not be drawn</h1>
    <p>Something in the new map failed. Reload the page to try again.</p>
  </main>
);

export function App({ bundleUrl }: { bundleUrl: URL }) {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  useEffect(() => {
    const a = new AbortController();
    loadBundle(bundleUrl, a.signal).then((s) => {
      if (!a.signal.aborted) setState(s);
    });
    return () => a.abort();
  }, [bundleUrl]);
  if (landLook && state.kind === "loading") return beforeLand;
  if (landLook && state.kind === "ready")
    return (
      <Trouble instead={withoutLand}>
        <Suspense fallback={beforeLand}>
          <Land data={state.bundle} bundleUrl={bundleUrl} />
        </Suspense>
      </Trouble>
    );
  if (state.kind === "ready") return <Atlas data={state.bundle} bundleUrl={bundleUrl} />;
  const message =
    state.kind === "none"
      ? ["No bundle loaded", "Run npx kenmap inside a git repository to scan it and open its map."]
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

const keys: Layer[] = ["share", "churn", "surviving", "fog", "risk", "ownership"];
function Atlas({ data, bundleUrl }: { data: Bundle; bundleUrl: URL }) {
  const { manifest: m, timeline } = data;
  const { route, go } = useRoute();
  const [search, setSearch] = useState(false),
    [about, setAbout] = useState(false);
  const [guide, setGuide] = useState(() => matchMedia("(min-width: 900px)").matches);
  const [phone, setPhone] = useState(() => matchMedia("(max-width: 620px)").matches);
  const { files, structure, structureError, originsError, indexing, guidePending } = useMapIndices(
    data,
    bundleUrl,
    guide || search || !!route.file || route.layer === "risk" || route.view === "files",
  );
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
  const practiceRequest = useRef<{ file: number; line: number } | null>(null);
  const consumePractice = useCallback((file: number, line: number) => {
    const pending = practiceRequest.current;
    if (!pending || pending.file !== file || pending.line !== line) return false;
    practiceRequest.current = null;
    return true;
  }, []);
  const aboutButton = useRef<HTMLButtonElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const searchFromReader = useRef<HTMLElement | null>(null);
  const guideButton = useRef<HTMLButtonElement>(null);
  const dismissGuide = useCallback(() => {
    setGuide(false);
    guideButton.current?.focus();
  }, []);
  const options = m.options;
  const {
    verifiedByFile,
    ranges: proofRanges,
    starters,
    proofsUnavailable,
  } = useProofs(bundleUrl, m.repo.head.sha);
  const hasPractice = useMemo(
    () => practiceIndex(files.path, verifiedByFile),
    [files.path, verifiedByFile],
  );
  const [located, setLocated] = useState<{ id: number; proof?: SymbolSpan } | null>(null);
  const { available, layer, calendar, month, model, counts, values } = useAtlasLayers(
    data,
    files,
    structure,
    route,
    verifiedByFile,
  );
  const { root, folders, folder, range, ranges, trail, scope } = useAtlasDirectory(
    data,
    files,
    route,
  );
  const resolvedStarters = useMemo(
    () =>
      starters.flatMap(({ file, symbol }) => {
        const span = structure?.byFile.get(file)?.symbols.find((s) => s.name === symbol);
        if (!span || (span.kind !== "function" && span.kind !== "method")) return [];
        return [
          {
            file,
            symbol,
            first: span.start,
            practiced: practicedFunction(proofRanges.get(file), span),
          },
        ];
      }),
    [starters, structure, proofRanges],
  );
  const eligibleStarters = useMemo(() => {
    const included = resolvedStarters.filter(
      ({ file, practiced }) =>
        !practiced &&
        (scope.generated || !((files.flags[file] ?? 0) & 6)) &&
        (!scope.hideTests || !testPath(files.path[file] ?? "")),
    );
    const inScope = ({ file }: { file: number }) =>
      scope.members
        ? scope.members.has(file)
        : !scope.folder || !!files.path[file]?.startsWith(`${scope.folder}/`);
    return { local: included.filter(inScope), all: included };
  }, [resolvedStarters, scope, files]);
  const pathIds = useMemo(() => new Map(data.files.path.map((p, i) => [p, i])), [data.files.path]);
  const id = pathIds.get(route.file) ?? null;
  useLayoutEffect(() => {
    const pending = practiceRequest.current;
    if (pending && (id !== pending.file || route.line !== pending.line || route.panel !== "code"))
      practiceRequest.current = null;
  }, [id, route.line, route.panel]);
  const missingFile = id === null && route.file;
  const missingFolder = route.folder !== folder.path && route.folder;
  const missingRange = !!route.range && !ranges.length;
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
  const locatedFile =
    located &&
    id === null &&
    !connectionsOpen &&
    (files.path[located.id] ?? "").split("/").slice(0, -1).join("/") === mapFolder.path
      ? located
      : null;
  const locatedScore = locatedFile && model.fog[locatedFile.id];
  const locator = locatedFile
    ? [
        `Outlined file · ${files.path[locatedFile.id]?.split("/").at(-1)}`,
        locatedFile.proof &&
          `Project test passed · ${locatedFile.proof.name} · practiced L${locatedFile.proof.start}–${locatedFile.proof.end}`,
        layer === "fog" && locatedScore != null
          ? `${evidencePoints(locatedScore)}/100 file evidence`
          : metricSummary(layer, values[locatedFile.id]),
        layer === "churn" && quantity(files.commits[locatedFile.id] ?? 0, "changing commit"),
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  const hasMetric = useMemo(() => values.some((v) => v !== null), [values]);
  const evidenceScope = useMemo(() => {
    let scored = 0;
    const practiced: number[] = [];
    const otherEvidence: number[] = [];
    for (const i of scope.ids) {
      if ((files.lines[i] ?? 0) <= 0 || (files.flags[i] ?? 0) & 9) continue;
      const value = model.fog[i];
      if (value == null) continue;
      scored++;
      if (value > 0) (proofRanges.has(i) ? practiced : otherEvidence).push(i);
    }
    return {
      scored,
      recordedFiles: practiced.concat(otherEvidence),
      mapped: scope.mapped,
      included: scope.ids.length,
      tracked: scope.total,
    };
  }, [scope, model.fog, files.lines, files.flags, proofRanges]);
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
      const disclosure = origin?.closest(".recorded-files")?.closest("details");
      if (disclosure) disclosure.open = true;
      (origin && !origin.closest("dialog") ? origin : searchButton.current)?.focus();
      firstFocus.current = null;
    }
    previousFile.current = id;
  }, [id]);
  const close = useCallback(() => go({ file: "", line: 1, panel: "code" }), [go]);
  const changeFolder = useCallback(
    (path: string, range = "", camera = "") =>
      go({ folder: path, range, file: "", line: 1, camera, filter: "", page: 0 }),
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
      if (
        e.defaultPrevented ||
        search ||
        about ||
        e.altKey ||
        e.isComposing ||
        document.querySelector(".kenmap dialog[open]")
      )
        return;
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

  return (
    <main className="atlas">
      <AtlasMast
        repo={m.repo}
        searchButton={searchButton}
        aboutButton={aboutButton}
        onSearch={() => {
          searchFromReader.current = null;
          setSearch(true);
        }}
        onAbout={() => setAbout(true)}
      />
      <AtlasToolbar
        crumbs={crumbs}
        heading={
          connectionsOpen
            ? "Local imports"
            : (range?.name ?? (folder === root ? "Repository atlas" : folder.name))
        }
        changeFolder={changeFolder}
        layer={layer}
        available={available}
        month={month < 0 ? "" : route.month}
        visibleView={visibleView}
        onLayer={(layer) => go({ layer, month: "" })}
        onView={(v, button) => {
          if (id !== null) firstFocus.current = button;
          if (phone) setGuide(false);
          go({ view: v, file: "", line: 1, panel: "code" });
        }}
        guideButton={guideButton}
        guideOpen={guide && id === null}
        phone={phone}
        onGuide={(button) => {
          if (id === null) setGuide(!guide);
          else {
            firstFocus.current = button;
            close();
            setGuide(true);
          }
        }}
      />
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
          {visibleView === "map" && (
            <MapScope
              key={JSON.stringify([
                folder.path,
                route.range,
                route.generated,
                route.hideTests,
                layer,
              ])}
              counts={evidenceScope}
              readerOpen={id !== null && !connectionsOpen}
              layer={layer}
              locator={locator}
              evidenceFile={(file) => {
                const path = files.path[file] ?? "";
                const practice = proofRanges.get(file)?.[0];
                return {
                  path,
                  score: evidencePoints(model.fog[file] ?? 0),
                  practice,
                  href: routeHash({
                    ...route,
                    file: path,
                    line: practice?.first ?? 1,
                    panel: practice && options.source ? "code" : "facts",
                    connection: "",
                    kind: "",
                  }),
                };
              }}
              onFollow={(link) => {
                if (id === null) firstFocus.current = link;
                else
                  document.querySelector<HTMLElement>(".reader h2")?.focus({ preventScroll: true });
              }}
            />
          )}
          {visibleView === "map" ? (
            <MapView
              historical={month >= 0}
              root={mapFolder}
              files={files}
              selected={id}
              located={locatedFile?.id ?? null}
              practiced={locatedFile?.proof ?? null}
              hasPractice={hasPractice}
              connection={connection}
              values={values}
              layer={layer}
              camera={connectionsOpen ? route.connectionCamera : route.camera}
              onCamera={setCamera}
              onExitReader={id !== null && !connectionsOpen ? close : undefined}
              onAscend={
                trail.length > 1
                  ? (camera) => {
                      const parent = trail.at(-2);
                      if (parent) changeFolder(parent.folder, parent.range, camera);
                    }
                  : undefined
              }
              onPick={(cell, practice) => {
                setLocated(null);
                const n = cell.node;
                if (n.index !== null)
                  pickFile(n.index, practice ? proofRanges.get(n.index)?.[0]?.first : 1);
                else changeFolder(n.path, rangeKey([...ranges, ...enteredRanges(cell)]));
              }}
            />
          ) : (
            <FileTable
              key={JSON.stringify([folder.path, route.range])}
              data={data}
              files={files}
              scope={scope.ids}
              counts={evidenceScope}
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
            <MapLegend
              practiced={layer === "fog" && hasPractice(mapFolder)}
              layer={layer}
              hasMetric={hasMetric}
              treeDate={m.repo.head.committed_at}
              month={month}
              tests={scope.members ? 0 : scope.tests}
              hideTests={route.hideTests}
              onHideTests={(hideTests) => go({ hideTests, range: "", camera: "", page: 0 })}
            />
          )}
        </section>
        {guide && !connectionsOpen && (
          <ReadingGuide
            practice={eligibleStarters.local[0]}
            practiced={proofRanges}
            onPractice={(file, line, opener) => {
              practiceRequest.current = { file, line };
              pickFile(file, line, opener);
            }}
            key={JSON.stringify([folder.path, route.range, route.generated, route.hideTests])}
            files={files}
            order={model.order}
            counts={counts}
            structure={structure}
            evidenceAvailable={!!timeline.regions}
            pending={guidePending}
            historical={month >= 0}
            covered={id !== null}
            scope={scope}
            onClose={dismissGuide}
            onPick={pickFile}
            onHideTests={(hideTests) => go({ hideTests, range: "", camera: "", page: 0 })}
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
            preferredKind={route.kind || undefined}
            consumePractice={consumePractice}
            starters={resolvedStarters}
            alternateFor={(span) => {
              const other = (s: { file: number; first: number }) =>
                s.file !== id || s.first !== span.start;
              const next = eligibleStarters.local.find(other) ?? eligibleStarters.all.find(other);
              if (!next) return;
              const path = files.path[next.file] ?? "";
              return {
                symbol: next.symbol,
                path,
                href: routeHash({
                  ...route,
                  file: path,
                  line: next.first,
                  kind: "",
                  panel: "code",
                  connection: "",
                }),
              };
            }}
            verifiedRanges={proofRanges.get(id)}
            onLocate={(proof) => {
              if (phone) setGuide(false);
              const path = files.path[id] ?? "";
              setLocated({ id, proof });
              go({
                file: "",
                folder: path.split("/").slice(0, -1).join("/"),
                range: "",
                camera: "",
                line: 1,
                hideTests: route.hideTests && !testPath(path),
                generated: route.generated || !!((files.flags[id] ?? 0) & 6),
                view: "map",
                ...(proof ? { layer: "fog" as const, month: "" } : {}),
                panel: "code",
              });
            }}
            colour={route.colour}
            wrap={route.wrap ?? phone}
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
            onLine={(line, replace = true) => go({ line }, replace)}
            onFile={pickFile}
          />
        )}
      </div>
      {(missingFile ||
        missingFolder ||
        missingRange ||
        proofsUnavailable ||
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
          {proofsUnavailable ? "Local practice history could not be refreshed. " : ""}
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
        compact={phone && id !== null && !connectionsOpen}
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
