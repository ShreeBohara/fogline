import { evidencePoints } from "../facts";
import type { SymbolSpan } from "../structure";
import { type Layer, missingColor, ramps } from "./colors";
import { type Connection, drawConnection } from "./connections";
import { Fog } from "./fog";
import { LabelCache, MapLabels, type Mark } from "./labels";
import { type Cell, divide, mapChildren, type Node, rootCell, territoryCount } from "./layout";
import { WebGLFills } from "./webgl";

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const number = new Intl.NumberFormat("en-US");
export type KeyboardTarget = { cell: Cell; x: number; y: number; w: number; h: number };
export type { Connection } from "./connections";

type Signal = { sum: number; weight: number };
const captions: Record<Layer, string> = {
  fog: "estimated evidence",
  risk: "relative risk",
  churn: "churn intensity",
  ownership: "ownership concentration",
  surviving: "agent-attributed surviving share",
  share: "estimated agent-attributed additions",
};

/** Lazily descend the directory tree only where the children will be visible.
 * Picking, labels and both fill backends use that same set of marks. */
export class CanvasMap {
  private ctx: CanvasRenderingContext2D;
  private gl: WebGLFills | null = null;
  private observer: ResizeObserver;
  private media = matchMedia("(prefers-color-scheme: dark)");
  private w = 0;
  private h = 0;
  private x = 0;
  private y = 0;
  private scale = 1;
  private layer: Layer = "fog";
  private historical = false;
  private values: (number | null)[] = [];
  private root: Cell | null = null;
  private filePrefix = "";
  private branches = new WeakMap<Cell, Cell[]>();
  private signals = new WeakMap<Node, Signal>();
  private marks: Mark[] = [];
  private keyboardActive = false;
  private keyboardTargets: KeyboardTarget[] = [];
  private keyboardNode: Node | null = null;
  private keyboardEntry: Node | null = null;
  private previews: Mark[] = [];
  private practiceMarkers = new Map<number, { x: number; y: number }>();
  private byFile = new Map<number, Mark>();
  private frame = 0;
  private gpuFrame = 0;
  private backendReady = false;
  private snapshot = "";
  private enteredRange: { node: Node; camera: string } | null = null;
  private selected: number | null = null;
  private selectedPath = "";
  private practiced: SymbolSpan | null = null;
  private hasPractice: (node: Node) => boolean = () => false;
  private selectedBranch = new Set<Node>();
  private connection: Connection | null = null;
  private connectionStrips: { top: number; bottom: number } | null = null;
  private gain: { id: number; previous: number; current: number } | null = null;
  private reveal: number | null = null;
  private labelCache = new LabelCache();
  private fog: Fog;
  private terrain: CanvasRenderingContext2D;

  constructor(
    private canvas: HTMLCanvasElement,
    private surface: HTMLCanvasElement,
    ground: HTMLCanvasElement,
    weather: HTMLCanvasElement,
    private painted: (n: number, range: string) => void,
    private keyboardChanged: (target: KeyboardTarget | null) => void,
  ) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("Cannot open the map canvas.");
    this.ctx = ctx;
    surface.hidden = true;
    surface.addEventListener("webglcontextlost", this.lost);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.media.addEventListener("change", this.redraw);
    const terrain = ground.getContext("2d");
    if (!terrain) throw Error("Cannot open the terrain canvas.");
    this.terrain = terrain;
    this.fog = new Fog(weather);
  }
  setPractice(contains: (node: Node) => boolean) {
    this.hasPractice = contains;
    this.redraw();
  }
  setMotion(on: boolean) {
    this.fog.setMotion(on);
  }
  private chooseBackend = () => {
    // The first frame is entirely Canvas. Once it has painted, use instanced
    // fills where hardware WebGL is available. Software WebGL is slower here.
    this.gl = WebGLFills.create(this.surface);
    this.surface.hidden = !this.gl;
    this.canvas.dataset.renderer = this.gl ? "webgl2" : "canvas2d";
    if (this.gl) this.redraw();
  };
  private lost = () => {
    this.gl?.destroy();
    this.gl = null;
    this.canvas.dataset.renderer = "canvas2d";
    this.surface.hidden = true;
    this.redraw();
  };
  private redraw = () => {
    if (!this.frame)
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        this.draw();
      });
  };
  setDirectory(node: Node) {
    if (this.root?.node === node) return;
    this.resize();
    // Returning from a folder lands on its entry in the parent map.
    if (this.keyboardActive && this.root && mapChildren(node, true).includes(this.root.node))
      this.keyboardNode = this.root.node;
    this.enteredRange = null;
    this.root = rootCell(node, this.w, this.h);
    this.filePrefix = "";
    const names = node.children.filter((c) => c.index !== null).map((c) => c.name);
    if (names.length > 1) {
      // A folder of test_x / test_y files needs the distinguishing part of
      // each name first on a phone. Keep this presentation out of saved paths.
      let common = names[0] ?? "";
      for (const name of names) {
        let same = 0;
        while (same < common.length && common[same] === name[same]) same++;
        common = common.slice(0, same);
        if (!common) break;
      }
      this.filePrefix = common.match(/^.*[._-]/u)?.[0] ?? "";
    }
    this.branches = new WeakMap();
    this.redraw();
  }
  setMetric(layer: Layer, values: (number | null)[], historical: boolean) {
    this.historical = historical;
    const id = this.selected;
    if (id !== null && layer === "fog" && this.layer === "fog") {
      const previous = this.values[id] ?? 0,
        current = values[id] ?? 0;
      if (current > previous) {
        this.gain = { id, previous, current };
        this.reveal = id;
      }
    }
    this.values = values;
    this.layer = layer;
    this.signals = new WeakMap();
    this.redraw();
  }
  setSelection(
    id: number | null,
    connection: Connection | null,
    path: string,
    root: Node,
    practiced: SymbolSpan | null,
  ) {
    this.practiced = practiced;
    this.selectedPath = path;
    this.selectedBranch.clear();
    if (id !== null && !connection) {
      const contains = (node: Node): boolean => {
        if (node.index !== null) return node.index === id;
        if (node.path && !path.startsWith(`${node.path}/`)) return false;
        if (!mapChildren(node, node === root).some(contains)) return false;
        this.selectedBranch.add(node);
        return true;
      };
      contains(root);
    }
    this.selected = id;
    this.connection = connection;
    if (!connection) {
      this.connectionStrips = null;
      this.canvas.removeAttribute("aria-description");
    }
    this.redraw();
  }
  frameFile(id: number) {
    if (!this.root) return;
    const find = (cell: Cell): Cell | null => {
      for (const child of this.subdivide(cell)) {
        if (child.node.index === id) return child;
        if (child.node.index === null) {
          const found = find(child);
          if (found) return found;
        }
      }
      return null;
    };
    const target = find(this.root);
    if (target) {
      // Keep a short, legible directory in view. In broader folders, center
      // the file with its neighbors so the locator still conveys its address.
      const wholeFolder = this.root.node.children.length <= 16 && target.w >= 45 && target.h >= 18;
      this.scale = wholeFolder
        ? 1
        : clamp(Math.min((this.w * 0.52) / target.w, (this.h * 0.52) / target.h), 1, 8192);
      this.x = this.w / 2 - (target.x + target.w / 2) * this.scale;
      this.y = this.h / 2 - (target.y + target.h / 2) * this.scale;
      this.constrain();
      this.snapshot = this.camera();
      this.reveal = id;
      this.redraw();
    }
  }
  private signal(n: Node): Signal {
    const known = this.signals.get(n);
    if (known) return known;
    if (n.index !== null) {
      const v = this.values[n.index];
      return v == null ? { sum: 0, weight: 0 } : { sum: v * n.weight, weight: n.weight };
    }
    let sum = 0,
      weight = 0;
    for (const child of n.children) {
      const s = this.signal(child);
      sum += s.sum;
      weight += s.weight;
    }
    const value = { sum, weight };
    this.signals.set(n, value);
    return value;
  }
  summary(n: Node) {
    const s = this.signal(n);
    const prefix = n.index === null ? "Area-weighted " : "";
    const label = prefix + captions[this.layer];
    if (!s.weight) return "No data";
    const percent =
      this.layer === "fog"
        ? evidencePoints(s.sum / s.weight)
        : number.format(Math.round((100 * s.sum) / s.weight));
    return this.layer === "fog" || this.layer === "risk" || this.layer === "churn"
      ? `${label} ${percent}/100`
      : `${label} ${percent}%`;
  }
  private resize() {
    const r = this.canvas.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    if (
      r.width === this.w &&
      r.height === this.h &&
      this.canvas.width === Math.round(r.width * dpr)
    )
      return;
    const camera = this.camera();
    this.w = r.width;
    this.h = r.height;
    this.canvas.width = Math.round(r.width * dpr);
    this.canvas.height = Math.round(r.height * dpr);
    this.terrain.canvas.width = this.canvas.width;
    this.terrain.canvas.height = this.canvas.height;
    this.surface.width = this.canvas.width;
    this.surface.height = this.canvas.height;
    if (this.root) this.root = rootCell(this.root.node, r.width, r.height);
    this.branches = new WeakMap();
    this.restore(this.snapshot || camera);
  }
  camera() {
    if (this.scale === 1 && this.x === 0 && this.y === 0) return "";
    return [this.scale, this.x / (this.w || 1), this.y / (this.h || 1)]
      .map((x) => Number(x.toFixed(5)))
      .join(",");
  }
  restore(camera: string) {
    this.snapshot = camera;
    const parts = camera.split(",").map(Number);
    const valid = parts.length === 3 && parts.every(Number.isFinite);
    this.scale = valid ? clamp(parts[0] ?? 1, 1, 8192) : 1;
    this.x = valid ? (parts[1] ?? 0) * this.w : 0;
    this.y = valid ? (parts[2] ?? 0) * this.h : 0;
    this.constrain();
    this.redraw();
  }
  private constrain() {
    this.x = clamp(this.x, this.w * (1 - this.scale), 0);
    this.y = clamp(this.y, this.h * (1 - this.scale), 0);
  }
  zoom(x: number, y: number, factor: number) {
    const scale = clamp(this.scale * factor, 1, 8192),
      d = scale / this.scale;
    this.x = x - (x - this.x) * d;
    this.y = y - (y - this.y) * d;
    this.scale = scale;
    this.constrain();
    this.snapshot = this.camera();
    this.redraw();
  }
  pan(dx: number, dy: number) {
    this.x += dx;
    this.y += dy;
    this.constrain();
    this.snapshot = this.camera();
    this.redraw();
  }
  bounds(cell: Cell) {
    return {
      x: this.x + cell.x * this.scale,
      y: this.y + cell.y * this.scale,
      w: cell.w * this.scale,
      h: cell.h * this.scale,
    };
  }
  semanticTarget(x: number, y: number): Cell | null {
    if (this.scale < 1.65) return null;
    // Begin with the nearest ancestor. A fast trackpad gesture should still
    // take the reader through real folders before opening the file under it.
    for (const { cell } of this.marks) {
      const b = this.bounds(cell);
      if (x < b.x || y < b.y || x >= b.x + b.w || y >= b.y + b.h) continue;
      if ((b.w / this.w) * (b.h / this.h) >= 0.82 && b.w >= this.w * 0.57 && b.h >= this.h * 0.57)
        return cell;
    }
    return null;
  }
  enterRange(cell: Cell) {
    if (this.keyboardActive) this.keyboardEntry = cell.node;
    this.scale = clamp(
      Math.max(
        this.scale * 1.35,
        Math.min(this.w / cell.w, this.h / cell.h),
        240 / cell.w,
        150 / cell.h,
      ),
      1,
      8192,
    );
    this.x = this.w / 2 - (cell.x + cell.w / 2) * this.scale;
    // Start the district at the top when it is shorter than the viewport.
    // Centering would spend that space on its parent's magnified title band.
    this.y =
      cell.h * this.scale <= this.h
        ? -cell.y * this.scale
        : this.h / 2 - (cell.y + cell.h / 2) * this.scale;
    this.constrain();
    this.snapshot = this.camera();
    this.enteredRange = cell.node.range ? { node: cell.node, camera: this.snapshot } : null;
    this.redraw();
  }
  keyboardEnabled(active: boolean) {
    this.keyboardActive = active;
    if (active) this.refreshKeyboard();
    else {
      this.keyboardTargets = [];
      this.keyboardChanged(null);
    }
  }
  keyboardSelect(position: "first" | "last" | "next" | "previous") {
    if (!this.keyboardActive) this.keyboardEnabled(true);
    const targets = this.keyboardTargets;
    if (!targets.length) return;
    let i = targets.findIndex((t) => t.cell.node === this.keyboardNode);
    if (position === "first") i = 0;
    else if (position === "last") i = targets.length - 1;
    else i = (i + (position === "next" ? 1 : -1) + targets.length) % targets.length;
    const target = targets[i];
    if (target) {
      this.keyboardNode = target.cell.node;
      this.keyboardChanged(target);
    }
  }
  restoreKeyboardNode(node: Node) {
    this.keyboardNode = node;
  }
  private refreshKeyboard() {
    const targets: KeyboardTarget[] = [];
    const add = (m: Mark) => {
      // An expanded real directory is activated through its visible header.
      // A range with its contents exposed has no separate header to enter.
      const height = m.expanded ? m.cell.header * this.scale : m.h;
      const x = Math.max(0, m.x),
        y = Math.max(0, m.y);
      const w = Math.min(this.w, m.x + m.w) - x,
        h = Math.min(this.h, m.y + height) - y;
      if (w > 0 && h > 0) targets.push({ cell: m.cell, x, y, w, h });
    };
    for (const m of this.marks) add(m);
    for (const m of this.previews) add(m);
    targets.sort((a, b) => a.y - b.y || a.x - b.x);
    this.keyboardTargets = targets;
    let chosen = targets.find((t) => t.cell.node === this.keyboardNode);
    if (this.keyboardEntry) {
      const entered = this.keyboardEntry;
      chosen =
        targets.find((t) => {
          for (let p = t.cell.parent; p; p = p.parent) if (p.node === entered) return true;
          return false;
        }) ?? chosen;
      this.keyboardEntry = null;
    }
    chosen ??= targets[0];
    this.keyboardNode = chosen?.cell.node ?? null;
    this.keyboardChanged(chosen ?? null);
  }
  practiceAt(cell: Cell, x: number, y: number) {
    const marker = cell.node.index !== null && this.practiceMarkers.get(cell.node.index);
    return !!marker && Math.abs(x - marker.x) <= 22 && Math.abs(y - marker.y) <= 22;
  }
  pick(x: number, y: number): Cell | null {
    if (
      this.connectionStrips &&
      (y < this.connectionStrips.top || y > this.h - this.connectionStrips.bottom)
    )
      return null;
    for (const m of this.previews) {
      if (x >= m.x && y >= m.y && x < m.x + m.w && y < m.y + m.h) return m.cell;
    }
    for (let i = this.marks.length - 1; i >= 0; i--) {
      const m = this.marks[i];
      if (m && x >= m.x && y >= m.y && x < m.x + m.w && y < m.y + m.h) return m.cell;
    }
    return null;
  }
  private subdivide(cell: Cell) {
    let boxes = this.branches.get(cell);
    if (!boxes) {
      boxes = divide(cell, mapChildren(cell.node, cell === this.root));
      this.branches.set(cell, boxes);
    }
    return boxes;
  }
  private collect(cell: Cell, dark: boolean) {
    const { node } = cell,
      x = this.x + cell.x * this.scale,
      y = this.y + cell.y * this.scale,
      w = cell.w * this.scale,
      h = cell.h * this.scale;
    if (x + w <= 0 || y + h <= 0 || x >= this.w || y >= this.h) return;
    const count = node.children.length;
    // Prefer readable districts to a mosaic of clipped prefixes. At the next
    // zoom, their exact children occupy the same world-space rectangle.
    const previewDepth = this.scale < 1.25 ? 1 : this.scale < 2 ? 2 : 4;
    const testDistrict = /^(?:__tests__|tests?|fixtures)$/i.test(node.name);
    const expanded =
      node.index === null &&
      cell.depth <= previewDepth &&
      !(testDistrict && this.root?.node.path === "" && this.scale < 1.4) &&
      w >= 100 &&
      h >= 60 &&
      (!node.range || (w >= 220 && h >= 125)) &&
      (count <= 1 || w * h >= Math.min(30, count) * (node.range ? 1700 : 850));
    const s = !expanded || this.layer === "fog" ? this.signal(node) : null;
    const evidence = s?.weight ? clamp(s.sum / s.weight, 0, 1) : null;
    const step = s?.weight ? Math.round(clamp(s.sum / s.weight, 0, 1) * 6) : -1;
    const fill =
      expanded && this.layer !== "fog"
        ? dark
          ? cell.depth === 1
            ? "#2d403e"
            : "#334845"
          : cell.depth === 1
            ? "#d6d9c9"
            : "#e2e4d8"
        : (ramps[this.layer][step] ?? missingColor);
    const mark = { cell, x, y, w, h, step, fill, evidence, expanded };
    this.marks.push(mark);
    if (node.index !== null) this.byFile.set(node.index, mark);
    if (expanded) for (const c of this.subdivide(cell)) this.collect(c, dark);
  }
  private draw() {
    if (!this.root || !this.w || !this.h) return;
    const { ctx, w, h } = this,
      dark = this.media.matches;
    ctx.setTransform(this.canvas.width / w, 0, 0, this.canvas.height / h, 0, 0);
    this.marks = [];
    this.previews = [];
    this.byFile.clear();
    for (const c of this.subdivide(this.root)) this.collect(c, dark);
    const bg = dark ? "#172321" : "#f2f0e7";
    ctx.clearRect(0, 0, w, h);
    this.terrain.canvas.hidden = !!this.gl;
    if (this.gl) {
      this.gl.draw(this.surface, w, h, this.marks, bg);
    } else {
      const ctx = this.terrain;
      ctx.setTransform(this.canvas.width / w, 0, 0, this.canvas.height / h, 0, 0);
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);
      for (const m of this.marks) {
        const gap = Math.min(1.5, m.w * 0.06, m.h * 0.06);
        ctx.fillStyle = m.fill;
        ctx.fillRect(m.x, m.y, m.w - gap, m.h - gap);
      }
    }
    this.fog.update(w, h, this.marks, this.layer === "fog", this.x, this.y);
    if (this.reveal !== null && this.gain?.id === this.reveal) {
      const territory = this.byFile.get(this.reveal);
      if (territory) this.fog.lift(territory, this.gain.previous, this.gain.current, w, h);
      this.reveal = null;
    }
    const labels = new MapLabels(
      {
        ctx,
        dark,
        layer: this.layer,
        w,
        h,
        x: this.x,
        y: this.y,
        scale: this.scale,
        root: this.root,
        historical: this.historical,
        filePrefix: this.filePrefix,
        selected: this.selected,
        hasPractice: this.hasPractice,
      },
      this.labelCache,
    );
    let visible = 0;
    for (const m of this.marks) {
      if (!m.expanded) visible++;
      labels.annotate(m);
    }
    this.previews = labels.entrances;
    this.practiceMarkers = labels.practiceMarkers;
    for (const entry of this.previews) {
      const id = entry.cell.node.index;
      if (id !== null) this.byFile.set(id, entry);
    }
    if (this.selected !== null && !this.connection) {
      const anchor =
        this.byFile.get(this.selected) ??
        this.marks.findLast((m) => this.selectedBranch.has(m.cell.node));
      if (anchor) {
        const left = Math.max(2, anchor.x + 2),
          top = Math.max(2, anchor.y + 2);
        const width = Math.min(w - left - 2, anchor.x + anchor.w - left - 2);
        const height = Math.min(h - top - 2, anchor.y + anchor.h - top - 2);
        if (width > 3 && height > 3) {
          ctx.lineWidth = 4;
          ctx.strokeStyle = "#1a3540";
          ctx.strokeRect(left, top, width, height);
          ctx.lineWidth = 2;
          ctx.strokeStyle = "#ffcd70";
          ctx.strokeRect(left, top, width, height);
          if (width > 95 && height > 48) {
            const name = this.selectedPath.split("/").at(-1) ?? "";
            const file = anchor.cell.node.index === this.selected;
            const score = file && this.layer === "fog" ? this.values[this.selected] : null;
            const points = score == null ? null : evidencePoints(score);
            const range =
              file && this.practiced ? `L${this.practiced.start}–${this.practiced.end}` : "";
            const caption = !file
              ? `Inside · ${name}`
              : range
                ? `Practiced ${range}`
                : points !== null
                  ? `${points}/100 file evidence`
                  : "Selected file";
            const detail = range && points !== null ? `${points}/100 file evidence` : "";
            const font = "600 11px Menlo,Consolas,monospace";
            const plate = Math.min(
              width - 3,
              Math.max(60, labels.measure(caption, font) + 12, labels.measure(detail, font) + 12),
            );
            const plateHeight = (detail ? 34 : 18) + (points !== null ? 4 : 0);
            const y = top + height - plateHeight;
            ctx.fillStyle = "#17353c";
            ctx.fillRect(left + 1, y, plate, plateHeight - 1);
            labels.label(caption, left + 6, y + 12, plate - 9, "#fff7dc", font);
            if (detail) labels.label(detail, left + 6, y + 27, plate - 9, "#ebeee1", font);
            if (score != null) {
              ctx.fillStyle = "#587074";
              ctx.fillRect(left + 6, top + height - 5, plate - 12, 2);
              ctx.fillStyle = "#f7cc7e";
              ctx.fillRect(left + 6, top + height - 5, (plate - 12) * score, 2);
            }
          }
        }
      }
    }
    if (this.keyboardActive) this.refreshKeyboard();
    if (this.connection)
      this.connectionStrips = drawConnection(
        this.canvas,
        ctx,
        labels,
        this.connection,
        this.marks,
        this.byFile,
        w,
        h,
        dark,
      );
    const explicit = this.enteredRange?.camera === this.snapshot ? this.enteredRange.node : null;
    const focus =
      this.scale > 1.05
        ? (this.marks.find((m) => explicit && m.cell.node === explicit) ??
          this.marks.findLast((m) => {
            if (!m.cell.node.range || !m.expanded) return false;
            // A shareable range camera fits one of its dimensions to the window.
            // Wide, shallow ranges can occupy far less than half its height.
            const fitsWidth = Math.abs(m.w - this.w) < 2 && Math.abs(m.x) < 2;
            const fitsHeight = Math.abs(m.h - this.h) < 2 && Math.abs(m.y) < 2;
            return (
              (fitsWidth && Math.abs(m.y) < 2) ||
              (fitsHeight && Math.abs(m.x + m.w / 2 - this.w / 2) < 2)
            );
          }))
        : null;
    if (focus) {
      ctx.strokeStyle = dark ? "#cee0c4" : "#496638";
      ctx.lineWidth = 2;
      ctx.strokeRect(focus.x + 1, focus.y + 1, focus.w - 2, focus.h - 2);
    }
    this.painted(
      visible,
      focus
        ? `Range · ${focus.cell.node.name} · ${territoryCount(focus.cell.node, this.historical)}`
        : "",
    );
    if (!this.backendReady) {
      this.backendReady = true;
      this.gpuFrame = requestAnimationFrame(this.chooseBackend);
    }
  }
  destroy() {
    cancelAnimationFrame(this.gpuFrame);
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    this.media.removeEventListener("change", this.redraw);
    this.surface.removeEventListener("webglcontextlost", this.lost);
    this.gl?.destroy();
    this.fog.destroy();
  }
}
