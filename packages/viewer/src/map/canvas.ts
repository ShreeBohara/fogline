import type { Bundle, Files } from "../bundle/data";
import { survivingShare } from "../facts";
import { fileLabelColor, type Layer, missingColor, ramps } from "./colors";
import { type Cell, layout, type Node, type Rect, tree } from "./layout";
import { WebGLFills } from "./webgl";

const labelColors = {
  surviving: ramps.surviving.map(fileLabelColor),
  share: ramps.share.map(fileLabelColor),
  churn: ramps.churn.map(fileLabelColor),
};
const missingLabel = fileLabelColor(missingColor);
export interface Renderer {
  mount(
    canvas: HTMLCanvasElement,
    painted: (count: number) => void,
    surface?: HTMLCanvasElement,
  ): void;
  setData(data: Bundle): void;
  setSurvivingFiles(files: Files): void;
  setColors(layer: Layer): void;
  flyTo(box: Rect | null): void;
  pick(x: number, y: number): Cell | null;
  destroy(): void;
  zoom(x: number, y: number, factor: number): void;
  pan(dx: number, dy: number): void;
  select(index: number | null): void;
}
// One layout, camera and label renderer for both fill backends.
export class CanvasMap implements Renderer {
  private canvas!: HTMLCanvasElement;
  private surface?: HTMLCanvasElement;
  private fills?: WebGLFills;
  private ctx!: CanvasRenderingContext2D;
  private resize?: ResizeObserver;
  private media = matchMedia("(prefers-color-scheme: dark)");
  private painted: ((count: number) => void) | undefined;
  private root: Node | undefined;
  private files: Files | undefined;
  private cells: Cell[] = [];
  private palette: Layer = "share";
  private maxChurn = 1;
  private colorSteps = new Int8Array();
  private scale = 1;
  private x = 0;
  private y = 0;
  private w = 0;
  private h = 0;
  private selected: number | null = null;
  private frame = 0;
  private redraw = () => {
    if (!this.frame)
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        this.draw();
      });
  };
  private loseSurface = () => {
    this.fills?.destroy();
    this.fills = undefined;
    if (this.surface) this.surface.hidden = true;
    this.redraw();
  };
  mount(canvas: HTMLCanvasElement, painted: (count: number) => void, surface?: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("This browser could not open the map canvas.");
    this.ctx = ctx;
    if (surface) {
      this.surface = surface;
      this.fills = WebGLFills.create(surface) ?? undefined;
      surface.hidden = !this.fills;
      surface.addEventListener("webglcontextlost", this.loseSurface);
    }
    this.painted = painted;
    this.resize = new ResizeObserver(() => this.size());
    this.resize.observe(canvas);
    this.media.addEventListener("change", this.redraw);
  }
  private size() {
    const { width, height } = this.canvas.getBoundingClientRect();
    if (width <= 0 || height <= 0) return;

    const previous = { x: 0, y: 0, w: this.w, h: this.h };
    const adjusted = this.scale !== 1 || this.x !== 0 || this.y !== 0;
    const oldCenter = {
      x: (this.w / 2 - this.x) / this.scale,
      y: (this.h / 2 - this.y) / this.scale,
    };
    const anchor = adjusted ? this.pick(this.w / 2, this.h / 2) : null;

    this.w = width;
    this.h = height;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.cells = this.root ? layout(this.root, width, height) : [];
    if (this.surface && this.fills) {
      this.surface.width = this.canvas.width;
      this.surface.height = this.canvas.height;
      this.fills.setCells(this.cells);
      this.fills.setColors(this.colorSteps, ramps[this.palette], missingColor);
    }
    if (adjusted && previous.w > 0 && previous.h > 0) {
      // A new aspect ratio can rearrange the treemap. Keep the same cell at the center.
      const target = anchor && this.cells.find((cell) => cell.node === anchor.node);
      const from = target && anchor ? anchor : previous;
      const to = target || { x: 0, y: 0, w: width, h: height };
      const centerX = to.x + ((oldCenter.x - from.x) / from.w) * to.w;
      const centerY = to.y + ((oldCenter.y - from.y) / from.h) * to.h;
      this.x = width / 2 - centerX * this.scale;
      this.y = height / 2 - centerY * this.scale;
    }
    this.redraw();
  }
  setData(data: Bundle) {
    this.files = data.files;
    this.root = tree(data.files);
    this.maxChurn = data.files.commits.reduce((a, b) => Math.max(a, b), 1);
    this.updateColorSteps();
    this.size();
  }
  setSurvivingFiles(files: Files) {
    // The new columns do not change cell geometry or the camera.
    this.files = files;
    if (this.palette === "surviving") this.refreshColors();
  }
  setColors(layer: Layer) {
    if (this.palette === layer) return;
    this.palette = layer;
    this.refreshColors();
  }
  private refreshColors() {
    this.updateColorSteps();
    this.fills?.setColors(this.colorSteps, ramps[this.palette], missingColor);
    this.redraw();
  }
  private updateColorSteps() {
    const files = this.files;
    if (!files) return;
    this.colorSteps = new Int8Array(files.n);
    const maxChurn = Math.log1p(this.maxChurn);
    for (let index = 0; index < files.n; index++) {
      const commits = files.commits[index] ?? 0;
      const added = files.added[index] ?? 0;
      const value =
        this.palette === "surviving"
          ? survivingShare(files, index)
          : this.palette === "share"
            ? added
              ? (files.added_agent[index] ?? 0) / added
              : null
            : commits
              ? Math.log1p(commits) / maxChurn
              : null;
      this.colorSteps[index] = value === null ? -1 : Math.round(Math.min(1, value) * 6);
    }
  }
  select(index: number | null) {
    this.selected = index;
    this.redraw();
  }
  flyTo(box: Rect | null) {
    this.scale = box ? Math.min(10000, this.w / box.w, this.h / box.h) : 1;
    this.x = box ? (this.w - box.w * this.scale) / 2 - box.x * this.scale : 0;
    this.y = box ? (this.h - box.h * this.scale) / 2 - box.y * this.scale : 0;
    this.redraw();
  }
  pan(dx: number, dy: number) {
    this.x += dx;
    this.y += dy;
    this.redraw();
  }
  zoom(x: number, y: number, factor: number) {
    const scale = Math.max(1, Math.min(10000, this.scale * factor));
    const d = scale / this.scale;
    this.x = x - (x - this.x) * d;
    this.y = y - (y - this.y) * d;
    this.scale = scale;
    if (scale === 1) this.flyTo(null);
    else this.redraw();
  }
  pick(x: number, y: number) {
    const u = (x - this.x) / this.scale,
      v = (y - this.y) / this.scale;
    for (let i = this.cells.length - 1; i >= 0; i--) {
      const cell = this.cells[i];
      if (cell && u >= cell.x && u < cell.x + cell.w && v >= cell.y && v < cell.y + cell.h)
        return cell;
    }
    return null;
  }
  private draw() {
    const { ctx, w, h, files } = this;
    if (!files || !w || !h) return;
    const dark = this.media.matches;
    const background = dark ? "#182327" : "#fcfcf7";
    ctx.setTransform(this.canvas.width / w, 0, 0, this.canvas.height / h, 0, 0);
    if (this.surface && this.fills) {
      this.fills.draw(this.surface, this.x, this.y, w, h, this.scale, background);
      ctx.clearRect(0, 0, w, h);
    } else {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, w, h);
    }
    let visible = 0;
    for (const cell of this.cells) {
      const x = this.x + cell.x * this.scale,
        y = this.y + cell.y * this.scale,
        cw = cell.w * this.scale,
        ch = cell.h * this.scale;
      if (x + cw <= 0 || y + ch <= 0 || x >= w || y >= h) continue;
      const index = cell.node.index;
      if (index === null) {
        if (!this.fills) {
          ctx.fillStyle = background;
          ctx.fillRect(x, y, cw, ch);
        }
        if (cell.header * this.scale >= 13 && cw > 44)
          this.label(
            `${cell.node.name}/`,
            x + 4,
            y + Math.min(cell.header * this.scale, 20) - 5,
            cw - 8,
            dark ? "#d0dfd9" : "#314443",
            true,
          );
      } else {
        visible++;
        const step = this.colorSteps[index] ?? -1;
        if (!this.fills) {
          const gap = Math.min(0.8, cw * 0.07, ch * 0.07);
          ctx.fillStyle = ramps[this.palette][step] ?? missingColor;
          ctx.fillRect(x, y, Math.max(0.15, cw - gap), Math.max(0.15, ch - gap));
        }
        const ink = labelColors[this.palette][step] ?? missingLabel;
        if (ch >= 20 && cw >= 44)
          this.label(cell.node.name, x + 4, y + Math.min(16, ch * 0.6), cw - 8, ink, false);
        if (index === this.selected) {
          ctx.strokeStyle = ink;
          ctx.lineWidth = 3;
          ctx.strokeRect(x + 1.5, y + 1.5, Math.max(0, cw - 3), Math.max(0, ch - 3));
        }
      }
    }
    this.painted?.(visible);
  }
  private label(text: string, x: number, y: number, width: number, color: string, dir: boolean) {
    const ctx = this.ctx;
    ctx.font = dir ? "600 12px Verdana, sans-serif" : "11px Verdana, sans-serif";
    ctx.fillStyle = color;
    if (ctx.measureText(text).width <= width) {
      ctx.fillText(text, x, y);
      return;
    }
    // Skip labels that won't fit. Zoom reveals the full name without collisions.
  }
  destroy() {
    cancelAnimationFrame(this.frame);
    this.resize?.disconnect();
    this.surface?.removeEventListener("webglcontextlost", this.loseSurface);
    if (this.surface) this.surface.hidden = true;
    this.fills?.destroy();
    this.media.removeEventListener("change", this.redraw);
  }
}
