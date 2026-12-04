// One continuous sheet of weather lies between the terrain and its labels.
// The texture describes atmosphere; only the evidence mask carries data.
import { missingColor, ramps } from "./colors";
import type { Rect } from "./layout";

type Territory = Rect & { cell: { depth: number }; evidence: number | null };
const width = 256;
const height = 180;
let cloud: HTMLCanvasElement | undefined;

function cloudTile() {
  if (cloud) return cloud;
  const tile = document.createElement("canvas");
  tile.width = width;
  tile.height = height;
  const ctx = tile.getContext("2d");
  if (!ctx) return tile;
  const pixels = ctx.createImageData(width, height);
  // A periodic field avoids a seam when a cloud crosses the edge of the map.
  const lattice = new Float32Array(64 * 64);
  let seed = 23019;
  for (let i = 0; i < lattice.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    lattice[i] = seed / 4294967296;
  }
  const noise = (x: number, y: number, periods: number) => {
    x *= periods;
    y *= periods;
    const ix = Math.floor(x),
      iy = Math.floor(y);
    const dx = x - ix,
      dy = y - iy;
    const a = dx * dx * (3 - 2 * dx),
      b = dy * dy * (3 - 2 * dy);
    const sample = (i: number, j: number) =>
      lattice[(i & (periods - 1)) + 64 * (j & (periods - 1))] ?? 0;
    const lo = sample(ix, iy) * (1 - a) + sample(ix + 1, iy) * a;
    const hi = sample(ix, iy + 1) * (1 - a) + sample(ix + 1, iy + 1) * a;
    return lo + (hi - lo) * b;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = x / width,
        v = y / height;
      // Broad air masses carry finer billows. The small folds catch warmer
      // light at the cloud tops while the translucent edges stay cool.
      const w = u + 0.12 * noise(u + 0.28, v, 4);
      const h = v + 0.14 * noise(u, v - 0.34, 4) + 0.07 * Math.sin(2 * Math.PI * u);
      const folds = 1 - Math.abs(2 * noise(w + 0.27, h, 16) - 1);
      const density =
        0.38 * noise(w - 0.4, h, 2) +
        0.3 * noise(w, h, 4) +
        0.17 * noise(w, h, 8) +
        0.08 * folds +
        0.045 * noise(w, h, 32) +
        0.025 * noise(w, h, 64);
      const light = Math.max(0, Math.min(1, (density - 0.31) / 0.39));
      const edge = Math.max(0, 1 - Math.abs(2 * light - 1));
      const i = 4 * (x + width * y);
      pixels.data[i] = 151 + 72 * light;
      pixels.data[i + 1] = 181 + 51 * light;
      pixels.data[i + 2] = 189 + 42 * light + edge * 4;
      // Keep a visible veil even between bright wisps. A hole in the
      // weather texture must never look like a verified patch in a file.
      pixels.data[i + 3] = 147 + light * light * (3 - 2 * light) * 48;
    }
  }
  ctx.putImageData(pixels, 0, 0);
  cloud = tile;
  return tile;
}

/** The legend uses the same ground colour, air and score opacity as a file. */
export function drawEvidenceSwatch(canvas: HTMLCanvasElement, score: number) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.fillStyle = ramps.fog[Math.round(score * 6)] ?? missingColor;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.globalAlpha = 1 - score;
  ctx.drawImage(cloudTile(), 14, 6, 112, 51, 0, 0, canvas.width, canvas.height);
  ctx.globalAlpha = 1;
}

export class Fog {
  private territories: Territory[] = [];
  private width = 1;
  private height = 1;
  private pattern: CanvasPattern | null = null;
  private clearing: { rect: Rect; previous: number; current: number; since: number } | null = null;
  private frame = 0;
  private last = 0;
  private elapsed = 0;
  private enabled = false;
  private hasMist = false;
  private moving = true;
  private visible = true;
  private observer: IntersectionObserver;
  private reduced = matchMedia("(prefers-reduced-motion: reduce)");
  private offset = { x: 0, y: 0 };
  private ctx: CanvasRenderingContext2D;
  constructor(private canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("Cannot open the fog canvas.");
    this.ctx = ctx;
    this.observer = new IntersectionObserver(([entry]) => {
      this.visible = !!entry?.isIntersecting;
      this.schedule();
    });
    this.observer.observe(canvas);
    this.reduced.addEventListener("change", this.schedule);
    document.addEventListener("visibilitychange", this.schedule);
  }
  setMotion(on: boolean) {
    this.moving = on;
    this.schedule();
  }
  update(w: number, h: number, marks: Territory[], active: boolean, x: number, y: number) {
    // A directory and all its descendants with the same score form a
    // single continuous field. The ground canvas still draws every border.
    const first = marks[0]?.evidence;
    this.territories =
      active && first != null && marks.every((m) => m.evidence === first)
        ? marks.filter((m) => m.cell.depth === 1)
        : marks;
    this.width = w;
    this.height = h;
    this.hasMist = active && marks.some((m) => m.evidence !== null && m.evidence < 1);
    this.enabled = this.hasMist;
    this.canvas.hidden = !this.enabled;
    if (!this.enabled) {
      this.clearing = null;
      this.schedule();
      return;
    }
    // A soft cloud has no fine edge to resolve. Keep the weather raster small
    // even on Retina displays, independently of the full-resolution labels.
    const scale = Math.min(0.5, 520 / w);
    const width = Math.max(1, Math.round(w * scale)),
      height = Math.max(1, Math.round(h * scale));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    this.offset = { x: x * scale * 0.16, y: y * scale * 0.16 };
    this.advance(performance.now());
    this.paint();
    this.schedule();
  }
  lift(
    rect: Rect,
    previous: number,
    current: number,
    viewportWidth: number,
    viewportHeight: number,
  ) {
    if (current <= previous || this.reduced.matches || !this.moving) return;
    const sx = this.canvas.width / viewportWidth,
      sy = this.canvas.height / viewportHeight;
    this.clearing = {
      rect: { x: rect.x * sx, y: rect.y * sy, w: rect.w * sx, h: rect.h * sy },
      previous,
      current,
      since: performance.now(),
    };
    this.enabled = true;
    this.canvas.hidden = false;
    this.paint();
    this.schedule();
  }
  private paint() {
    const { width: w, height: h } = this.canvas;
    const tile = cloudTile();
    const ctx = this.ctx;
    const tw = Math.max(240, Math.round(w * 1.15), Math.round(h * 1.48)),
      th = Math.round((tw * tile.height) / tile.width);
    const dx = (this.elapsed * 0.005 + this.offset.x) % tw;
    const dy = (this.elapsed * 0.0017 + this.offset.y) % th;
    ctx.clearRect(0, 0, w, h);
    // Build the evidence mask in the destination surface. Moving a second
    // canvas into this one for every camera frame stalls WebKit's compositor.
    ctx.save();
    ctx.scale(w / this.width, h / this.height);
    ctx.fillStyle = "#000";
    for (const region of this.territories) {
      ctx.clearRect(region.x, region.y, region.w, region.h);
      if (region.evidence === null || region.evidence >= 1) continue;
      ctx.globalAlpha = 1 - region.evidence;
      ctx.fillRect(region.x, region.y, region.w - 1, region.h - 1);
    }
    ctx.restore();
    if (this.clearing) {
      const { rect, previous, current, since } = this.clearing;
      const t = Math.min(1, (performance.now() - since) / 1250);
      if (t < 1 && this.moving && !this.reduced.matches) {
        ctx.clearRect(rect.x, rect.y, rect.w, rect.h);
        ctx.fillStyle = `rgba(0,0,0,${1 - previous - (current - previous) * t})`;
        ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
      } else {
        this.clearing = null;
        this.enabled = this.hasMist;
        this.canvas.hidden = !this.enabled;
      }
    }
    this.pattern ??= ctx.createPattern(tile, "repeat");
    if (!this.pattern) return;
    // Move the drawing context, rather than mutating the cached pattern.
    // WebKit can reuse a previously rasterized pattern transform even after
    // setTransform succeeds, leaving the atmospheric field visibly still.
    const sx = tw / tile.width,
      sy = th / tile.height;
    ctx.save();
    ctx.translate(dx, dy);
    ctx.scale(sx, sy);
    ctx.globalCompositeOperation = "source-in";
    ctx.fillStyle = this.pattern;
    ctx.fillRect(-dx / sx, -dy / sy, w / sx, h / sy);
    ctx.restore();
  }
  private schedule = () => {
    if (this.enabled && this.visible && this.moving && !this.reduced.matches && !document.hidden) {
      if (!this.frame) this.frame = requestAnimationFrame(this.tick);
    } else {
      cancelAnimationFrame(this.frame);
      this.frame = this.last = 0;
    }
  };
  private advance(now: number) {
    if (this.last && this.moving && !this.reduced.matches)
      this.elapsed += Math.max(0, Math.min(150, now - this.last));
    this.last = now;
  }
  private tick = (now: number) => {
    this.frame = 0;
    if (!this.last) this.last = now;
    if (now - this.last >= 80) {
      this.advance(now);
      this.paint();
    }
    this.schedule();
  };
  destroy() {
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    this.reduced.removeEventListener("change", this.schedule);
    document.removeEventListener("visibilitychange", this.schedule);
  }
}
