import { evidencePoints } from "../facts";
import { fileLabelColor, type Layer, missingColor, ramps } from "./colors";
import { type Cell, divide, mapChildren, type Node, rootCell, territoryCount } from "./layout";
import { WebGLFills } from "./webgl";

const inks = Object.fromEntries(
  Object.entries(ramps).map(([k, v]) => [k, v.map(fileLabelColor)]),
) as Record<Layer, string[]>;
const missingInk = fileLabelColor(missingColor);
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const number = new Intl.NumberFormat("en-US");
type Mark = {
  cell: Cell;
  x: number;
  y: number;
  w: number;
  h: number;
  expanded: boolean;
  step: number;
  fill: string;
};
type Endpoint = { id: number; path: string; noArea: string };
export type KeyboardTarget = { cell: Cell; x: number; y: number; w: number; h: number };
export type Connection = { from: Endpoint; to: Endpoint };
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
  private samples = new WeakMap<Node, Node[]>();
  private byFile = new Map<number, Mark>();
  private frame = 0;
  private gpuFrame = 0;
  private backendReady = false;
  private snapshot = "";
  private enteredRange: { node: Node; camera: string } | null = null;
  private selected: number | null = null;
  private connection: Connection | null = null;
  private connectionStrips: { top: number; bottom: number } | null = null;
  private widths = new Map<string, number>();
  private hatch: CanvasPattern | null = null;

  constructor(
    private canvas: HTMLCanvasElement,
    private surface: HTMLCanvasElement,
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
    const pattern = document.createElement("canvas");
    pattern.width = 12;
    pattern.height = 12;
    const h = pattern.getContext("2d");
    if (h) {
      h.strokeStyle = "rgba(235,245,234,.11)";
      h.lineWidth = 0.8;
      h.beginPath();
      h.moveTo(-1, 1);
      h.lineTo(1, -1);
      h.moveTo(0, 12);
      h.lineTo(12, 0);
      h.moveTo(11, 13);
      h.lineTo(13, 11);
      h.stroke();
      this.hatch = ctx.createPattern(pattern, "repeat");
    }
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
    if (node.range && !node.range.folders && node.children.length <= 80) {
      const prefix = node.range.first.match(/^[^._-]+[._-]/u)?.[0];
      if (prefix && node.children.every((child) => child.name.startsWith(prefix)))
        this.filePrefix = prefix;
    }
    this.branches = new WeakMap();
    this.redraw();
  }
  setMetric(layer: Layer, values: (number | null)[]) {
    this.values = values;
    this.layer = layer;
    this.signals = new WeakMap();
    this.redraw();
  }
  setSelection(id: number | null, connection: Connection | null) {
    this.selected = id;
    this.connection = connection;
    if (!connection) {
      this.connectionStrips = null;
      this.canvas.removeAttribute("aria-description");
    }
    this.redraw();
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
    const expanded =
      node.index === null &&
      w >= 100 &&
      h >= 60 &&
      (!node.range || (w >= 220 && h >= 125)) &&
      (count <= 1 || w * h >= Math.min(30, count) * (node.range ? 1700 : 850));
    const s = expanded ? null : this.signal(node);
    const step = s?.weight ? Math.round(clamp(s.sum / s.weight, 0, 1) * 6) : -1;
    const fill = expanded
      ? dark
        ? cell.depth === 1
          ? "#2d403e"
          : "#334845"
        : cell.depth === 1
          ? "#d6d9c9"
          : "#e2e4d8"
      : (ramps[this.layer][step] ?? missingColor);
    const mark = { cell, x, y, w, h, step, fill, expanded };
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
    if (this.gl) {
      this.gl.draw(this.surface, w, h, this.marks, bg);
      ctx.clearRect(0, 0, w, h);
    } else {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);
      for (const m of this.marks) {
        const gap = Math.min(1.5, m.w * 0.06, m.h * 0.06);
        ctx.fillStyle = m.fill;
        ctx.fillRect(m.x, m.y, m.w - gap, m.h - gap);
      }
    }
    let visible = 0;
    for (const m of this.marks) {
      if (!m.expanded) visible++;
      this.annotate(m, dark);
    }
    if (this.keyboardActive) this.refreshKeyboard();
    this.drawConnection();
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
      focus ? `Range · ${focus.cell.node.name} · ${territoryCount(focus.cell.node)}` : "",
    );
    if (!this.backendReady) {
      this.backendReady = true;
      this.gpuFrame = requestAnimationFrame(this.chooseBackend);
    }
  }
  private annotate(m: Mark, dark: boolean) {
    const { ctx } = this,
      { node } = m.cell;
    const isDir = node.index === null;
    const ink = m.expanded
      ? dark
        ? "#e6eadb"
        : "#263c33"
      : (inks[this.layer][m.step] ?? missingInk);
    if (
      !m.expanded &&
      this.layer === "fog" &&
      m.step >= 0 &&
      m.step <= 2 &&
      m.w >= 34 &&
      m.h >= 22 &&
      this.hatch
    ) {
      ctx.fillStyle = this.hatch;
      ctx.fillRect(m.x, m.y, m.w - 1.5, m.h - 1.5);
    }
    // At high magnification the tile's original top-left corner may be
    // several screens away. Keep its name inside the visible intersection.
    const left = Math.max(0, m.x);
    const y = Math.max(0, m.y);
    const w = Math.min(this.w, m.x + m.w) - left;
    const h = Math.min(this.h, m.y + m.h) - y;
    const pad = w >= 110 ? 8 : 4;
    const x = left + pad;
    if (isDir && m.expanded) {
      const head = Math.min(h, m.y + m.cell.header * this.scale - y);
      if (head >= 13 && w > 36) {
        const primary = m.cell.depth === 1 && head >= 22;
        const font = primary
          ? "600 15px 'Avenir Next',sans-serif"
          : "600 12px 'Avenir Next',sans-serif";
        const count = territoryCount(node);
        const width = this.measure(count, "10px Menlo,Consolas,monospace") + 12;
        const name = node.range ? node.name : `${node.name}/`;
        const nameWidth = Math.min(135, this.measure(name, font));
        const countWidth = w >= Math.max(165, width + nameWidth + pad * 2) ? width : 0;
        const base = y + Math.min(primary ? 21 : 16, head - 3);
        this.label(name, x, base, w - pad * 2 - countWidth, ink, font);
        if (countWidth)
          this.label(
            count,
            left + w - countWidth - 2,
            base,
            countWidth,
            ink,
            "10px Menlo,Consolas,monospace",
          );
      }
      return;
    }
    if (h < 17 || w < 27) return;
    const roomy = isDir && w > 90 && h >= 48;
    const font =
      roomy && !node.range
        ? "600 16px 'Avenir Next',sans-serif"
        : isDir
          ? "600 12px 'Avenir Next',sans-serif"
          : "11px Menlo,Consolas,monospace";
    const title = node.range ? `⊞ ${node.name}` : node.name + (isDir ? "/" : "");
    const width = w - pad * 2;
    const baseline = y + (roomy ? 22 : Math.min(15, h * 0.75));
    if (
      !isDir &&
      this.root?.node.range &&
      m.cell.depth === 1 &&
      width < 100 &&
      this.measure(title, font) > width
    ) {
      this.focusedFileName(title, x, baseline, width, h, ink, font);
    } else if (!isDir && h >= 34 && width >= 40 && this.measure(title, font) > width) {
      // Use the second line for a meaningful filename suffix when it fits.
      // Typical examples are "learning_" / "service.py" and "source." / "test.ts".
      const words = title.match(/[^._/-]+[._/-]*|[._/-]+/gu) ?? [title];
      let split = "";
      for (const word of words) {
        if (this.measure(split + word, font) > width) break;
        split += word;
      }
      if (split.length > 1 && split.length < title.length) {
        this.label(split, x, baseline, width, ink, font);
        this.label(title.slice(split.length), x, baseline + 14, width, ink, font);
      } else {
        this.label(title, x, baseline, width, ink, font);
      }
    } else this.label(title, x, baseline, width, ink, font);
    let previewTop = 48;
    if (roomy) {
      const countFont = "10px Menlo,Consolas,monospace";
      const count = territoryCount(node);
      const parts = count.split(" · ");
      if (parts.length === 2 && h >= 57 && this.measure(count, countFont) > width) {
        this.label(parts[0] ?? "", x, y + 39, width, ink, countFont);
        previewTop += 14;
        this.label(
          this.measure(parts[1] ?? "", countFont) <= width
            ? (parts[1] ?? "")
            : `${number.format(node.files)} mapped`,
          x,
          y + 53,
          width,
          ink,
          countFont,
        );
      } else {
        const text =
          this.measure(count, countFont) <= width ? count : `${number.format(node.files)} mapped`;
        this.label(text, x, y + 39, width, ink, countFont);
      }
    }
    if (roomy && w >= 108 && h >= 80 && !m.expanded) {
      // Give a large district real entrances. These text rows open the named
      // child; the title and the rest of the tile open the whole district.
      let sample = this.samples.get(node);
      if (!sample) {
        sample = node.children
          .slice()
          .sort((a, b) => b.weight - a.weight)
          .slice(0, 3);
        this.samples.set(node, sample);
      }
      const rows = Math.min(sample.length, Math.floor((h - previewTop - 6) / 19));
      for (let i = 0; i < rows; i++) {
        const child = sample[i];
        if (!child) continue;
        const top = y + previewTop + i * 19;
        const cx = x + 4;
        const cw = w - pad * 2 - 4;
        this.ctx.globalAlpha = 0.35;
        this.ctx.fillStyle = ink;
        this.ctx.fillRect(x, top, cw, 0.65);
        this.ctx.globalAlpha = 1;
        const text = child.name + (child.index === null ? "/" : "");
        this.label(text, cx, top + 14, cw - 4, ink, "10px Menlo,Consolas,monospace");
        const cell = {
          node: child,
          x: (x - this.x) / this.scale,
          y: (top - this.y) / this.scale,
          w: cw / this.scale,
          h: 19 / this.scale,
          depth: m.cell.depth + 1,
          parent: m.cell,
          header: 0,
        };
        const entrance = {
          cell,
          x,
          y: top,
          w: cw,
          h: 19,
          expanded: false,
          step: m.step,
          fill: m.fill,
        };
        this.previews.push(entrance);
        if (child.index !== null) this.byFile.set(child.index, entrance);
      }
    }
    if (node.index !== null && node.index === this.selected) {
      ctx.lineWidth = 2;
      ctx.strokeStyle = dark ? "#f8d598" : "#a94d02";
      ctx.strokeRect(m.x + 1, m.y + 1, Math.max(0, m.w - 3), Math.max(0, m.h - 3));
    }
  }
  private measure(text: string, font: string) {
    const key = font + text;
    let width = this.widths.get(key);
    if (width === undefined) {
      this.ctx.font = font;
      width = this.ctx.measureText(text).width;
      this.widths.set(key, width);
    }
    return width;
  }
  private focusedFileName(
    title: string,
    x: number,
    y: number,
    width: number,
    height: number,
    ink: string,
    font: string,
  ) {
    // In a tall, narrow tile, give filename components successive baselines.
    // Keep complete words together when possible. An oversized word can span rows.
    const columns = Math.floor(width / this.measure("0", font));
    const rows = Math.max(1, Math.min(5, Math.floor((height - 3) / 14)));
    if (columns < 3) return;
    // If the shared stem would consume almost the whole first line, lead
    // with the distinguishing part. Hover, hold and keyboard expose the full path.
    const shorten =
      this.filePrefix.length > 0 &&
      (columns <= this.filePrefix.length + 3 || title.length > rows * columns);
    let rest = Array.from(shorten ? `…${title.slice(this.filePrefix.length)}` : title);
    this.ctx.font = font;
    this.ctx.fillStyle = ink;
    for (let row = 0; row < rows && rest.length; row++) {
      let end = Math.min(rest.length, columns);
      const last = row === rows - 1 && rest.length > columns;
      if (last) end--;
      else if (rest.length > columns) {
        const boundary = rest.slice(0, columns).findLastIndex((ch) => /[._-]/u.test(ch)) + 1;
        if (boundary >= columns / 2) end = boundary;
      }
      this.ctx.fillText(rest.slice(0, end).join("") + (last ? "…" : ""), x, y + row * 14, width);
      rest = rest.slice(end);
    }
  }
  private label(text: string, x: number, y: number, width: number, color: string, font: string) {
    if (y < 0 || y > this.h + 15 || x + width < 0 || x > this.w || width < 12) return;
    const measured = this.measure(text, font);
    let label = text;
    if (measured > width) {
      const chars = Math.floor((width - 9) / Math.max(5, measured / text.length));
      if (chars < 5) return;
      label = `${text.slice(0, chars)}…`;
    }
    this.ctx.font = font;
    this.ctx.fillStyle = color;
    this.ctx.fillText(label, x, y, width);
  }
  private endpoint(endpoint: Endpoint) {
    if (endpoint.noArea) return;
    const exact = this.byFile.get(endpoint.id);
    if (exact) return exact;
    const inside = (n: Node) =>
      n.index === endpoint.id || (n.index === null && endpoint.path.startsWith(`${n.path}/`));
    return this.marks.findLast(
      (m) =>
        !m.expanded &&
        m.cell.node.index === null &&
        (m.cell.node.range ? m.cell.node.children.some(inside) : inside(m.cell.node)),
    );
  }
  private drawConnection() {
    const link = this.connection;
    if (!link) return;
    const from = this.endpoint(link.from),
      to = this.endpoint(link.to);
    const point = (m: Mark, fraction: number) => {
      const left = Math.max(0, m.x),
        right = Math.min(this.w, m.x + m.w);
      const top = Math.max(0, m.y),
        bottom = Math.min(this.h, m.y + m.h);
      return { x: left + (right - left) * fraction, y: (top + bottom) / 2 };
    };
    const source = from ? point(from, from === to ? 0.25 : 0.5) : null;
    const destination = to ? point(to, from === to ? 0.75 : 0.5) : null;
    // A separate strip holds endpoints that have no visible territory. Place
    // it on the side opposite the visible endpoint so its label stays clear.
    const stripHeight = Math.min(28, this.h / 4);
    const dock = (top: boolean) => ({ x: this.w / 2, y: top ? stripHeight : this.h - stripHeight });
    const a = source ?? dock(!destination || destination.y >= this.h / 2);
    const b = destination ?? dock(!!source && source.y >= this.h / 2);
    this.connectionStrips = null;
    const descriptions: string[] = [];
    const ctx = this.ctx;
    const ink = this.media.matches ? "#ffda90" : "#773e09";
    const halo = this.media.matches ? "#382819" : "#fff4d4";
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const [p, endpoint, mark] of [
      [a, link.from, from],
      [b, link.to, to],
    ] as const) {
      if (mark) continue;
      const top = p.y <= this.h / 2;
      this.connectionStrips ??= { top: 0, bottom: 0 };
      this.connectionStrips[top ? "top" : "bottom"] = stripHeight;
      descriptions.push(`${endpoint.path}: ${endpoint.noArea || "outside the current view"}.`);
      const y = top ? 0 : this.h - stripHeight;
      ctx.fillStyle = this.media.matches ? "#272a24" : "#faf6e9";
      ctx.fillRect(0, y, this.w, stripHeight);
      ctx.beginPath();
      ctx.moveTo(0, p.y);
      ctx.lineTo(this.w, p.y);
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1;
      ctx.stroke();
      const filename = endpoint.path.split("/").at(-1) ?? endpoint.path;
      const label = `${endpoint.noArea ? "No area" : "Outside view"} · ${filename}`;
      this.label(
        label,
        10,
        y + stripHeight / 2 + 4,
        this.w - 20,
        ink,
        "600 11px Menlo,Consolas,monospace",
      );
    }
    const description = descriptions.join(" ") || null;
    if (description !== this.canvas.ariaDescription) this.canvas.ariaDescription = description;
    const dx = b.x - a.x,
      dy = b.y - a.y;
    const length = Math.max(1, Math.hypot(dx, dy));
    const bend = Math.min(42, length * 0.13);
    const cx = (a.x + b.x) / 2 + (dy / length) * bend;
    const cy = (a.y + b.y) / 2 - (dx / length) * bend;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.quadraticCurveTo(cx, cy, b.x, b.y);
    if (!from || !to) ctx.setLineDash([5, 4]);
    ctx.strokeStyle = halo;
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.strokeStyle = ink;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.setLineDash([]);
    const angle = Math.atan2(b.y - cy, b.x - cx);
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(1, 0);
    ctx.lineTo(-12, -5);
    ctx.lineTo(-9, 0);
    ctx.lineTo(-12, 5);
    ctx.closePath();
    ctx.fillStyle = ink;
    ctx.strokeStyle = halo;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fill();
    ctx.restore();
    ctx.beginPath();
    ctx.arc(a.x, a.y, 5, 0, Math.PI * 2);
    ctx.fillStyle = ink;
    ctx.strokeStyle = halo;
    ctx.lineWidth = 2;
    ctx.fill();
    ctx.stroke();
    let first: { x: number; y: number; w: number; h: number } | null = null;
    for (const [p, endpoint, mark] of [
      [a, link.from, from],
      [b, link.to, to],
    ] as const) {
      if (!mark) continue;
      const filename = endpoint.path.split("/").at(-1) ?? endpoint.path;
      const label = mark.cell.node.index === null ? `Contains ${filename}` : filename;
      const font = "600 11px Menlo,Consolas,monospace";
      const w = Math.min(this.w - 8, 220, this.measure(label, font) + 12);
      const x = clamp(p.x - w / 2, 4, this.w - w - 4),
        h = 22;
      // Put endpoint labels outside the arc so the arrowhead stays readable
      // even when two small, adjacent territories share a border.
      const above = p === a ? a.y <= b.y : b.y < a.y;
      let y = clamp(above ? p.y - h - 10 : p.y + 10, 3, this.h - h - 3);
      if (
        first &&
        x < first.x + first.w + 2 &&
        x + w > first.x - 2 &&
        y < first.y + first.h + 2 &&
        y + h > first.y - 2
      )
        y = clamp(first.y > h + 4 ? first.y - h - 4 : first.y + first.h + 4, 3, this.h - h - 3);
      ctx.fillStyle = halo;
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, 4);
      ctx.fill();
      ctx.stroke();
      this.label(label, x + 6, y + 15, w - 12, ink, font);
      first = { x, y, w, h };
    }
    ctx.restore();
  }
  destroy() {
    cancelAnimationFrame(this.gpuFrame);
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    this.media.removeEventListener("change", this.redraw);
    this.surface.removeEventListener("webglcontextlost", this.lost);
    this.gl?.destroy();
  }
}
