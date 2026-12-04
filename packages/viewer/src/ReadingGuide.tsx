import { useMemo } from "react";
import type { Files } from "./bundle/data";
import { num, quantity } from "./facts";
import { testPath } from "./map/layout";
import { practicedFunction } from "./map/practice";
import type { Structure, SymbolSpan } from "./structure";
import type { PracticeRange, Starter } from "./useProofs";

export function ReadingGuide({
  files,
  order,
  starters,
  practiced,
  onPractice,
  counts,
  structure,
  evidenceAvailable,
  pending,
  historical,
  covered,
  scope,
  onScopeChange,
  onHideTests,
  onClose,
  onPick,
}: {
  files: Files;
  order: number[];
  starters: Starter[];
  practiced: ReadonlyMap<number, PracticeRange[]>;
  onPractice: (file: number, line: number, opener: HTMLElement) => void;
  counts: Uint32Array;
  structure: Structure | null;
  evidenceAvailable: boolean;
  pending: boolean;
  historical: boolean;
  covered: boolean;
  scope: {
    members: Set<number> | null;
    mapped: number;
    total: number;
    hidden: number;
    tests: number;
    hideTests: boolean;
    generated: boolean;
    folder: string;
  };
  onScopeChange: (v: boolean) => void;
  onHideTests: (v: boolean) => void;
  onClose: () => void;
  onPick: (id: number, line: number, opener: HTMLElement) => void;
}) {
  const hot = useMemo(() => {
    const rows: { id: number; symbol?: SymbolSpan }[] = [];
    for (const id of order) {
      if (
        scope.members
          ? !scope.members.has(id)
          : scope.folder && !files.path[id]?.startsWith(`${scope.folder}/`)
      )
        continue;
      if (scope.hideTests && testPath(files.path[id] ?? "")) continue;
      // A busy package initializer can import hundreds of modules while
      // holding no behavior to learn. Lead readers to a real function body.
      const symbols = structure?.byFile.get(id)?.symbols;
      const functions = symbols?.filter(
        (s) =>
          (s.kind === "function" || s.kind === "method") &&
          s.end >= s.start + 2 &&
          !practicedFunction(practiced.get(id), s),
      );
      // Prefer an ordinary project function over an injection hook or a
      // tiny accessor. Keep file priority independent of this starting point.
      const symbol =
        functions?.find((s) => !/^(?:_|test)|ForTest/iu.test(s.name) && s.end - s.start >= 5) ??
        functions?.[0];
      if (structure && !symbol) continue;
      rows.push({ id, symbol });
      if (rows.length === 4) break;
    }
    return rows;
  }, [order, files.path, scope.folder, scope.members, scope.hideTests, structure, practiced]);
  const rows = hot;
  const practice = starters
    .flatMap(({ file, symbol }) => {
      if (
        scope.members
          ? !scope.members.has(file)
          : scope.folder && !files.path[file]?.startsWith(`${scope.folder}/`)
      )
        return [];
      if (!scope.generated && (files.flags[file] ?? 0) & 6) return [];
      if (scope.hideTests && testPath(files.path[file] ?? "")) return [];
      const item = structure?.byFile.get(file)?.symbols.find((s) => s.name === symbol);
      if (!item || practicedFunction(practiced.get(file), item)) return [];
      return [{ file, symbol, first: item.start }];
    })
    .at(0);
  return (
    <aside className="guide" inert={covered}>
      <header>
        <h2>Look here first</h2>
        <button
          type="button"
          aria-label="Close reading guide"
          title="Close reading guide"
          onClick={onClose}
        >
          ×
        </button>
      </header>
      {historical && <strong className="pinned-note">Suggestions at the current revision</strong>}
      {practice && (
        <section className="guide-practice" aria-label="Example exercise">
          <b>Practice with a project test</b>
          <button
            type="button"
            onClick={(e) => onPractice(practice.file, practice.first, e.currentTarget)}
          >
            Start exercise · {practice.symbol}()
            <small>
              {files.path[practice.file]} · L{practice.first}
            </small>
          </button>
        </section>
      )}
      <p>
        {pending
          ? "Finding the most useful files to read first…"
          : structure
            ? "Files ranked by evidence, changes and incoming imports. Each opens at a function with a multi-line body."
            : "Files ranked by evidence and changes."}
      </p>
      <ol aria-busy={pending}>
        {pending &&
          [1, 2, 3, 4].map((key) => (
            <li key={key} aria-hidden="true" className="guide-placeholder" />
          ))}
        {!pending &&
          rows.map(({ id: i, symbol }, n) => {
            const p = files.path[i] ?? "";
            const pieces = p.split("/");
            const name = pieces.pop() ?? p;
            // Package entry points often all have the same basename.
            const duplicate = rows.some(
              (other) => other.id !== i && files.path[other.id]?.split("/").at(-1) === name,
            );
            const label = duplicate && pieces.length ? `${pieces.at(-1)}/${name}` : name;
            return (
              <li key={p}>
                <button
                  type="button"
                  id={`guide-file-${i}`}
                  onClick={(e) => onPick(i, symbol?.start ?? 1, e.currentTarget)}
                >
                  <span className="rank">{String(n + 1).padStart(2, "0")}</span>
                  <span>
                    <b>{label}</b>
                    <small>{pieces.join("/") || "Repository root"}</small>
                    <em>
                      File · {quantity(files.commits[i] ?? 0, "change")}
                      {counts[i] ? ` · ${quantity(counts[i] ?? 0, "importer")}` : ""}
                      {symbol && (
                        <span className="guide-symbol">
                          Open at {symbol.name}() · L{symbol.start}
                        </span>
                      )}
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
            ? structure
              ? "No indexed function has a multi-line body here. Open Files to browse this scope."
              : scope.members
                ? "No ranked text files in this range."
                : "No ranked text files in this folder."
            : "This bundle has no evidence index. Open the repository locally to build one."}
        </p>
      )}
      <details className="guide-notes">
        <summary>How to read the fog</summary>
        <p>
          Each file has one evidence score. Folder scores average their files by map area. The
          moving wisps share the same score across a tile. Open a file to see what contributed to
          its score.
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
        {!scope.members && scope.tests > 0 && (
          <label>
            <input
              type="checkbox"
              checked={scope.hideTests}
              onChange={(e) => onHideTests(e.target.checked)}
            />
            Hide test paths ({num(scope.tests)})
          </label>
        )}
        <small>The map shows nonempty text. Area scales with the square root of lines.</small>
      </div>
    </aside>
  );
}
