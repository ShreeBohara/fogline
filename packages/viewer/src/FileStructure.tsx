import { useLayoutEffect, useRef } from "react";
import { num } from "./facts";
import type { Route } from "./map/route";
import type { Structure } from "./structure";

const sections = { symbols: "Symbols", imports: "Imports", incoming: "Imported by" } as const;
const PAGE_SIZE = 40;

export function FileStructure({
  structure,
  id,
  paths,
  section,
  requestedPage,
  onSection,
  onSymbol,
  onFile,
  onMap,
}: {
  structure: Structure | null;
  id: number;
  paths: string[];
  section: Route["outline"];
  requestedPage: number;
  onSection: (section: Route["outline"], page: number) => void;
  onSymbol: (line: number) => void;
  onFile: (id: number) => void;
  onMap: (direction: "imports" | "incoming", target: number) => void;
}) {
  const info = structure?.byFile.get(id);
  const symbols = info?.symbols ?? [];
  const imports = [...new Set(info?.imports.flatMap((r) => r.targets) ?? [])];
  const incoming = structure?.incoming.get(id) ?? [];
  const counts = { symbols: symbols.length, imports: imports.length, incoming: incoming.length };
  const count = counts[section];
  const page = Math.min(requestedPage, Math.max(0, Math.ceil(count / PAGE_SIZE) - 1));
  const start = page * PAGE_SIZE;
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const pane = list.current;
    if (!pane) return;
    const saved = history.state?.outlinePosition;
    pane.scrollTop = 0;
    if (saved?.id !== id || saved?.section !== section || saved?.page !== page) return;
    // Returning from another file should reveal the same import in a long list.
    const frame = requestAnimationFrame(() => {
      pane.scrollTop = saved.scroll;
      const button = pane.querySelectorAll<HTMLButtonElement>("button")[saved.row];
      button?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [id, page, section]);
  function remember(row: number) {
    history.replaceState(
      {
        ...history.state,
        outlinePosition: { id, section, page, row, scroll: list.current?.scrollTop ?? 0 },
      },
      "",
    );
  }
  return (
    <section className="outline" aria-label="File structure">
      <fieldset className="outline-switch" aria-label="Structure sections">
        {(Object.keys(sections) as Route["outline"][]).map((key) => (
          <button
            type="button"
            aria-pressed={section === key}
            key={key}
            onClick={() => onSection(key, 0)}
          >
            {sections[key]} <span>{num(counts[key])}</span>
          </button>
        ))}
      </fieldset>
      {section !== "symbols" && count > 0 && (
        <button
          className="outline-map"
          type="button"
          onClick={() => {
            const target = (section === "imports" ? imports : incoming)[start];
            if (target !== undefined) onMap(section, target);
          }}
        >
          Show on map
        </button>
      )}
      <div className="reader-body" ref={list}>
        {info?.partial && <p>Partial parse at this revision.</p>}
        {count === 0 && (
          <p>
            {section === "symbols"
              ? info
                ? "No indexed declarations."
                : "No symbol index for this file."
              : section === "imports"
                ? "No resolved local imports."
                : "No resolved incoming imports."}
          </p>
        )}
        {section === "symbols"
          ? symbols.slice(start, start + PAGE_SIZE).map((symbol, row) => (
              <button
                className="list-action"
                key={`${symbol.start}-${symbol.end}-${symbol.kind}-${symbol.name}`}
                type="button"
                onClick={() => {
                  remember(row);
                  onSymbol(symbol.start);
                }}
              >
                <span>{symbol.name}</span>
                <small>
                  {symbol.kind} · L{symbol.start}
                </small>
              </button>
            ))
          : (section === "imports" ? imports : incoming)
              .slice(start, start + PAGE_SIZE)
              .map((target, row) => (
                <button
                  className="list-action"
                  key={target}
                  type="button"
                  onClick={() => {
                    remember(row);
                    onFile(target);
                  }}
                >
                  {paths[target]}
                </button>
              ))}
      </div>
      {count > PAGE_SIZE && (
        <nav className="pagination" aria-label="Structure pages">
          <button type="button" disabled={page === 0} onClick={() => onSection(section, page - 1)}>
            Previous
          </button>
          <span>
            {num(start + 1)}–{num(Math.min(start + PAGE_SIZE, count))} of {num(count)}
          </span>
          <button
            type="button"
            disabled={start + PAGE_SIZE >= count}
            onClick={() => onSection(section, page + 1)}
          >
            Next
          </button>
        </nav>
      )}
    </section>
  );
}
