import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Bundle, Files } from "./bundle/data";
import { type CallSelection, DeclarationPreview } from "./DeclarationPreview";
import { FileStructure } from "./FileStructure";
import { FunctionDrill } from "./FunctionDrill";
import { evidencePoints, formatDate, num } from "./facts";
import { inert } from "./inert";
import { practicedFunction } from "./map/practice";
import type { ExerciseKind, OutlineRoute } from "./map/route";
import { SyntaxLine } from "./SyntaxLine";
import { classes, evidenceLabels, originAt, readSource, type Source } from "./source";
import type { Structure, SymbolSpan } from "./structure";
import type { AlternateSource, PracticeRange, SourceStarter } from "./useProofs";

const ROW = 20;
const WRAPPED_PAGE = 120;
const authorTones = [
  ["45% 38%", "48% 68%"],
  ["65% 30%", "65% 76%"],
  ["55% 43%", "62% 60%"],
  ["38% 32%", "38% 80%"],
] as const;
function authorColour(id: number | null | undefined): CSSProperties {
  if (!id) return { "--origin": "var(--muted)" } as CSSProperties;
  // The original 137.5-degree palette repeats after 144 authors. Rotate each
  // subsequent band and vary its tone. The number remains the exact identifier.
  const band = Math.floor((id - 1) / 144);
  const hue = (id * 137.5 + 34 + band * 67.29) % 360;
  const [light, dark] = authorTones[band % authorTones.length] ?? authorTones[0];
  return { "--origin": `light-dark(hsl(${hue} ${light}), hsl(${hue} ${dark}))` } as CSSProperties;
}

export function CodeReader({
  data,
  files,
  id,
  line,
  panel,
  setPanel,
  sourceAvailable,
  bundleUrl,
  structure,
  structureLoading,
  historyMonth,
  outline,
  onOutline,
  score,
  verifiedRanges,
  starters,
  alternateFor,
  preferredKind,
  consumePractice,
  onLocate,
  colour,
  wrap,
  setWrap,
  setColour,
  onLine,
  onFile,
  onMap,
  onClose,
}: {
  data: Bundle;
  files: Files;
  id: number;
  line: number;
  panel: "code" | "structure" | "facts";
  setPanel: (panel: "code" | "structure" | "facts") => void;
  sourceAvailable: boolean;
  bundleUrl: URL;
  structure: Structure | null;
  structureLoading: boolean;
  historyMonth: string;
  outline: OutlineRoute;
  onOutline: (patch: Partial<OutlineRoute>, replace?: boolean) => void;
  score: number | null;
  preferredKind?: ExerciseKind;
  consumePractice: (id: number, line: number) => boolean;
  verifiedRanges?: PracticeRange[];
  starters: SourceStarter[];
  alternateFor: (span: SymbolSpan) => AlternateSource | undefined;
  onLocate: (proof?: SymbolSpan) => void;
  colour: "origin" | "author";
  wrap: boolean;
  setWrap: (wrap: boolean) => void;
  setColour: (colour: "origin" | "author") => void;
  onLine: (n: number, replace?: boolean) => void;
  onFile: (id: number) => void;
  onMap: (direction: "imports" | "incoming", target: number) => void;
  onClose: () => void;
}) {
  const path = files.path[id] ?? "";
  const language = files.langs[files.lang[id] ?? -1] ?? "";
  const [source, setSource] = useState<Source | null>(null);
  const [copied, setCopied] = useState("");
  const [copiedView, setCopiedView] = useState("");
  const [manualLink, setManualLink] = useState("");
  const linkField = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (manualLink) {
      linkField.current?.focus();
      linkField.current?.select();
    }
  }, [manualLink]);
  const content = useRef<HTMLElement>(null);
  const requestedFocus = useRef<number | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const [scroll, setScroll] = useState(0);
  const [viewport, setViewport] = useState({ height: 680, width: 0 });
  const { height } = viewport;
  const count = files.lines[id] ?? 0;
  const selected = Math.max(1, Math.min(count, line));
  useEffect(() => {
    // Shared links and the origin footer should identify the same physical line.
    const address = new URLSearchParams(location.hash.slice(1));
    const requested = address.get("line");
    const number = Number(requested);
    const parsed = Number.isSafeInteger(number) && number > 0 ? number : 1;
    if (
      address.get("file") === path &&
      parsed === line &&
      requested !== null &&
      requested !== String(selected)
    )
      onLine(selected);
  }, [line, path, selected, onLine]);
  const history = data.manifest.options.history === "all";
  const head = data.manifest.repo.head.sha;
  const region = data.timeline.regions?.[id];
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
    if (!sourceAvailable) return;
    const abort = new AbortController();
    fetch(new URL(`source/${id}.json`, bundleUrl), { signal: abort.signal, redirect: "error" })
      .then(async (r) => {
        if (!r.ok) throw Error("The server could not load this file.");
        return readSource(await r.json(), { head, id, count, history });
      })
      .then(
        (s) => {
          if (!abort.signal.aborted) setSource(s);
        },
        (e) => {
          if (!abort.signal.aborted) setSource({ reason: String(e.message || e) });
        },
      );
    return () => abort.abort();
  }, [id, bundleUrl, sourceAvailable, count, history, head]);
  const code = sourceAvailable && source && "lines" in source ? source : null;
  const classKeys = useMemo(() => [...new Set(code?.ranges.map((r) => r.class))], [code]);
  useLayoutEffect(() => {
    const el = content.current;
    if (!el || !code || panel !== "code") return;
    const ro = new ResizeObserver(() => {
      const width = el.clientWidth,
        height = el.clientHeight;
      setViewport((prev) =>
        prev.height === height && prev.width === width ? prev : { width, height },
      );
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [panel, code]);
  useLayoutEffect(() => {
    const el = content.current;
    if (!el || !code || panel !== "code" || !viewport.width) return;
    if (wrap) {
      // Wrapped rows have natural heights. Measure the selected physical
      // line in its bounded page instead of estimating its visual offset.
      const row = el.querySelector('[data-active="true"]')?.getBoundingClientRect();
      const viewport = el.getBoundingClientRect();
      if (row && (row.top < viewport.top || row.bottom > viewport.bottom))
        el.scrollTop += row.top - viewport.top - Math.min(ROW, viewport.height / 4);
      return;
    }
    const y = (selected - 1) * ROW;
    if (y < el.scrollTop || y + ROW > el.scrollTop + el.clientHeight)
      el.scrollTop = Math.max(0, y - el.clientHeight / 3);
    setScroll(el.scrollTop);
  }, [selected, code, panel, wrap, viewport]);
  const start = wrap
    ? Math.floor((selected - 1) / WRAPPED_PAGE) * WRAPPED_PAGE
    : Math.max(0, Math.floor(scroll / ROW) - 6);
  const stop = Math.min(count, start + (wrap ? WRAPPED_PAGE : Math.ceil(height / ROW) + 14));
  // The new row may only mount after the scroll effect advances the virtual window.
  useLayoutEffect(() => {
    if (
      !code ||
      panel !== "code" ||
      requestedFocus.current !== selected ||
      selected <= start ||
      selected > stop
    )
      return;
    const button = content.current?.querySelector<HTMLButtonElement>('[data-active="true"] button');
    if (button) {
      button.focus({ preventScroll: true });
      requestedFocus.current = null;
    }
  }, [code, panel, selected, start, stop]);
  const [call, setCall] = useState<CallSelection | null>(null);
  const names = useMemo(() => {
    const known = new Map<string, SymbolSpan | null>();
    for (const entry of structure?.byFile.get(id)?.symbols ?? []) {
      // This is a same-file name lookup. Ambiguous names and qualified calls
      // have no single local declaration to preview.
      known.set(entry.name, !known.has(entry.name) && entry.kind === "function" ? entry : null);
    }
    return known;
  }, [structure, id]);
  const declarations = useMemo(() => {
    const starts = new Map<number, SymbolSpan>();
    for (const s of structure?.byFile.get(id)?.symbols ?? []) {
      if (s.kind === "function" || s.kind === "method") starts.set(s.start, s);
    }
    return starts;
  }, [structure, id]);
  const symbol = useMemo(() => {
    let body: SymbolSpan | undefined;
    for (const s of declarations.values()) {
      if (
        s.start <= selected &&
        s.end >= selected &&
        (!body || s.end - s.start < body.end - body.start)
      )
        body = s;
    }
    return body;
  }, [declarations, selected]);
  function practiceProps(span: SymbolSpan) {
    return {
      verified: practicedFunction(verifiedRanges, span),
      known: starters.some(
        (s) => s.file === id && s.first === span.start && s.symbol === span.name,
      ),
      alternate: () => alternateFor(span),
    };
  }
  const retreat = useRef({ amount: 0, last: 0 });
  function wheelBack(event: React.WheelEvent<HTMLElement>) {
    // Source keeps normal document scrolling. The title is a stable place
    // to reverse the map's zoom direction without losing a reading position.
    const now = performance.now();
    if (event.ctrlKey || event.deltaY <= 0 || now - retreat.current.last > 350)
      retreat.current.amount = 0;
    retreat.current.last = now;
    if (event.ctrlKey || event.deltaY <= 0) return;
    retreat.current.amount +=
      event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 300 : 1);
    if (retreat.current.amount >= 170) {
      retreat.current.amount = 0;
      onClose();
    }
  }
  const origin = code ? originAt(code.ranges, selected) : undefined;
  return (
    <aside className="reader" aria-label="File details">
      {call && code && panel === "code" && call.anchor.isConnected && (
        <DeclarationPreview
          selection={call}
          lines={code.lines}
          language={language}
          onClose={() => setCall(null)}
          onOpen={() => {
            setCall(null);
            onLine(call.from);
            requestedFocus.current = call.declaration.start;
            onLine(call.declaration.start, false);
          }}
        />
      )}
      <header
        className="reader-title"
        onWheel={wheelBack}
        title="Scroll down over this title to return to the map"
      >
        <div>
          <small>
            {path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "Repository root"}
          </small>
          <h2 ref={title} tabIndex={-1}>
            {path.split("/").at(-1)}
          </h2>
        </div>
        <button
          type="button"
          className="icon-button"
          onClick={onClose}
          aria-label="Close file details"
          title="Close (Esc)"
        >
          ×
        </button>
      </header>
      <div className="reader-meta">
        {files.langs[files.lang[id] ?? -1] ?? "File"} ·{" "}
        {count < 0 ? "Binary" : `${num(count)} lines`} ·{" "}
        <code>{data.manifest.repo.head.sha.slice(0, 8)}</code>
        {count > 0 && !((files.flags[id] ?? 0) & 9) && (
          <button type="button" className="reader-locate" onClick={() => onLocate()}>
            Locate on map
          </button>
        )}
      </div>
      {historyMonth && (
        <p className="history-context">
          Reading the current revision · {formatDate(data.manifest.repo.head.committed_at)}. Map
          history is at {historyMonth}.
        </p>
      )}
      <nav className="reader-tabs" aria-label="File views">
        {(["code", "structure", "facts"] as const).map((k) => (
          <button type="button" aria-pressed={panel === k} key={k} onClick={() => setPanel(k)}>
            {k === "code" ? "Source" : k === "structure" ? "Structure" : "Evidence"}
          </button>
        ))}
        <button
          type="button"
          className="reader-copy"
          title="Copy a link to this file view and selected line"
          onClick={async () => {
            const url = location.href;
            try {
              await navigator.clipboard.writeText(url);
              setManualLink("");
              setCopiedView(url);
            } catch {
              setManualLink(url);
              linkField.current?.focus();
              linkField.current?.select();
            }
          }}
        >
          {copiedView === location.href ? "Link copied" : "Copy link"}
        </button>
      </nav>
      {manualLink === location.href && (
        <label className="reader-link-field">
          Copy this address{" "}
          <input
            ref={linkField}
            readOnly
            value={manualLink}
            onFocus={(e) => e.currentTarget.select()}
          />
        </label>
      )}
      {panel === "code" &&
        (code?.lines.length ? (
          <>
            {code.escaped && (
              <p className="encoding-note">
                Byte view · Non-UTF-8 bytes appear as hexadecimal escapes. Literal backslashes are
                doubled.
              </p>
            )}
            <div className="code-legend" title="Line provenance">
              <label className="wrap-toggle">
                <input type="checkbox" checked={wrap} onChange={(e) => setWrap(e.target.checked)} />
                Wrap lines
              </label>
              {code.ranges.length > 0 && (
                <select
                  aria-label="Colour source lines by"
                  value={colour}
                  onChange={(e) => setColour(e.target.value === "author" ? "author" : "origin")}
                >
                  <option value="origin">Provenance</option>
                  <option value="author">Commit author</option>
                </select>
              )}
              {colour === "author" && <span>Authors numbered within this file</span>}
              {colour === "origin" &&
                classKeys.map((c) => (
                  <span key={c} className={`origin-${c}`}>
                    <i />
                    {classes[c]}
                  </span>
                ))}
            </div>
            <section
              ref={content}
              className={wrap ? "code-scroll wrapped" : "code-scroll"}
              aria-label="Source lines"
              // biome-ignore lint/a11y/noNoninteractiveTabindex: The code pane supports scrolling and keyboard line selection.
              tabIndex={0}
              onScroll={wrap ? undefined : (e) => setScroll(e.currentTarget.scrollTop)}
              onKeyDown={(e) => {
                const page = wrap ? WRAPPED_PAGE : Math.max(1, Math.floor(height / ROW) - 1);
                const target = {
                  ArrowUp: selected - 1,
                  ArrowDown: selected + 1,
                  PageUp: selected - page,
                  PageDown: selected + page,
                  Home: 1,
                  End: count,
                }[e.key];
                if (target === undefined || e.altKey || e.ctrlKey || e.metaKey) return;
                e.preventDefault();
                const next = Math.max(1, Math.min(count, target));
                if (next === selected) {
                  content.current
                    ?.querySelector<HTMLButtonElement>('[data-active="true"] button')
                    ?.focus();
                } else {
                  requestedFocus.current = next;
                  onLine(next);
                }
              }}
            >
              <div
                className="code-lines"
                style={wrap ? undefined : { height: code.lines.length * ROW }}
              >
                <div style={wrap ? undefined : { paddingTop: start * ROW }}>
                  {code.lines.slice(start, stop).map((s, k) => {
                    const n = start + k + 1;
                    const r = originAt(code.ranges, n);
                    const declaration = declarations.get(n);
                    const practiced = verifiedRanges?.some((r) => r.first <= n && r.last >= n);
                    const author = r?.author ? `Author ${r.author}` : "Author unavailable";
                    const label = colour === "author" ? author : classes[r?.class ?? "unknown"];
                    return (
                      <div
                        className={`code-row origin-${r?.class ?? "unknown"}`}
                        key={n}
                        data-active={n === selected}
                        data-practiced={practiced || undefined}
                        style={{
                          height: wrap ? undefined : ROW,
                          ...(colour === "author" && authorColour(r?.author)),
                        }}
                      >
                        <button
                          type="button"
                          tabIndex={-1}
                          aria-label={`Line ${n}, ${label}${practiced ? ", practiced source range" : ""}`}
                          aria-current={n === selected ? "location" : undefined}
                          aria-describedby={`source-line-${n}`}
                          onClick={(event) => {
                            event.currentTarget.focus({ preventScroll: true });
                            onLine(n);
                          }}
                          title={`Line ${n} · ${label} · ${r?.commit.slice(0, 8) ?? "No history"}${practiced ? " · Practiced source range" : ""}`}
                        >
                          {n}
                        </button>
                        <code id={`source-line-${n}`}>
                          <SyntaxLine
                            text={s}
                            language={language}
                            names={names}
                            number={n}
                            onPreview={(declaration, anchor) =>
                              setCall({ declaration, from: n, anchor })
                            }
                          />
                        </code>
                        {declaration && declaration !== symbol && (
                          <span className="line-drill">
                            <FunctionDrill
                              bundleUrl={bundleUrl}
                              id={id}
                              line={n}
                              symbol={declaration}
                              sourceLines={code.lines}
                              language={language}
                              {...practiceProps(declaration)}
                              onShowMap={() => onLocate(declaration)}
                            />
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>
            {wrap && count > WRAPPED_PAGE && (
              <nav className="wrapped-pages" aria-label="Source pages">
                <button
                  type="button"
                  disabled={start === 0}
                  aria-label="Previous source page"
                  onClick={() => {
                    content.current?.focus();
                    onLine(start - WRAPPED_PAGE + 1);
                  }}
                >
                  Previous
                </button>
                <span>
                  Lines {num(start + 1)}–{num(stop)}
                </span>
                <button
                  type="button"
                  disabled={stop === count}
                  aria-label="Next source page"
                  onClick={() => {
                    content.current?.focus();
                    onLine(stop + 1);
                  }}
                >
                  Next
                </button>
              </nav>
            )}
            <FunctionDrill
              showName
              preferredKind={preferredKind}
              consumePractice={consumePractice}
              bundleUrl={bundleUrl}
              id={id}
              line={selected}
              symbol={symbol}
              sourceLines={code.lines}
              language={language}
              {...(symbol && practiceProps(symbol))}
              onShowMap={() => onLocate(symbol)}
            />
            <footer className="origin-detail">
              L{selected} ·{" "}
              {origin
                ? `${classes[origin.class]} · ${origin.author ? `Author ${origin.author} · ` : ""}${origin.commit.slice(0, 8)} · ${evidenceLabels[origin.evidence ?? "commit"]}${origin.revision && origin.revision !== origin.commit ? ` at ${origin.revision.slice(0, 8)}` : ""}`
                : "Origin unavailable"}
            </footer>
          </>
        ) : (
          <div className="reader-body">
            <h3>
              {!sourceAvailable
                ? "Source was omitted"
                : code
                  ? "Empty file"
                  : source
                    ? "Source unavailable"
                    : "Opening source…"}
            </h3>
            <p>
              {!sourceAvailable
                ? "Open this repository locally with fogline open, or export it with --include-source."
                : source && "reason" in source
                  ? source.reason
                  : ""}
            </p>
          </div>
        ))}
      {panel === "structure" && structureLoading && (
        <p className="reader-body" role="status">
          Reading symbols and imports…
        </p>
      )}
      {panel === "structure" && !structureLoading && (
        <FileStructure
          structure={structure}
          id={id}
          paths={files.path}
          route={outline}
          go={onOutline}
          onSymbol={(line) => {
            requestedFocus.current = line;
            title.current?.focus({ preventScroll: true });
            setPanel("code");
            onLine(line);
          }}
          onMap={onMap}
          onFile={onFile}
        />
      )}
      {panel === "facts" && (
        <div className="reader-body">
          <h3>Evidence at the current revision</h3>
          <p>
            {score === null
              ? "No score is available for this file."
              : "A passing project test records one behavior. The score credits the practiced function’s share of this file. Recorded human authorship contributes partial credit. Independent review credit fades with age. Unsigned edits contribute zero."}
          </p>
          {!!verifiedRanges?.length && (
            <section className="practice-receipts" aria-label="Local practice history">
              <h3>Project tests passed</h3>
              <ul>
                {verifiedRanges.map((entry) => (
                  <li key={JSON.stringify([entry.first, entry.last, entry.test, entry.selector])}>
                    <strong>
                      {entry.symbol && <code>{inert(entry.symbol)} · </code>}Practiced L
                      {entry.first}–{entry.last}
                    </strong>
                    {entry.test && (
                      <p>
                        <code>
                          {inert(entry.test)}
                          {entry.testLine ? `:${entry.testLine}` : ""}
                        </code>
                      </p>
                    )}
                    {entry.selector && (
                      <p>
                        <code>{inert(entry.selector)}</code>
                      </p>
                    )}
                    {entry.assertion && (
                      <figure>
                        <figcaption>Passing assertion, answer hidden</figcaption>
                        <pre>{inert(entry.assertion)}</pre>
                      </figure>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <dl className="facts">
            {[
              [
                "Estimated evidence",
                score === null ? "Unavailable" : `${evidencePoints(score)} / 100`,
              ],
              ["Recorded human lines", region ? num(region.human_lines) : "Unavailable"],
              ...(region?.agent_lines ? [["Recorded agent lines", num(region.agent_lines)]] : []),
              ["Latest independent review trailer", formatDate(region?.review_at)],
              ["Latest unsigned edit", formatDate(region?.edit_at)],
              ["Changing commits", history ? num(files.commits[id] ?? 0) : "Unavailable"],
              [
                "Agent-attributed surviving lines",
                files.surviving_agent ? num(files.surviving_agent[id] ?? 0) : "Unavailable",
              ],
              [
                "Estimated agent-attributed additions",
                history ? num(files.added_agent[id] ?? 0) : "Unavailable",
              ],
            ].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <p className="filepath">{path}</p>
          <button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(path);
                setCopied("Copied");
              } catch {
                setCopied("Select the path above to copy it.");
              }
            }}
          >
            Copy path
          </button>{" "}
          <span role="status">{copied}</span>
        </div>
      )}
    </aside>
  );
}
