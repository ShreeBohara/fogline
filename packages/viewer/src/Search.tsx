import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import type { Structure } from "./structure";

export interface Destination {
  path: string;
  folder: boolean;
  line?: number;
  name: string;
  kind: string;
}
export function destinations(paths: string[], structure: Structure | null) {
  const folders = new Set<string>();
  const items: Destination[] = [];
  for (const [id, path] of paths.entries()) {
    let parent = path;
    while (parent.includes("/")) {
      parent = parent.slice(0, parent.lastIndexOf("/"));
      if (folders.has(parent)) break;
      folders.add(parent);
    }
    items.push({ path, name: path.split("/").at(-1) ?? path, folder: false, kind: "File" });
    for (const s of structure?.byFile.get(id)?.symbols ?? [])
      items.push({ path, name: s.name, line: s.start, folder: false, kind: s.kind });
  }
  for (const path of folders)
    items.push({ path, name: path.split("/").at(-1) ?? path, folder: true, kind: "Folder" });
  return items;
}
/** A pasted path or a trailing group of path components should resolve to a path before its symbols. */
export function matches(items: Destination[], query: string) {
  const exact = query.trim();
  const q = exact.toLowerCase();
  const exactPaths: Destination[] = [];
  const suffix = q.includes("/") ? `/${q}` : null;
  const suffixes = new Map<number, Destination[]>();
  const groups: Destination[][] = [[], [], [], [], []];
  for (const item of items) {
    const name = item.name.toLowerCase();
    const path = item.path.toLowerCase();
    if (item.line === undefined && item.path === exact) {
      if (exactPaths.length < 40) exactPaths.push(item);
      continue;
    }
    if (item.line === undefined && suffix && (path === q || path.endsWith(suffix))) {
      const depth = path.split("/").length;
      let bucket = suffixes.get(depth);
      if (!bucket) {
        bucket = [];
        suffixes.set(depth, bucket);
      }
      if (bucket.length < 40) bucket.push(item);
      continue;
    }
    const rank =
      item.name === exact
        ? 0
        : name === q
          ? 1
          : name.startsWith(q)
            ? 2
            : name.includes(q)
              ? 3
              : path.includes(q)
                ? 4
                : -1;
    if (rank < 0) continue;
    const g = groups[rank];
    if (g && g.length < 40) g.push(item);
  }
  const shortestFirst = [...suffixes.keys()].sort((a, b) => a - b);
  return [
    ...exactPaths,
    ...shortestFirst.flatMap((depth) => suffixes.get(depth) ?? []),
    ...groups.flat(),
  ].slice(0, 40);
}
export function Search({
  items,
  initial,
  onPick,
  onClose,
  scope = "repository",
}: {
  items: Destination[];
  initial: string;
  onPick: (d: Destination, query: string) => void;
  scope?: "repository" | "importing files" | "imported files";
  onClose: () => void;
}) {
  const [query, setQuery] = useState(initial);
  const [active, setActive] = useState(0);
  const results = useMemo(() => matches(items, query), [items, query]);
  const ref = useRef<HTMLDialogElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => d?.close();
  }, []);
  useEffect(() => {
    scroll.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active]);
  function navigate(e: KeyboardEvent<HTMLElement>) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      e.stopPropagation();
      setActive((i) =>
        Math.max(0, Math.min(results.length - 1, i + (e.key === "ArrowDown" ? 1 : -1))),
      );
    } else if (e.key === "Enter" && results[active]) {
      e.preventDefault();
      e.stopPropagation();
      onPick(results[active], query);
    }
  }
  const local = scope !== "repository";
  return (
    <dialog
      className="palette"
      aria-label={local ? `Choose among ${scope}` : "Search the repository"}
      ref={ref}
      onCancel={onClose}
    >
      <div className="search-field">
        <span aria-hidden="true">⌕</span>
        <input
          autoComplete="off"
          spellCheck={false}
          aria-label={local ? `Search ${scope}` : "Search paths and symbols"}
          role="combobox"
          aria-controls="search-results"
          aria-expanded="true"
          aria-autocomplete="list"
          aria-activedescendant={results.length ? `hit-${active}` : undefined}
          placeholder={local ? `Search ${scope}…` : "Search files, folders, symbols…"}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={navigate}
        />
        <button
          type="button"
          aria-label="Close search"
          title="Close search (Escape)"
          aria-keyshortcuts="Escape"
          onClick={onClose}
        >
          Close
        </button>
      </div>
      <div
        role="listbox"
        aria-label={local ? `Matching ${scope}` : "Matching paths and symbols"}
        ref={scroll}
        tabIndex={0}
        aria-activedescendant={results.length ? `hit-${active}` : undefined}
        onKeyDown={navigate}
        id="search-results"
      >
        {results.map((d, i) => (
          <div
            role="option"
            id={`hit-${i}`}
            key={`${d.path}:${d.line}:${d.kind}:${d.name}`}
            aria-selected={i === active}
            onPointerMove={() => setActive(i)}
            onClick={() => onPick(d, query)}
            onKeyDown={navigate}
            tabIndex={-1}
          >
            <span className="result-kind">{d.kind}</span>
            <span>
              <b>{d.name}</b>
              <small>
                {d.path}
                {d.line ? ` · L${d.line}` : ""}
              </small>
            </span>
          </div>
        ))}
      </div>
      {results.length === 0 && (
        <p>{local ? "No matching connection." : "No matching path or symbol."}</p>
      )}
      <footer>
        {local && (
          <span role="status">
            {results.length === 40 ? "First 40 matches" : `${results.length} matches`}
          </span>
        )}
        <span>↑ ↓ to choose</span>
        <span>↵ to open</span>
      </footer>
    </dialog>
  );
}
