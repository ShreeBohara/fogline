import { type Camera, type Lens, type Stage, toScreen } from "./camera";
import type { Tally } from "./ground";
import type { Layout, Placed } from "./layout";
import { random } from "./noise";
import { cropOf } from "./scene";

const CROPS = ["#51713f", "#46714f", "#727d56", "#6a573f"];

/**
 * The same land as a plain drawing that doesn't move. It stands in where there is no WebGL2, and
 * while a lost graphics card is on its way back.
 */
export function drawStill(
  c: CanvasRenderingContext2D,
  layout: Layout,
  tallies: readonly Tally[] | null,
  view: { camera: Camera; lens: Lens; stage: Stage; dpr: number },
) {
  const { camera, lens, stage, dpr } = view;
  const { w: W, h: H } = stage;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  const water = c.createLinearGradient(0, H, 0, 0);
  water.addColorStop(0, "#081c20");
  water.addColorStop(1, "#1f3f48");
  c.fillStyle = water;
  c.fillRect(0, 0, W, H);
  const sun = c.createRadialGradient(W, -0.08 * H, 0, W, -0.08 * H, 0.75 * Math.max(W, H));
  sun.addColorStop(0, "rgba(255,205,150,.95)");
  sun.addColorStop(0.35, "rgba(170,135,122,.6)");
  sun.addColorStop(1, "rgba(120,110,110,0)");
  c.fillStyle = sun;
  c.fillRect(0, 0, W, H);

  const outline = ({ x, y, w, h }: Placed) => {
    c.beginPath();
    // A few points on every side, so that they bend like in the moving picture.
    const n = Math.max(w, h) > 0.03 ? 6 : 1;
    for (const [ax, ay, bx, by] of [
      [x, y, x + w, y],
      [x + w, y, x + w, y + h],
      [x + w, y + h, x, y + h],
      [x, y + h, x, y],
    ] as const)
      for (let i = 0; i < n; i++) {
        const t = i / n;
        const [px, py] = toScreen(ax + (bx - ax) * t, ay + (by - ay) * t, camera, lens, stage);
        c.lineTo(px, py);
      }
    c.closePath();
  };
  for (const folder of layout.folders) {
    outline(folder);
    c.fillStyle = "#16281f";
    c.fill();
    if (folder.depth > 0) continue;
    c.strokeStyle = "rgba(170,176,140,.75)";
    c.lineWidth = 1.5;
    c.stroke();
  }
  const next = random(9);
  for (const field of layout.fields) {
    const [, haze, fog] = tallies?.[field.file] ?? [0, 0, 0];
    const lines = Math.max(1, field.parcel.lines);
    outline(field);
    c.fillStyle = CROPS[cropOf(field.parcel.path)] ?? "#51713f";
    c.fill();
    if (haze > 0) {
      c.fillStyle = `rgba(118,136,148,${(0.72 * haze) / lines})`;
      c.fill();
    }
    if (fog > 0) {
      // Every field gets its own share of white. A little unevenness makes it look like fog.
      const light = Math.round(214 + 26 * next());
      c.fillStyle = `rgba(${light},${light + 4},${light + 3},${(0.88 * fog) / lines})`;
      c.fill();
    }
  }
}
