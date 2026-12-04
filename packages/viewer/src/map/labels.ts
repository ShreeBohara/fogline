import { evidencePoints } from "../facts";
import { fileLabelColor, type Layer, missingColor, ramps } from "./colors";
import { type Cell, type Node, rangeEndpoints, territoryCount } from "./layout";

export type Mark = {
  cell: Cell;
  x: number;
  y: number;
  w: number;
  h: number;
  expanded: boolean;
  step: number;
  fill: string;
  evidence: number | null;
};
const inks = Object.fromEntries(
  Object.entries(ramps).map(([k, v]) => [k, v.map(fileLabelColor)]),
) as Record<Layer, string[]>;
const missingInk = fileLabelColor(missingColor);
const number = new Intl.NumberFormat("en-US");

type LabelView = {
  ctx: CanvasRenderingContext2D;
  dark: boolean;
  layer: Layer;
  historical: boolean;
  w: number;
  h: number;
  x: number;
  y: number;
  scale: number;
  root: Cell;
  filePrefix: string;
  selected: number | null;
  hasPractice: (node: Node) => boolean;
};
export class LabelCache {
  widths = new Map<string, number>();
  samples = new WeakMap<Node, Node[]>();
}
/** All text and secondary entrances for a single paint. Geometry is stable
 * while drawing, so hit testing and the keyboard use the exact painted rows. */
export class MapLabels {
  entrances: Mark[] = [];
  practiceMarkers = new Map<number, { x: number; y: number }>();
  constructor(
    private view: LabelView,
    private cache: LabelCache,
  ) {}
  annotate(m: Mark) {
    const { ctx, dark } = this.view,
      { node } = m.cell;
    const isDir = node.index === null;
    // The historical ramps include dark navy and pale green. Choose an ink
    // that keeps narrow source names readable against each actual fill.
    const ink =
      this.view.layer === "fog"
        ? "#142e33"
        : m.expanded
          ? dark
            ? "#f7f7ec"
            : "#172e32"
          : (inks[this.view.layer][m.step] ?? missingInk);
    // At high magnification the tile's original top-left corner may be
    // several screens away. Keep its name inside the visible intersection.
    const left = Math.max(0, m.x);
    const y = Math.max(0, m.y);
    const w = Math.min(this.view.w, m.x + m.w) - left;
    const h = Math.min(this.view.h, m.y + m.h) - y;
    if (this.view.layer === "fog" && (!isDir || node.range) && w >= 8 && h >= 8) {
      // Draw the shared edge above the mist so equally scored neighbors remain separate.
      const right = Math.round(m.x + m.w) - 0.5,
        bottom = Math.round(m.y + m.h) - 0.5;
      ctx.strokeStyle = "rgba(30,59,64,.43)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(right, m.y);
      ctx.lineTo(right, bottom);
      ctx.lineTo(m.x, bottom);
      ctx.stroke();
    }
    const pad = w >= 110 ? 8 : 4;
    const practiced =
      this.view.layer === "fog" && this.view.hasPractice(node) && w >= 15 && h >= 15;
    const markerWidth = practiced ? 17 : 0;
    const x = left + pad + markerWidth;
    if (practiced) {
      const cx = Math.min(left + w - 7, left + pad + 6);
      const cy = y + (h >= 48 && isDir ? 15 : 9);
      if (node.index !== null) this.practiceMarkers.set(node.index, { x: cx, y: cy });
      ctx.fillStyle = "#164a41";
      ctx.beginPath();
      ctx.arc(cx, cy, 6.5, 0, 2 * Math.PI);
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.font = "bold 10px sans-serif";
      ctx.fillText("✓", cx - 4, cy + 3.5);
    }
    if (
      this.view.layer === "fog" &&
      isDir &&
      !node.range &&
      m.cell.depth <= 2 &&
      w >= 55 &&
      h >= 42
    ) {
      // Shelf lines mark actual directory boundaries over the shared weather.
      // Draw in world coordinates so a partly off-screen folder gains no false edge.
      ctx.strokeStyle = m.cell.depth === 1 ? "rgba(29,62,68,.78)" : "rgba(29,62,68,.52)";
      ctx.lineWidth = m.cell.depth === 1 ? 2.5 : 1.5;
      ctx.strokeRect(m.x + 1, m.y + 1, m.w - 2, m.h - 2);
    }
    if (isDir && m.expanded) {
      const head = Math.min(h, m.y + m.cell.header * this.view.scale - y);
      if (head >= 13 && w > 36) {
        const primary = m.cell.depth === 1 && head >= 22;
        const font = primary
          ? "700 16px 'Avenir Next',sans-serif"
          : "600 12px 'Avenir Next',sans-serif";
        const count = territoryCount(node, this.view.historical);
        const width = this.measure(count, "10px Menlo,Consolas,monospace") + 12;
        const name = node.range ? node.name : `${node.name}/`;
        const nameWidth = Math.min(135, this.measure(name, font));
        const countWidth =
          w >= Math.max(165, width + nameWidth + pad * 2 + markerWidth) ? width : 0;
        const base = y + Math.min(primary ? 21 : 16, head - 3);
        this.label(name, x, base, w - pad * 2 - countWidth - markerWidth, ink, font);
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
    const major = roomy && !node.range && m.cell.depth === 1 && w >= 205 && h >= 135;
    const font = major
      ? "600 24px Georgia,serif"
      : roomy && !node.range
        ? "600 16px 'Avenir Next',sans-serif"
        : isDir
          ? "600 12px 'Avenir Next',sans-serif"
          : "11px Menlo,Consolas,monospace";
    const title = node.range
      ? node.name.endsWith("*")
        ? `⊞ ${node.name}`
        : node.name
      : node.name + (isDir ? "/" : "");
    const width = w - pad * 2 - markerWidth;
    const baseline = y + (major ? 30 : roomy ? 22 : Math.min(15, h * 0.75));
    const wrappedRange =
      node.range && !node.name.endsWith("*") && h >= 40 && this.measure(title, font) > width;
    if (wrappedRange && node.range) {
      const [first, last] = rangeEndpoints(node.range.first, node.range.last);
      this.label(first, x, baseline, width, ink, font);
      this.label(`–${last}`, x, baseline + 14, width, ink, font);
    } else if (
      !isDir &&
      this.view.filePrefix &&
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
    let previewTop = major ? 58 : 48;
    if (major && this.view.layer === "fog" && h >= 180 && m.evidence !== null) {
      this.label(
        m.evidence === 0
          ? "No recorded evidence"
          : `Area-weighted evidence · ${evidencePoints(m.evidence)}/100`,
        x,
        y + 70,
        width,
        ink,
        "600 11px Menlo,Consolas,monospace",
      );
      previewTop = 83;
    }
    const countBaseline = major ? 48 : wrappedRange ? 53 : 39;
    if (roomy && h >= countBaseline + 4) {
      previewTop = Math.max(previewTop, countBaseline + 9);
      const countFont = "10px Menlo,Consolas,monospace";
      const count = territoryCount(node, this.view.historical);
      const parts = count.split(" · ");
      if (parts.length === 2 && h >= countBaseline + 18 && this.measure(count, countFont) > width) {
        this.label(parts[0] ?? "", x, y + countBaseline, width, ink, countFont);
        previewTop += 14;
        this.label(
          this.measure(parts[1] ?? "", countFont) <= width
            ? (parts[1] ?? "")
            : `${number.format(node.files)} ${this.view.historical ? "now" : "mapped"}`,
          x,
          y + countBaseline + 14,
          width,
          ink,
          countFont,
        );
      } else {
        const text =
          this.measure(count, countFont) <= width
            ? count
            : `${number.format(node.files)} ${this.view.historical ? "now" : "mapped"}`;
        this.label(text, x, y + countBaseline, width, ink, countFont);
      }
    }
    if (roomy && w >= 108 && h >= 80 && !m.expanded) {
      // Give a large district real entrances. These text rows open the named
      // child; the title and the rest of the tile open the whole district.
      let sample = this.cache.samples.get(node);
      if (!sample) {
        sample = node.children
          .slice()
          .sort((a, b) => b.weight - a.weight)
          .slice(0, 3);
        this.cache.samples.set(node, sample);
      }
      const rows = Math.min(sample.length, Math.floor((h - previewTop - 6) / 19));
      for (let i = 0; i < rows; i++) {
        const child = sample[i];
        if (!child) continue;
        const top = y + previewTop + i * 19;
        const cx = left + pad + 4;
        const cw = Math.min(245, w - pad * 2 - 4);
        this.view.ctx.globalAlpha = 0.35;
        this.view.ctx.fillStyle = ink;
        this.view.ctx.fillRect(left + pad, top, cw, 0.65);
        this.view.ctx.globalAlpha = 1;
        let text = child.name + (child.index === null ? "/" : "");
        if (
          this.measure(text, "10px Menlo,Consolas,monospace") > cw - 4 &&
          text.startsWith("test_")
        )
          text = `…${text.slice(5)}`;
        this.label(text, cx, top + 14, cw - 4, ink, "10px Menlo,Consolas,monospace");
        const cell = {
          node: child,
          x: (left + pad - this.view.x) / this.view.scale,
          y: (top - this.view.y) / this.view.scale,
          w: cw / this.view.scale,
          h: 19 / this.view.scale,
          depth: m.cell.depth + 1,
          parent: m.cell,
          header: 0,
        };
        const entrance = {
          cell,
          x: left + pad,
          y: top,
          w: cw,
          h: 19,
          expanded: false,
          step: m.step,
          fill: m.fill,
          evidence: m.evidence,
        };
        this.entrances.push(entrance);
      }
    }
    if (major && h > 240)
      this.label(
        "Explore folder →",
        x,
        y + h - 55,
        w - 2 * pad,
        ink,
        "600 11px Menlo,Consolas,monospace",
      );
    if (node.index !== null && node.index === this.view.selected) {
      ctx.lineWidth = 2;
      ctx.strokeStyle = dark ? "#f8d598" : "#a94d02";
      ctx.strokeRect(m.x + 1, m.y + 1, Math.max(0, m.w - 3), Math.max(0, m.h - 3));
    }
  }
  measure(text: string, font: string) {
    const key = font + text;
    let width = this.cache.widths.get(key);
    if (width === undefined) {
      this.view.ctx.font = font;
      width = this.view.ctx.measureText(text).width;
      this.cache.widths.set(key, width);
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
      this.view.filePrefix.length > 0 &&
      (columns <= this.view.filePrefix.length + 3 || title.length > rows * columns);
    let rest = Array.from(shorten ? `…${title.slice(this.view.filePrefix.length)}` : title);
    this.view.ctx.font = font;
    this.view.ctx.fillStyle = ink;
    for (let row = 0; row < rows && rest.length; row++) {
      let end = Math.min(rest.length, columns);
      const last = row === rows - 1 && rest.length > columns;
      if (last) end--;
      else if (rest.length > columns) {
        const boundary = rest.slice(0, columns).findLastIndex((ch) => /[._-]/u.test(ch)) + 1;
        if (boundary >= columns / 2) end = boundary;
      }
      this.label(
        rest.slice(0, end).join("") + (last ? "…" : ""),
        x,
        y + row * 14,
        width,
        ink,
        font,
      );
      rest = rest.slice(end);
    }
  }
  label(text: string, x: number, y: number, width: number, color: string, font: string) {
    if (y < 0 || y > this.view.h + 15 || x + width < 0 || x > this.view.w || width < 12) return;
    const measured = this.measure(text, font);
    let label = text;
    if (measured > width) {
      const chars = Math.floor((width - 9) / Math.max(5, measured / text.length));
      if (chars < 5) return;
      label = `${text.slice(0, chars)}…`;
    }
    this.view.ctx.font = font;
    this.view.ctx.fillStyle = color;
    this.view.ctx.fillText(label, x, y, width);
  }
}
