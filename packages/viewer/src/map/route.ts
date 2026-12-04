import { useCallback, useEffect, useState } from "react";
import { type Layer, ramps } from "./colors";
export type View = "map" | "files";
export type ExerciseKind = "predict" | "parsons" | "refix";
export interface Route {
  kind: ExerciseKind | "";
  wrap: boolean | null;
  outline: "symbols" | "imports" | "incoming";
  outlinePage: number;
  outlineFilter: string;
  outlineRow: number;
  connection: string;
  connectionCamera: string;
  colour: "origin" | "author";
  panel: "code" | "structure" | "facts";
  folder: string;
  range: string;
  file: string;
  line: number;
  layer: Layer;
  view: View;
  month: string;
  camera: string;
  filter: string;
  page: number;
  generated: boolean;
  hideTests: boolean;
}
export type OutlineRoute = Pick<Route, "outline" | "outlinePage" | "outlineFilter" | "outlineRow">;

const initial: Route = {
  kind: "",
  wrap: null,
  outline: "symbols",
  outlinePage: 0,
  outlineFilter: "",
  outlineRow: 0,
  connection: "",
  connectionCamera: "",
  colour: "origin",
  panel: "code",
  folder: "",
  range: "",
  file: "",
  line: 1,
  layer: "fog",
  view: "map",
  month: "",
  camera: "",
  filter: "",
  page: 0,
  generated: false,
  hideTests: false,
};
export function readRoute(hash: string): Route {
  const p = new URLSearchParams(hash.replace(/^#/, ""));
  const layer = p.get("layer") ?? "";
  const kind = p.get("kind");
  const line = Number(p.get("line"));
  const page = Number(p.get("page"));
  const outlinePage = Number(p.get("outlinePage"));
  const outlineRow = Number(p.get("outlineRow"));
  return {
    kind:
      p.get("file") && (kind === "predict" || kind === "parsons" || kind === "refix") ? kind : "",
    wrap: p.get("wrap") === "1" ? true : p.get("wrap") === "0" ? false : null,
    outline:
      p.get("outline") === "imports"
        ? "imports"
        : p.get("outline") === "incoming"
          ? "incoming"
          : "symbols",
    connection: p.get("connection") ?? "",
    connectionCamera: p.get("connectionCamera") ?? "",
    outlineFilter: p.get("outlineFilter") ?? "",
    outlineRow: Number.isSafeInteger(outlineRow) && outlineRow > 0 ? outlineRow : 0,
    outlinePage: Number.isSafeInteger(outlinePage) && outlinePage > 0 ? outlinePage : 0,
    colour: p.get("colour") === "author" ? "author" : "origin",
    panel:
      p.get("panel") === "facts" ? "facts" : p.get("panel") === "structure" ? "structure" : "code",
    folder: p.get("folder") ?? "",
    range: p.get("range") ?? "",
    file: p.get("file") ?? "",
    line: Number.isSafeInteger(line) && line > 0 ? line : 1,
    layer: Object.hasOwn(ramps, layer) ? (layer as Layer) : "fog",
    view: p.get("view") === "files" ? "files" : "map",
    month: p.get("month") ?? "",
    filter: p.get("filter") ?? "",
    page: Number.isSafeInteger(page) && page > 0 ? page : 0,
    camera: p.get("camera") ?? "",
    generated: p.get("generated") === "1",
    hideTests: p.get("hideTests") === "1",
  };
}
export function routeHash(route: Route) {
  const p = new URLSearchParams();
  for (const key of Object.keys(initial) as (keyof Route)[]) {
    if (
      (key === "connection" || key === "connectionCamera") &&
      (!route.file || route.panel !== "structure" || !route.connection)
    )
      continue;
    if (key.startsWith("outline") && !route.file) continue;
    const value = route[key];
    if (value !== initial[key])
      p.set(key, typeof value === "boolean" ? String(Number(value)) : String(value));
  }
  return p.size ? `#${p}` : "";
}
export function useRoute() {
  const [route, set] = useState(() => readRoute(location.hash));
  useEffect(() => {
    const pop = () => set(readRoute(location.hash));
    window.addEventListener("hashchange", pop);
    window.addEventListener("popstate", pop);
    return () => {
      window.removeEventListener("hashchange", pop);
      window.removeEventListener("popstate", pop);
    };
  }, []);
  const go = useCallback((patch: Partial<Route>, replace = false) => {
    const previous = readRoute(location.hash);
    const next = { ...previous, ...patch };
    if (next.file !== previous.file || next.line !== previous.line) next.kind = patch.kind ?? "";
    const hash = routeHash(next);
    if ((location.hash || "") === hash) return;
    history[replace ? "replaceState" : "pushState"](
      null,
      "",
      location.pathname + location.search + hash,
    );
    set(next);
  }, []);
  return { route, go };
}
