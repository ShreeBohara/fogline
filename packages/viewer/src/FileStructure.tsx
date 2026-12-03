import { Fragment, useLayoutEffect, useMemo, useRef } from "react";
import { num } from "./facts";
import type { OutlineRoute } from "./map/route";
import { filterPaths, OUTLINE_PAGE, relatedFiles, type Structure } from "./structure";

const sections = { symbols: "Symbols", imports: "Imports", incoming: "Imported by" } as const;

export function FileStructure({
  structure,
  id,
  paths,
  route,
  go,
  onSymbol,
  onFile,
  onMap,
}: {
  structure: Structure | null;
  id: number;
  paths: string[];
  route: OutlineRoute;
  go: (patch: Partial<OutlineRoute>, replace?: boolean) => void;
  onSymbol: (line: number) => void;
  onFile: (id: number) => void;
  onMap: (direction: "imports" | "incoming", target: number) => void;
}) {
  const { outline: section, outlinePage, outlineRow, outlineFilter: filter } = route;
  const info = structure?.byFile.get(id);
  const symbols = info?.symbols;
  const imports = useMemo(() => relatedFiles(structure, id, false), [structure, id]);
  const incoming = useMemo(() => relatedFiles(structure, id, true), [structure, id]);
  const counts = {
    symbols: symbols?.length ?? 0,
    imports: imports.length,
    incoming: incoming.length,
  };
  const total = counts[section];
  const large = total > OUTLINE_PAGE || !!filter;
  const matches = useMemo(
    () => filterPaths(section === "imports" ? imports : incoming, paths, filter),
    [section, imports, incoming, paths, filter],
  );
  const declarations = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return symbols?.filter((s) => s.name.toLowerCase().includes(needle)) ?? [];
  }, [symbols, filter]);
  const count = section === "symbols" ? declarations.length : matches.length;
  const page = Math.min(outlinePage, Math.max(0, Math.ceil(count / OUTLINE_PAGE) - 1));
  const start = page * OUTLINE_PAGE;
  const list = useRef<HTMLDivElement>(null);
  const view = JSON.stringify([id, section, page, filter]);
  const localPosition = useRef("");

  useLayoutEffect(() => {
    const pane = list.current;
    if (!pane || localPosition.current === `${view}:${outlineRow}`) return;
    const saved = history.state?.outlinePosition;
    const entry = saved?.view === view ? saved : null;
    pane.scrollTop = entry?.scroll ?? 0;
    if (!outlineRow && !entry?.row) return;
    // A history entry also knows the exact scroll offset. A copied URL can
    // reveal the selected row on a different viewport using just its position.
    const frame = requestAnimationFrame(() => {
      const el = pane.querySelector<HTMLElement>(`[data-outline-row="${outlineRow || entry.row}"]`);
      if (!el) return;
      const action = el.querySelector<HTMLElement>(
        entry?.action === "map" ? ".outline-pin" : ".list-action",
      );
      if (entry) pane.scrollTop = entry.scroll;
      action?.focus({ preventScroll: true });
      action?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [view, outlineRow]);

  function remember(row: number, action?: string) {
    const pane = list.current;
    if (!pane || !row) return;
    if (large) {
      localPosition.current = `${view}:${row}`;
      go({ outlineRow: row }, true);
    }
    history.replaceState(
      { ...history.state, outlinePosition: { view, row, action, scroll: pane.scrollTop } },
      "",
    );
  }
  function move(section: OutlineRoute["outline"], page: number, filter: string, replace = false) {
    localPosition.current = "";
    go({ outline: section, outlinePage: page, outlineFilter: filter, outlineRow: 0 }, replace);
  }
  return (
    <section className="outline" aria-label="File structure">
      <fieldset className="outline-switch" aria-label="Structure sections">
        {(Object.keys(sections) as OutlineRoute["outline"][]).map((key) => (
          <button
            type="button"
            aria-pressed={section === key}
            key={key}
            onClick={() => {
              if (key !== section) move(key, 0, "");
            }}
          >
            {sections[key]} <span>{num(counts[key])}</span>
          </button>
        ))}
      </fieldset>
      {large && (
        <div className="outline-filter">
          <input
            type="search"
            aria-label={
              section === "symbols"
                ? "Filter symbol names"
                : section === "imports"
                  ? "Filter imported paths"
                  : "Filter importing paths"
            }
            placeholder={section === "symbols" ? "Filter symbol names…" : "Filter paths…"}
            value={filter}
            onChange={(e) => move(section, 0, e.target.value, true)}
          />
          <span role="status" aria-live="polite">
            {num(count)} of {num(total)}
          </span>
        </div>
      )}
      {section !== "symbols" && count > 0 && !large && (
        <button
          className="outline-map"
          type="button"
          onClick={() => {
            const target = matches[start];
            if (target !== undefined) onMap(section, target);
          }}
        >
          Show on map
        </button>
      )}
      <div
        className="reader-body"
        ref={list}
        onScroll={(event) => {
          const pane = event.currentTarget;
          if (!large || !pane.children.length || (!pane.scrollTop && !outlineRow)) return;
          const bounds = pane.getBoundingClientRect();
          const rows = [...pane.querySelectorAll<HTMLElement>("[data-outline-row]")];
          const visible = rows.filter((el) => {
            const rect = el.getBoundingClientRect();
            return rect.bottom > bounds.top + 1 && rect.top < bounds.bottom - 1;
          });
          const active = visible.find((el) => el.contains(document.activeElement));
          const top = active ?? visible[0];
          if (top)
            remember(
              Number(top.dataset.outlineRow),
              active?.querySelector(":focus")?.classList.contains("outline-pin") ? "map" : "open",
            );
        }}
      >
        {info?.partial && <p>Partial parse at this revision.</p>}
        {count === 0 && (
          <p>
            {filter
              ? "No matches. Try a shorter name or path."
              : section === "symbols"
                ? info
                  ? "No indexed declarations."
                  : "No symbol index for this file."
                : section === "imports"
                  ? "No resolved local imports."
                  : "No resolved incoming imports."}
          </p>
        )}
        {section === "symbols"
          ? declarations.slice(start, start + OUTLINE_PAGE).map((symbol, row) => (
              <div
                data-outline-row={row + 1}
                key={`${symbol.start}-${symbol.end}-${symbol.kind}-${symbol.name}`}
              >
                <button
                  className="list-action"
                  type="button"
                  onFocus={() => remember(row + 1)}
                  onClick={() => {
                    remember(row + 1);
                    onSymbol(symbol.start);
                  }}
                >
                  <span>
                    {Array.from(symbol.name.matchAll(/[^_]+_*|_+/gu), (part) => (
                      <Fragment key={part.index}>
                        {part.index > 0 && <wbr />}
                        {part[0]}
                      </Fragment>
                    ))}
                  </span>
                  <small>
                    {symbol.kind} · L{symbol.start}
                  </small>
                </button>
              </div>
            ))
          : matches.slice(start, start + OUTLINE_PAGE).map((target, row) => (
              <div className="outline-result" key={target} data-outline-row={row + 1}>
                <button
                  className="list-action"
                  type="button"
                  onFocus={() => remember(row + 1)}
                  onClick={() => {
                    remember(row + 1);
                    onFile(target);
                  }}
                >
                  {paths[target]}
                </button>
                {large && (
                  <button
                    type="button"
                    className="outline-pin"
                    aria-label={`Show ${paths[target]} on map`}
                    title="Show connection on map"
                    onFocus={() => remember(row + 1, "map")}
                    onClick={() => {
                      remember(row + 1, "map");
                      onMap(section, target);
                    }}
                  >
                    Map <span aria-hidden="true">↗</span>
                  </button>
                )}
              </div>
            ))}
      </div>
      {count > OUTLINE_PAGE && (
        <nav className="pagination" aria-label="Structure pages">
          <button
            type="button"
            disabled={page === 0}
            onClick={() => move(section, page - 1, filter)}
          >
            Previous
          </button>
          <span>
            {num(start + 1)}–{num(Math.min(start + OUTLINE_PAGE, count))} of {num(count)}
          </span>
          <button
            type="button"
            disabled={start + OUTLINE_PAGE >= count}
            onClick={() => move(section, page + 1, filter)}
          >
            Next
          </button>
        </nav>
      )}
    </section>
  );
}
