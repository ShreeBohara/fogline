import { useEffect, useMemo, useRef } from "react";
import type { Bundle, Files } from "./bundle/data";
import { evidencePoints, fileFacts, num, quantity } from "./facts";
import type { Layer } from "./map/colors";

const column: Record<Layer, string> = {
  fog: "Evidence score",
  surviving: "Surviving share",
  risk: "Relative risk",
  churn: "Surviving share",
  ownership: "Ownership share",
  share: "Attributed additions",
};

function metric(layer: Layer, value: number | null | undefined, surviving: string) {
  if (layer === "churn" || layer === "surviving") return surviving;
  if (value == null) return "No data";
  if (layer === "fog") return `${evidencePoints(value)} / 100`;
  if (layer === "risk") return `${Math.round(value * 100)} / 100`;
  return `${Math.round(value * 100)}%`;
}
export function FileTable({
  data,
  files,
  scope,
  layer,
  values,
  query,
  requestedPage,
  onQuery,
  onPage,
  onPick,
}: {
  data: Bundle;
  files: Files;
  scope: number[];
  layer: Layer;
  values: (number | null)[];
  query: string;
  requestedPage: number;
  onQuery: (v: string) => void;
  onPage: (v: number) => void;
  onPick: (i: number, line: number, opener: HTMLElement) => void;
}) {
  const first = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<number | null>(null);
  const order = useMemo(() => {
    const q = query.toLowerCase().trim();
    return q ? scope.filter((i) => files.path[i]?.toLowerCase().includes(q)) : scope;
  }, [scope, files.path, query]);
  const page = Math.min(requestedPage, Math.max(0, Math.ceil(order.length / 35) - 1));
  const rows = order.slice(page * 35, page * 35 + 35);
  useEffect(() => {
    if (pendingFocus.current === page) {
      first.current?.focus();
      pendingFocus.current = null;
    }
  }, [page]);
  return (
    <div className="file-list">
      <div className="list-head">
        <input
          type="search"
          aria-label="Filter files"
          placeholder="Filter paths…"
          value={query}
          onChange={(e) => {
            onQuery(e.target.value);
          }}
        />
        <span>{quantity(order.length, "tracked file")}</span>
      </div>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: The metrics table scrolls in both directions. */}
      <section className="table-wrap" aria-label="File metrics table" tabIndex={0}>
        <table>
          <thead>
            <tr>
              {["Path", "Language", "Lines", column[layer], "Commits"].map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((i, j) => {
              const f = fileFacts({ manifest: data.manifest, files }, i);
              return (
                <tr key={i}>
                  <td>
                    <button
                      type="button"
                      aria-label={files.path[i]}
                      ref={j === 0 ? first : undefined}
                      onClick={(e) => onPick(i, 1, e.currentTarget)}
                    >
                      <strong>{files.path[i]?.split("/").at(-1)}</strong>
                      <small>
                        {files.path[i]?.includes("/")
                          ? files.path[i]?.slice(0, files.path[i]?.lastIndexOf("/"))
                          : "Repository root"}
                      </small>
                    </button>
                  </td>
                  <td data-label="Language">{f.lang}</td>
                  <td data-label="Lines">{f.lines}</td>
                  <td data-label={column[layer]}>{metric(layer, values[i], f.surviving)}</td>
                  <td data-label="Commits">{f.commits}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.length === 0 && <p>No files match this filter.</p>}
      </section>
      <div className="pagination">
        <button
          type="button"
          disabled={!page}
          onClick={() => {
            pendingFocus.current = page - 1;
            onPage(page - 1);
          }}
        >
          Previous
        </button>
        <span>
          {order.length
            ? `${page * 35 + 1}–${Math.min((page + 1) * 35, order.length)} of ${num(order.length)}`
            : "0 files"}
        </span>
        <button
          type="button"
          disabled={(page + 1) * 35 >= order.length}
          onClick={() => {
            pendingFocus.current = page + 1;
            onPage(page + 1);
          }}
        >
          Next
        </button>
      </div>
    </div>
  );
}
