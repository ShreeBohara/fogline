import type { MapLabels, Mark } from "./labels";
import type { Node } from "./layout";

type Endpoint = { id: number; path: string; noArea: string };
export type Connection = { from: Endpoint; to: Endpoint };
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
function findEndpoint(endpoint: Endpoint, byFile: Map<number, Mark>, marks: Mark[]) {
  if (endpoint.noArea) return;
  const exact = byFile.get(endpoint.id);
  if (exact) return exact;
  const inside = (n: Node) =>
    n.index === endpoint.id || (n.index === null && endpoint.path.startsWith(`${n.path}/`));
  return marks.findLast(
    (m) =>
      !m.expanded &&
      m.cell.node.index === null &&
      (m.cell.node.range ? m.cell.node.children.some(inside) : inside(m.cell.node)),
  );
}
export function drawConnection(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  labels: MapLabels,
  link: Connection,
  marks: Mark[],
  byFile: Map<number, Mark>,
  w: number,
  h: number,
  dark: boolean,
) {
  const from = findEndpoint(link.from, byFile, marks),
    to = findEndpoint(link.to, byFile, marks);
  const point = (m: Mark, fraction: number) => {
    const left = Math.max(0, m.x),
      right = Math.min(w, m.x + m.w);
    const top = Math.max(0, m.y),
      bottom = Math.min(h, m.y + m.h);
    return { x: left + (right - left) * fraction, y: (top + bottom) / 2 };
  };
  const source = from ? point(from, from === to ? 0.25 : 0.5) : null;
  const destination = to ? point(to, from === to ? 0.75 : 0.5) : null;
  // A separate strip holds endpoints that have no visible territory. Place
  // it on the side opposite the visible endpoint so its label stays clear.
  const stripHeight = Math.min(28, h / 4);
  const dock = (top: boolean) => ({ x: w / 2, y: top ? stripHeight : h - stripHeight });
  const a = source ?? dock(!destination || destination.y >= h / 2);
  const b = destination ?? dock(!!source && source.y >= h / 2);
  let strips: { top: number; bottom: number } | null = null;
  const descriptions: string[] = [];
  const ink = dark ? "#ffda90" : "#773e09";
  const halo = dark ? "#382819" : "#fff4d4";
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const [p, endpoint, mark] of [
    [a, link.from, from],
    [b, link.to, to],
  ] as const) {
    if (mark) continue;
    const top = p.y <= h / 2;
    strips ??= { top: 0, bottom: 0 };
    strips[top ? "top" : "bottom"] = stripHeight;
    descriptions.push(`${endpoint.path}: ${endpoint.noArea || "outside the current view"}.`);
    const y = top ? 0 : h - stripHeight;
    ctx.fillStyle = dark ? "#272a24" : "#faf6e9";
    ctx.fillRect(0, y, w, stripHeight);
    ctx.beginPath();
    ctx.moveTo(0, p.y);
    ctx.lineTo(w, p.y);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1;
    ctx.stroke();
    const filename = endpoint.path.split("/").at(-1) ?? endpoint.path;
    const label = `${endpoint.noArea ? "No area" : "Outside view"} · ${filename}`;
    labels.label(
      label,
      10,
      y + stripHeight / 2 + 4,
      w - 20,
      ink,
      "600 11px Menlo,Consolas,monospace",
    );
  }
  const description = descriptions.join(" ") || null;
  if (description !== canvas.ariaDescription) canvas.ariaDescription = description;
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
    const labelWidth = Math.min(w - 8, 220, labels.measure(label, font) + 12);
    const x = clamp(p.x - labelWidth / 2, 4, w - labelWidth - 4),
      labelHeight = 22;
    // Put endpoint labels outside the arc so the arrowhead stays readable
    // even when two small, adjacent territories share a border.
    const above = p === a ? a.y <= b.y : b.y < a.y;
    let y = clamp(above ? p.y - labelHeight - 10 : p.y + 10, 3, h - labelHeight - 3);
    if (
      first &&
      x < first.x + first.w + 2 &&
      x + labelWidth > first.x - 2 &&
      y < first.y + first.h + 2 &&
      y + labelHeight > first.y - 2
    )
      y = clamp(
        first.y > labelHeight + 4 ? first.y - labelHeight - 4 : first.y + first.h + 4,
        3,
        h - labelHeight - 3,
      );
    ctx.fillStyle = halo;
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(x + 0.5, y + 0.5, labelWidth - 1, labelHeight - 1, 4);
    ctx.fill();
    ctx.stroke();
    labels.label(label, x + 6, y + 15, labelWidth - 12, ink, font);
    first = { x, y, w: labelWidth, h: labelHeight };
  }
  ctx.restore();
  return strips;
}
