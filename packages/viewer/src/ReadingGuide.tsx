import { useMemo, useState } from "react";
import type { Files } from "./bundle/data";
import { num, quantity } from "./facts";

export function ReadingGuide({
  files,
  order,
  counts,
  indexed,
  evidenceAvailable,
  pending,
  originsPending,
  historical,
  covered,
  scope,
  onScopeChange,
  onClose,
  onPick,
}: {
  files: Files;
  order: number[];
  counts: Uint32Array;
  indexed: boolean;
  evidenceAvailable: boolean;
  pending: boolean;
  originsPending: boolean;
  historical: boolean;
  covered: boolean;
  scope: {
    members: Set<number> | null;
    mapped: number;
    total: number;
    hidden: number;
    generated: boolean;
    folder: string;
  };
  onScopeChange: (v: boolean) => void;
  onClose: () => void;
  onPick: (id: number, line: number, opener: HTMLElement) => void;
}) {
  const hot = useMemo(() => {
    const rows: number[] = [];
    for (const id of order) {
      if (
        scope.members
          ? !scope.members.has(id)
          : scope.folder && !files.path[id]?.startsWith(`${scope.folder}/`)
      )
        continue;
      rows.push(id);
      if (rows.length === 4) break;
    }
    return rows;
  }, [order, files.path, scope.folder, scope.members]);
  // Keep the button under the pointer or keyboard focus stable while exact line totals arrive.
  const [held, setHeld] = useState<number[] | null>(null);
  const rows = held ?? hot;
  const hold = () => {
    if (originsPending && !pending && hot.length) setHeld((old) => old ?? hot);
  };
  return (
    <aside className="guide" inert={covered}>
      <header>
        <span className="mini-mark" aria-hidden="true">
          ≋
        </span>
        <button
          type="button"
          aria-label="Close reading guide"
          title="Close reading guide"
          onClick={onClose}
        >
          ×
        </button>
      </header>
      <h2>Look here first</h2>
      {historical && <strong className="pinned-note">Suggestions at the current revision</strong>}
      <p>
        {pending
          ? "Finding the most useful files to read first…"
          : indexed
            ? "Files with little evidence, ranked by changes and incoming imports."
            : "Files with little evidence, ranked by how often they change."}
      </p>
      {(originsPending || held) && !pending && (
        <small>Initial order uses historical additions.</small>
      )}
      <ol
        aria-busy={pending}
        onPointerEnter={hold}
        onFocusCapture={hold}
        onPointerLeave={(e) => {
          if (!e.currentTarget.contains(document.activeElement)) setHeld(null);
        }}
        onBlurCapture={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget) && !e.currentTarget.matches(":hover"))
            setHeld(null);
        }}
      >
        {pending &&
          [1, 2, 3, 4].map((key) => (
            <li key={key} aria-hidden="true" className="guide-placeholder" />
          ))}
        {!pending &&
          rows.map((i, n) => {
            const p = files.path[i] ?? "";
            const pieces = p.split("/");
            const name = pieces.pop() ?? p;
            // Package entry points often all have the same basename.
            const duplicate = rows.some(
              (other) => other !== i && files.path[other]?.split("/").at(-1) === name,
            );
            const label = duplicate && pieces.length ? `${pieces.pop()}/${name}` : name;
            return (
              <li key={p}>
                <button
                  type="button"
                  id={`guide-file-${i}`}
                  onClick={(e) => onPick(i, 1, e.currentTarget)}
                >
                  <span className="rank">{String(n + 1).padStart(2, "0")}</span>
                  <span>
                    <b>{label}</b>
                    <small>{pieces.join("/") || "Repository root"}</small>
                    <em>
                      {quantity(files.commits[i] ?? 0, "change")}
                      {counts[i] ? ` · ${quantity(counts[i] ?? 0, "importer")}` : ""}
                    </em>
                  </span>
                </button>
              </li>
            );
          })}
      </ol>
      {!pending && !hot.length && (
        <p>
          {evidenceAvailable
            ? scope.members
              ? "No ranked text files in this range."
              : "No ranked text files in this folder."
            : "This bundle has no evidence index. Open the repository locally to build one."}
        </p>
      )}
      <details className="guide-notes">
        <summary>How to read the fog</summary>
        <p>
          Hatching marks little recorded evidence. Lighter, clearer land has stronger evidence.
          Recent edits and independent reviews count more. Open a file to see its signals.
        </p>
      </details>
      <div className="scope">
        <b>Map scope</b>
        <span>
          {scope.members
            ? `${quantity(scope.mapped, "mapped file")} in this range`
            : `${num(scope.mapped)} mapped of ${quantity(scope.total, "tracked file")} ${scope.folder ? "in this folder" : "in repository"}`}
        </span>
        {!scope.members && (
          <label>
            <input
              type="checkbox"
              checked={scope.generated}
              onChange={(e) => onScopeChange(e.target.checked)}
            />{" "}
            Include generated &amp; vendor ({num(scope.hidden)})
          </label>
        )}
        <small>The map shows nonempty text. Area scales with the square root of lines.</small>
      </div>
    </aside>
  );
}
