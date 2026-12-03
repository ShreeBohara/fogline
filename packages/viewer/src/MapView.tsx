import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Files } from "./bundle/data";
import { num } from "./facts";
import { CanvasMap, type Connection, type KeyboardTarget } from "./map/canvas";
import type { Layer } from "./map/colors";
import { type Cell, type Node, territoryCount } from "./map/layout";

declare global {
  interface Window {
    __fogline?: { ready: boolean; cells: number; origins?: boolean };
  }
}
export function MapView({
  root,
  files,
  values,
  layer,
  camera,
  selected,
  connection,
  onCamera,
  onPick,
}: {
  root: Node;
  files: Files;
  values: (number | null)[];
  layer: Layer;
  camera: string;
  selected: number | null;
  connection: Connection | null;
  onCamera: (c: string, replace?: boolean) => void;
  onPick: (cell: Cell) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null),
    fills = useRef<HTMLCanvasElement>(null);
  const map = useRef<CanvasMap | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hold = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const held = useRef(false);
  const callback = useRef(onCamera);
  callback.current = onCamera;
  const released = useRef<Cell | null>(null);
  const activatedSequence = useRef(false);
  const gestures = useRef(new Map<number, { x: number; y: number }>());
  const moved = useRef(false),
    down = useRef({ x: 0, y: 0 });
  const [hover, setHover] = useState<{ node: Node; x: number; y: number; touch?: boolean } | null>(
    null,
  );
  const [keyboardTarget, setKeyboardTarget] = useState<KeyboardTarget | null>(null);
  const rangeTrail = useRef<{ root: Node; node: Node; from: string; to: string }[]>([]);
  const [focusedRange, setFocusedRange] = useState("");
  const [error, setError] = useState("");
  const [magnification, setMagnification] = useState(1);
  const settle = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const c = map.current?.camera() ?? "";
      callback.current(c);
      setMagnification(Number(c.split(",")[0]) || 1);
    }, 140);
  }, []);
  useLayoutEffect(() => {
    const el = canvas.current,
      surface = fills.current;
    if (!el || !surface) return;
    try {
      map.current = new CanvasMap(
        el,
        surface,
        (n, range) => {
          setFocusedRange(range);
          if (!window.__fogline?.ready) {
            window.__fogline = { ready: true, cells: n };
            window.dispatchEvent(new CustomEvent("fogline:ready", { detail: { cells: n } }));
          } else window.__fogline.cells = n;
        },
        setKeyboardTarget,
      );
    } catch (e) {
      setError(String(e));
    }
    function wheel(e: WheelEvent) {
      e.preventDefault();
      const b = el?.getBoundingClientRect();
      if (!b) return;
      map.current?.zoom(
        e.clientX - b.left,
        e.clientY - b.top,
        Math.exp(-Math.max(-220, Math.min(220, e.deltaY)) * 0.005),
      );
      setHover(null);
      settle();
    }
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      clearTimeout(timer.current);
      clearTimeout(hold.current);
      el.removeEventListener("wheel", wheel);
      map.current?.destroy();
      map.current = null;
      window.__fogline = undefined;
    };
  }, [settle]);
  useLayoutEffect(() => {
    clearTimeout(timer.current);
    clearTimeout(hold.current);
    map.current?.setDirectory(root);
    map.current?.restore(camera);
    setMagnification(Number(camera.split(",")[0]) || 1);
    setHover(null);
  }, [root, camera]);
  useLayoutEffect(() => {
    map.current?.setMetric(layer, values);
  }, [layer, values]);
  useEffect(() => map.current?.setSelection(selected, connection), [selected, connection]);
  function zoom(factor: number) {
    const b = canvas.current?.getBoundingClientRect();
    if (b) map.current?.zoom(b.width / 2, b.height / 2, factor);
    setHover(null);
    settle();
  }
  function activate(cell: Cell) {
    setHover(null);
    if (connection && cell.node.index === null) {
      clearTimeout(timer.current);
      const from = map.current?.camera() ?? "";
      map.current?.enterRange(cell);
      const to = map.current?.camera() ?? "";
      if (!from) rangeTrail.current = [];
      rangeTrail.current.push({ root, node: cell.node, from, to });
      callback.current(to, false);
      setMagnification(Number(to.split(",")[0]) || 1);
    } else onPick(cell);
  }
  const index = hover?.node.index;
  return (
    <div
      className={root.range ? "map-stage range-map" : "map-stage"}
      role="application"
      aria-label="Interactive repository map"
    >
      <canvas ref={fills} className="map-fills" inert hidden />
      <canvas
        className="map-interaction"
        ref={canvas}
        tabIndex={0}
        aria-label="Repository map. Arrow keys move through visible folders, ranges and files in reading order. Enter opens the selection. Escape moves up. Files provides a searchable list."
        onFocus={(e) => {
          if (e.currentTarget.matches(":focus-visible")) map.current?.keyboardEnabled(true);
        }}
        onBlur={() => map.current?.keyboardEnabled(false)}
        onKeyDown={(e) => {
          if (e.altKey || e.metaKey || e.ctrlKey) return;
          if (e.key === "Enter" || e.key === " ") {
            if (!keyboardTarget) return;
            e.preventDefault();
            activate(keyboardTarget.cell);
            return;
          }
          if (e.key === "Escape" && selected === null && map.current?.camera()) {
            e.preventDefault();
            const top = rangeTrail.current.at(-1);
            const current = map.current.camera();
            const entry =
              top?.root === root && top.to === current ? rangeTrail.current.pop() : null;
            if (entry) map.current.restoreKeyboardNode(entry.node);
            const previous = entry?.from ?? "";
            map.current.restore(previous);
            callback.current(previous, false);
            setMagnification(Number(previous.split(",")[0]) || 1);
            return;
          }
          const moves = {
            ArrowRight: "next",
            ArrowDown: "next",
            ArrowLeft: "previous",
            ArrowUp: "previous",
            Home: "first",
            End: "last",
          } as const;
          const move = moves[e.key as keyof typeof moves];
          if (move) {
            e.preventDefault();
            setHover(null);
            map.current?.keyboardSelect(move);
          }
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          map.current?.keyboardEnabled(false);
          released.current = null;
          e.currentTarget.setPointerCapture(e.pointerId);
          clearTimeout(hold.current);
          held.current = false;
          setHover(null);
          if (gestures.current.size === 0) {
            moved.current = false;
            down.current = { x: e.clientX, y: e.clientY };
            if (e.pointerType === "touch") {
              const b = e.currentTarget.getBoundingClientRect();
              const x = e.clientX - b.left,
                y = e.clientY - b.top;
              hold.current = setTimeout(() => {
                const node = map.current?.pick(x, y)?.node;
                if (node) {
                  held.current = true;
                  activatedSequence.current = false;
                  setHover({ node, x, y, touch: true });
                }
              }, 500);
            }
          } else moved.current = true;
          gestures.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        }}
        onPointerMove={(e) => {
          const b = e.currentTarget.getBoundingClientRect(),
            x = e.clientX - b.left,
            y = e.clientY - b.top;
          const g = gestures.current,
            prev = g.get(e.pointerId);
          if (prev) {
            const other = [...g.entries()].find(([id]) => id !== e.pointerId)?.[1];
            if (other) {
              const before = Math.hypot(prev.x - other.x, prev.y - other.y),
                after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
              if (before > 1 && after > 1)
                map.current?.zoom(
                  (e.clientX + other.x) / 2 - b.left,
                  (e.clientY + other.y) / 2 - b.top,
                  after / before,
                );
            } else if (
              moved.current ||
              Math.hypot(e.clientX - down.current.x, e.clientY - down.current.y) > 4
            ) {
              moved.current = true;
              map.current?.pan(e.clientX - prev.x, e.clientY - prev.y);
            }
            g.set(e.pointerId, { x: e.clientX, y: e.clientY });
            if (moved.current) {
              clearTimeout(hold.current);
              setHover(null);
            }
            return;
          }
          if (e.pointerType === "touch") return;
          const node = map.current?.pick(x, y)?.node;
          setHover(
            node
              ? {
                  node,
                  x: Math.max(0, Math.min(b.width - 258, x + 12)),
                  y: Math.max(0, Math.min(b.height - 78, y + 14)),
                }
              : null,
          );
        }}
        onPointerLeave={(e) => {
          if (e.pointerType !== "touch") setHover(null);
        }}
        onContextMenu={(e) => {
          if (gestures.current.size || held.current) e.preventDefault();
        }}
        onPointerCancel={(e) => {
          clearTimeout(hold.current);
          gestures.current.delete(e.pointerId);
          moved.current = true;
          setHover(null);
          settle();
        }}
        onPointerUp={(e) => {
          clearTimeout(hold.current);
          if (!gestures.current.delete(e.pointerId) || held.current) return;
          if (moved.current) {
            settle();
            return;
          }
          // Pointer events retain subpixel coordinates. A native click may
          // round across a one-pixel gutter onto a different file or folder.
          const b = e.currentTarget.getBoundingClientRect();
          released.current = map.current?.pick(e.clientX - b.left, e.clientY - b.top) ?? null;
        }}
        onClick={(e) => {
          // The first click can replace every cell beneath the pointer. Its
          // native double-click follow-up still belongs to the original tile.
          const cell = released.current;
          released.current = null;
          // A press-and-hold also generates a native click. The tap after
          // its preview may have detail 2 even though no tile has opened.
          if (e.detail <= 1) activatedSequence.current = false;
          if (!cell || moved.current || activatedSequence.current) return;
          activatedSequence.current = true;
          activate(cell);
        }}
      />
      {keyboardTarget && (
        <>
          <span
            className="map-key-ring"
            aria-hidden="true"
            style={{
              left: keyboardTarget.x,
              top: keyboardTarget.y,
              width: keyboardTarget.w,
              height: keyboardTarget.h,
            }}
          />
          <div
            className="map-key-caption"
            role="status"
            style={
              keyboardTarget.y < (canvas.current?.clientHeight ?? 0) / 2
                ? { bottom: 8 }
                : { top: 8 }
            }
          >
            <strong>
              {keyboardTarget.cell.node.range
                ? `Range · ${keyboardTarget.cell.node.range.first} … ${keyboardTarget.cell.node.range.last}`
                : keyboardTarget.cell.node.index === null
                  ? `Folder · ${keyboardTarget.cell.node.path}/`
                  : `File · ${keyboardTarget.cell.node.path}`}
            </strong>
            <span aria-hidden="true">Arrow keys to browse · Enter to open</span>
          </div>
        </>
      )}
      {error && (
        <p className="map-empty" role="alert">
          {error}
        </p>
      )}
      {!root.children.length && !error && (
        <div className="map-empty">
          <strong>No drawable files here</strong>
          <p>Browse the file list or include generated and vendor files.</p>
        </div>
      )}
      {hover && (
        <div
          role="tooltip"
          className="map-tip"
          style={
            hover.touch
              ? {
                  left: 8,
                  ...(hover.y < (canvas.current?.clientHeight ?? 0) / 2
                    ? { bottom: 8 }
                    : { top: 8 }),
                }
              : { left: hover.x, top: hover.y }
          }
        >
          <strong>
            {hover.node.range
              ? `Range · ${hover.node.range.first} … ${hover.node.range.last}`
              : hover.node.path + (index == null ? "/" : "")}
          </strong>
          <span>
            {index == null
              ? `${territoryCount(hover.node)} · ${hover.node.range ? "Open range" : "Open folder"}`
              : `${num(files.lines[index] ?? 0)} ${files.lines[index] === 1 ? "line" : "lines"} · ${num(files.commits[index] ?? 0)} ${files.commits[index] === 1 ? "commit" : "commits"}`}
          </span>
          <span>{map.current?.summary(hover.node)}</span>
        </div>
      )}
      <fieldset
        className="map-controls"
        aria-label="Map navigation"
        onKeyDown={(e) => {
          const direction: Record<string, [number, number]> = {
            ArrowLeft: [60, 0],
            ArrowRight: [-60, 0],
            ArrowUp: [0, 60],
            ArrowDown: [0, -60],
          };
          const d = direction[e.key];
          if (d) {
            e.preventDefault();
            map.current?.pan(...d);
            settle();
          }
        }}
      >
        {(root.range || focusedRange) && (
          <output className="range-focus">
            {root.range ? territoryCount(root) : focusedRange}
          </output>
        )}
        {connection && (
          <span
            className="connection-key"
            role="img"
            aria-label="Import runs from the circle toward the arrowhead"
          >
            ● From　➤ To
          </span>
        )}
        <button type="button" aria-label="Zoom out" onClick={() => zoom(1 / 1.5)}>
          −
        </button>
        <output aria-label="Zoom level">
          {magnification < 10 ? Number(magnification.toFixed(1)) : Math.round(magnification)}×
        </output>
        <button type="button" aria-label="Zoom in" onClick={() => zoom(1.5)}>
          +
        </button>
        <button
          type="button"
          title="Fit map to window"
          onClick={() => {
            map.current?.restore("");
            setMagnification(1);
            callback.current("");
          }}
        >
          Fit
        </button>
      </fieldset>
    </div>
  );
}
