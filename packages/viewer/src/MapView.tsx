import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Files } from "./bundle/data";
import { num } from "./facts";
import { CanvasMap, type Connection, type KeyboardTarget } from "./map/canvas";
import type { Layer } from "./map/colors";
import { type Cell, type Node, territoryCount } from "./map/layout";
import type { SymbolSpan } from "./structure";

declare global {
  interface Window {
    __fogline?: { ready: boolean; cells: number; origins?: boolean };
  }
}
/** Where the pointer is on the map. While a folder opens, an animation scales
 * the canvas, so take that scale out again. */
function mapPoint(e: { currentTarget: HTMLCanvasElement; clientX: number; clientY: number }) {
  const b = e.currentTarget.getBoundingClientRect();
  const { a, d } = new DOMMatrix(getComputedStyle(e.currentTarget).transform);
  return { x: (e.clientX - b.left) / a, y: (e.clientY - b.top) / d };
}
export function MapView({
  root,
  files,
  values,
  layer,
  historical,
  camera,
  selected,
  located,
  practiced,
  hasPractice,
  connection,
  onCamera,
  onPick,
  onAscend,
  onExitReader,
}: {
  root: Node;
  files: Files;
  values: (number | null)[];
  layer: Layer;
  historical: boolean;
  camera: string;
  selected: number | null;
  located: number | null;
  practiced: SymbolSpan | null;
  hasPractice: (node: Node) => boolean;
  connection: Connection | null;
  onCamera: (c: string, replace?: boolean) => void;
  onPick: (cell: Cell, practice?: boolean) => void;
  onAscend?: (camera: string) => void;
  onExitReader?: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null),
    fills = useRef<HTMLCanvasElement>(null),
    ground = useRef<HTMLCanvasElement>(null),
    weather = useRef<HTMLCanvasElement>(null);
  const [motion, setMotion] = useState(true);
  const map = useRef<CanvasMap | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hold = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const held = useRef(false);
  const inspectedTouch = useRef<Cell | null>(null);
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
  const pick = useRef(onPick);
  pick.current = onPick;
  const entranceCameras = useRef(new WeakMap<Node, string>());
  const currentDirectory = useRef(root);
  currentDirectory.current = root;
  const ascend = useRef(onAscend);
  ascend.current = onAscend;
  const leaveSource = useRef(onExitReader);
  leaveSource.current = onExitReader;
  const freeNavigation = useRef(true);
  freeNavigation.current = selected === null && !connection;
  const flight = useRef<Animation[]>([]);
  const lockUntil = useRef(0);
  const descend = useCallback((cell: Cell, scrolling = false, practice = false) => {
    const scene = canvas.current?.parentElement;
    const mapBounds = map.current?.bounds(cell);
    clearTimeout(timer.current);
    if (!scene || !mapBounds || flight.current.length) return;
    const quiet = matchMedia("(prefers-reduced-motion: reduce)").matches;
    // The wheel has already carried the selected area into the viewport.
    // Rebase the incoming folder at that exact visual rectangle. Subsequent
    // wheel events keep controlling the camera during this short transition.
    if (scrolling) {
      if (cell.node.index === null)
        entranceCameras.current.set(cell.node, map.current?.camera() ?? "");
      pick.current(cell, practice);
      if (!quiet && cell.node.index === null) {
        const { x, y, w, h } = mapBounds;
        for (const c of scene.querySelectorAll<HTMLCanvasElement>("canvas:not([hidden])")) {
          c.animate(
            [
              {
                transformOrigin: "0 0",
                transform: `translate(${x}px,${y}px) scale(${w / scene.clientWidth},${h / scene.clientHeight})`,
              },
              { transformOrigin: "0 0", transform: "none" },
            ],
            { duration: 185, easing: "ease-out" },
          );
        }
      }
      return;
    }
    if (quiet) {
      pick.current(cell, practice);
      lockUntil.current = performance.now() + 200;
      return;
    }
    const { x, y, w, h } = mapBounds;
    const scale = Math.max(1.04, Math.min(3.2, scene.clientWidth / w, scene.clientHeight / h));
    const targetX = scene.clientWidth / 2 - (x + w / 2) * scale;
    const targetY = scene.clientHeight / 2 - (y + h / 2) * scale;
    const from = location.href;
    const duration = 290;
    lockUntil.current = performance.now() + duration + 220;
    const layers = [...scene.querySelectorAll<HTMLCanvasElement>("canvas:not([hidden])")];
    const animations = layers.map((c) =>
      c.animate(
        [
          { transform: "none", transformOrigin: "0 0" },
          {
            transform: `translate(${targetX}px,${targetY}px) scale(${scale})`,
            transformOrigin: "0 0",
          },
        ],
        { duration, easing: "cubic-bezier(.3,.06,.18,1)", fill: "forwards" },
      ),
    );
    flight.current = animations;
    Promise.all(animations.map((a) => a.finished)).then(
      () => {
        if (from === location.href) pick.current(cell, practice);
        for (const animation of animations) animation.cancel();
        flight.current = [];
      },
      () => {},
    );
  }, []);
  useLayoutEffect(() => {
    const el = canvas.current,
      surface = fills.current;
    if (!el || !surface || !ground.current || !weather.current) return;
    try {
      map.current = new CanvasMap(
        el,
        surface,
        ground.current,
        weather.current,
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
    let outward = 0;
    let lastScroll = 0;
    function wheel(e: WheelEvent) {
      e.preventDefault();
      const b = el?.getBoundingClientRect();
      const engine = map.current;
      const now = performance.now();
      if (!el || !b || !engine || now < lockUntil.current || flight.current.length) return;
      const x = ((e.clientX - b.left) * el.clientWidth) / b.width,
        y = ((e.clientY - b.top) * el.clientHeight) / b.height;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? b.height : 1;
      const delta = Math.min(180, Math.max(-180, e.deltaY * unit));
      if (now - lastScroll > 250 || delta <= 0) outward = 0;
      lastScroll = now;
      if (leaveSource.current) {
        if (delta > 0) {
          outward += delta;
          if (outward >= 150) {
            clearTimeout(timer.current);
            leaveSource.current();
            outward = 0;
          }
        }
        return;
      }
      if (delta > 0 && !engine.camera() && freeNavigation.current && ascend.current) {
        clearTimeout(timer.current);
        // Resume the parent at the scale where this folder filled the viewport.
        // The same outward gesture can continue over its surrounding files.
        ascend.current(entranceCameras.current.get(currentDirectory.current) ?? "");
        outward = 0;
        return;
      }
      engine.zoom(x, y, Math.exp(-delta * 0.00165));
      setHover(null);
      const target = delta < 0 && freeNavigation.current && engine.semanticTarget(x, y);
      if (target) descend(target, true);
      else settle();
    }
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      clearTimeout(timer.current);
      clearTimeout(hold.current);
      for (const animation of flight.current) animation.cancel();
      flight.current = [];
      el.removeEventListener("wheel", wheel);
      map.current?.destroy();
      map.current = null;
      window.__fogline = undefined;
    };
  }, [settle, descend]);
  useLayoutEffect(() => {
    clearTimeout(timer.current);
    clearTimeout(hold.current);
    map.current?.setDirectory(root);
    map.current?.restore(camera);
    setMagnification(Number(camera.split(",")[0]) || 1);
    setHover(null);
    inspectedTouch.current = null;
  }, [root, camera]);
  useLayoutEffect(() => {
    map.current?.setMetric(layer, values, historical);
    inspectedTouch.current = null;
    setHover(null);
  }, [layer, values, historical]);
  useLayoutEffect(() => map.current?.setPractice(hasPractice), [hasPractice]);
  useEffect(
    () =>
      map.current?.setSelection(
        selected ?? located,
        connection,
        files.path[selected ?? located ?? -1] ?? "",
        root,
        practiced,
      ),
    [selected, located, connection, files.path, root, practiced],
  );
  useLayoutEffect(() => {
    if (located !== null && map.current) {
      map.current.frameFile(located);
      const position = map.current.camera();
      setMagnification(Number(position.split(",")[0]) || 1);
      callback.current(position, true);
    }
  }, [located]);
  useEffect(() => map.current?.setMotion(motion), [motion]);
  function zoom(factor: number) {
    const b = canvas.current?.getBoundingClientRect();
    if (b) map.current?.zoom(b.width / 2, b.height / 2, factor);
    setHover(null);
    settle();
  }
  function activate(cell: Cell, practice = false) {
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
    } else if (connection) onPick(cell);
    else descend(cell, false, practice);
  }
  const index = hover?.node.index;
  const touchCell = inspectedTouch.current;
  const touchBounds =
    touchCell && hover?.touch && touchCell.node === hover.node
      ? map.current?.bounds(touchCell)
      : null;
  return (
    <div
      className={root.range ? "map-stage range-map" : "map-stage"}
      role="application"
      aria-label="Interactive repository map"
    >
      <canvas ref={ground} className="map-ground" inert />
      <canvas ref={fills} className="map-fills" inert hidden />
      <canvas ref={weather} className="map-weather" inert hidden />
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
            activate(keyboardTarget.cell, layer === "fog" && hasPractice(keyboardTarget.cell.node));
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
                const cell = map.current?.pick(x, y);
                if (cell) {
                  const node = cell.node;
                  if (layer === "risk" || layer === "churn") inspectedTouch.current = cell;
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
          // A folder that is still opening slides under the pointer. Name no tile yet.
          if (e.pointerType === "touch" || e.currentTarget.getAnimations().length) return;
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
          const { x, y } = mapPoint(e);
          const cell = map.current?.pick(x, y) ?? null;
          if (
            e.pointerType === "touch" &&
            cell &&
            (layer === "risk" || layer === "churn") &&
            !connection &&
            inspectedTouch.current?.node !== cell.node
          ) {
            inspectedTouch.current = cell;
            setHover({ node: cell.node, x, y, touch: true });
            return;
          }
          inspectedTouch.current = null;
          released.current = cell;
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
          const { x, y } = mapPoint(e);
          activate(cell, map.current?.practiceAt(cell, x, y));
        }}
      />
      {touchBounds && (
        <span
          aria-hidden="true"
          className="map-key-ring"
          style={{
            left: touchBounds.x,
            top: touchBounds.y,
            width: touchBounds.w,
            height: touchBounds.h,
          }}
        />
      )}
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
                ? { bottom: "calc(var(--map-control-row, 0px) + 8px)" }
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
            {layer === "fog" && hasPractice(keyboardTarget.cell.node) && (
              <span>Contains practiced code</span>
            )}
            <span>{map.current?.summary(keyboardTarget.cell.node)}</span>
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
                    ? { bottom: "calc(var(--map-control-row, 0px) + 8px)" }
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
          {layer === "fog" && hasPractice(hover.node) && <span>Contains practiced code</span>}
          <span>
            {index == null
              ? `${territoryCount(hover.node, historical)} · ${hover.node.range ? "Open range" : "Open folder"}`
              : `${num(files.lines[index] ?? 0)} ${files.lines[index] === 1 ? "line" : "lines"} · ${num(files.commits[index] ?? 0)} ${files.commits[index] === 1 ? "commit" : "commits"}`}
          </span>
          <span>{map.current?.summary(hover.node)}</span>
          {hover.touch && inspectedTouch.current?.node === hover.node && (
            <span>Tap again to open</span>
          )}
        </div>
      )}
      {layer === "fog" && !connection && (
        <button
          type="button"
          className="weather-control"
          aria-pressed={!motion}
          aria-label={motion ? "Pause fog motion" : "Resume fog motion"}
          title={motion ? "Pause fog motion" : "Resume fog motion"}
          onClick={() => setMotion(!motion)}
        >
          <span aria-hidden="true">{motion ? "Ⅱ" : "▷"}</span>
          <span className="weather-action">{motion ? " Pause fog" : " Resume fog"}</span>
        </button>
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
            {root.range ? territoryCount(root, historical) : focusedRange}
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
