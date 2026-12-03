import { useEffect, useRef, useState } from "react";
import type { Bundle, Files } from "./bundle/data";
import { fileFacts } from "./facts";
import { CanvasMap, type Renderer } from "./map/canvas";
import type { Layer } from "./map/colors";

declare global {
  interface Window {
    __fogline?: { ready: boolean; cells: number };
  }
}
export function MapView({
  data,
  files,
  layer,
  selected,
  onSelect,
}: {
  data: Bundle;
  files: Files;
  layer: Layer;
  selected: number | null;
  onSelect: (i: number) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const fills = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<Renderer | null>(null);
  const pendingClick = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const gesture = useRef<{
    startX: number;
    startY: number;
    x: number;
    y: number;
    drag: boolean;
  } | null>(null);
  const [hover, setHover] = useState<{ i: number; x: number; y: number } | null>(null);
  const [error, setError] = useState("");
  const [empty, setEmpty] = useState(false);
  useEffect(() => {
    const target = canvas.current;
    if (!target) return;
    const map = new CanvasMap();
    renderer.current = map;
    window.__fogline = { ready: false, cells: 0 };
    try {
      map.mount(
        target,
        (count) => {
          if (!window.__fogline?.ready) {
            window.__fogline = { ready: true, cells: count };
            setEmpty(count === 0);
            window.dispatchEvent(new CustomEvent("fogline:ready", { detail: { cells: count } }));
          }
        },
        fills.current ?? undefined,
      );
      map.setData(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    function wheel(e: WheelEvent) {
      e.preventDefault();
      const bounds = target?.getBoundingClientRect();
      if (!bounds) return;
      map.zoom(
        e.clientX - bounds.left,
        e.clientY - bounds.top,
        Math.exp(-Math.max(-200, Math.min(200, e.deltaY)) * 0.006),
      );
      setHover(null);
    }
    target.addEventListener("wheel", wheel, { passive: false });
    return () => {
      target.removeEventListener("wheel", wheel);
      clearTimeout(pendingClick.current);
      map.destroy();
      renderer.current = null;
      window.__fogline = { ready: false, cells: 0 };
    };
  }, [data]);
  useEffect(() => {
    if (files !== data.files) renderer.current?.setSurvivingFiles(files);
  }, [data.files, files]);
  useEffect(() => renderer.current?.setColors(layer), [layer]);
  useEffect(() => renderer.current?.select(selected), [selected]);
  const hoverFacts = hover ? fileFacts({ manifest: data.manifest, files }, hover.i) : null;
  const reset = () => {
    renderer.current?.flyTo(null);
    setHover(null);
  };
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (
        e.key === "0" &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !document.querySelector("dialog[open]") &&
        !(e.target instanceof HTMLInputElement)
      ) {
        renderer.current?.flyTo(null);
        setHover(null);
      }
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, []);
  function zoom(factor: number) {
    const bounds = canvas.current?.getBoundingClientRect();
    if (bounds) renderer.current?.zoom(bounds.width / 2, bounds.height / 2, factor);
    setHover(null);
  }
  return (
    <div className="map-stage">
      <canvas className="map-fills" ref={fills} inert hidden />
      <canvas
        className="map-interaction"
        ref={canvas}
        aria-label="Repository treemap. The Files view provides keyboard access to every file."
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          gesture.current = {
            startX: e.clientX,
            startY: e.clientY,
            x: e.clientX,
            y: e.clientY,
            drag: false,
          };
        }}
        onPointerMove={(e) => {
          const g = gesture.current;
          if (g) {
            g.drag ||= Math.hypot(e.clientX - g.startX, e.clientY - g.startY) > 3;
            if (g.drag) {
              renderer.current?.pan(e.clientX - g.x, e.clientY - g.y);
              setHover(null);
            }
            g.x = e.clientX;
            g.y = e.clientY;
            return;
          }
          const bounds = e.currentTarget.getBoundingClientRect();
          const x = e.clientX - bounds.left,
            y = e.clientY - bounds.top;
          const i = renderer.current?.pick(x, y)?.node.index;
          setHover(
            i == null
              ? null
              : {
                  i,
                  x: Math.min(x + 12, Math.max(0, bounds.width - 270)),
                  y: Math.min(y + 14, Math.max(0, bounds.height - 122)),
                },
          );
        }}
        onPointerLeave={() => setHover(null)}
        onPointerCancel={() => {
          gesture.current = null;
          setHover(null);
        }}
        onPointerUp={(e) => {
          const g = gesture.current;
          gesture.current = null;
          if (!g || g.drag) return;
          const b = e.currentTarget.getBoundingClientRect();
          const cell = renderer.current?.pick(e.clientX - b.left, e.clientY - b.top);
          clearTimeout(pendingClick.current);
          const index = cell?.node.index;
          if (index != null) pendingClick.current = setTimeout(() => onSelect(index), 250);
        }}
        onDoubleClick={(e) => {
          clearTimeout(pendingClick.current);
          const b = e.currentTarget.getBoundingClientRect();
          const cell = renderer.current?.pick(e.clientX - b.left, e.clientY - b.top);
          if (cell) {
            renderer.current?.flyTo(cell.node.index === null ? cell : cell.parent);
            setHover(null);
          }
        }}
      />
      {error && <p role="alert">{error}</p>}
      {empty && (
        <div className="map-empty">
          <strong>No files with drawable area</strong>
          <p>Area uses lines in non-generated text files. Browse all entries in Files.</p>
        </div>
      )}
      {hover && hoverFacts && (
        <div role="tooltip" className="map-tip" style={{ left: hover.x, top: hover.y }}>
          <strong>{data.files.path[hover.i]}</strong>
          <span>
            {hoverFacts.lines} lines · {hoverFacts.commits} commits
          </span>
          <span>
            {layer === "surviving"
              ? `${hoverFacts.surviving} · Agent-attributed surviving lines`
              : layer === "share"
                ? `${hoverFacts.share} · Agent-attributed added lines`
                : hoverFacts.date}
          </span>
        </div>
      )}
      <fieldset
        className="map-controls"
        aria-label="Map navigation. Use arrow keys to pan while a control is focused."
        onKeyDown={(e) => {
          const offset: Record<string, [number, number]> = {
            ArrowLeft: [70, 0],
            ArrowRight: [-70, 0],
            ArrowUp: [0, 70],
            ArrowDown: [0, -70],
          };
          const delta = offset[e.key];
          if (delta) {
            e.preventDefault();
            renderer.current?.pan(...delta);
            setHover(null);
          }
        }}
      >
        <button type="button" aria-label="Zoom out" onClick={() => zoom(0.7)}>
          −
        </button>
        <button type="button" aria-label="Zoom in" onClick={() => zoom(1.45)}>
          +
        </button>
        <button type="button" onClick={reset} title="Reset view (0)">
          Fit
        </button>
      </fieldset>
    </div>
  );
}
