import { type Layout, LEADING } from "./layout";

/**
 * The camera hangs above the land and looks down at it. From high up it is tilted and the land is
 * gently bent, so that it looks like a place. On the way down both fade, and from FLAT_LINE on
 * the view is a plain flat page.
 *
 * The same arithmetic is written a second time in shaders/common.ts, because the graphics card
 * needs it too. `camera.test.ts` checks this side; the browser test checks that names lie on
 * their fields, which fails if the two ever differ.
 */
export interface Camera {
  /** The place on the land in the middle of the screen. */
  x: number;
  y: number;
  /** Zoom as a power of two: the land is 2^z pixels wide. */
  z: number;
}
export interface Stage {
  /** Size of the window in CSS pixels. */
  w: number;
  h: number;
  /** The view with everything in it. */
  home: Camera;
  /** The zoom from which on the view is flat. */
  flat: number;
  /** The tilt at home, in radians. */
  tilt: number;
}
/** What the camera's height does to the picture. */
export interface Lens {
  /** Way down: 0 at home, 1 where the view is flat, more below that. */
  t: number;
  tilt: number;
  bend: number;
  /** Pixels per unit of land. */
  scale: number;
  /** Distance from the eye to the land, in pixels. A larger number means weaker perspective. */
  focal: number;
}

/** In this step the way down ends when a line is this high, in pixels. */
export const DEEPEST_LINE = 8.5;
/** From this line height on the view is flat, for every file. */
export const FLAT_LINE = 6.5;
const BEND = 0.0058;

export const clamp = (x: number, low: number, high: number) => Math.min(Math.max(x, low), high);
export const smooth = (from: number, to: number, x: number) => {
  const t = clamp((x - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
};
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;

const focalOf = (w: number, h: number) => 1.42 * Math.max(h, w * 0.62);

export function lensAt(z: number, stage: Stage): Lens {
  const t = clamp((z - stage.home.z) / Math.max(stage.flat - stage.home.z, 0.1), 0, 2);
  return {
    t,
    tilt: stage.tilt * (1 - smooth(0.03, 0.86, t)),
    bend: BEND * (1 - smooth(0.3, 1, t)),
    scale: 2 ** z,
    focal: focalOf(stage.w, stage.h),
  };
}

/** The gentle bend that turns straight borders into natural ones. */
export function bendBy(x: number, y: number, bend: number): [number, number] {
  return [
    bend *
      (Math.sin(y * 5.3 + 1.1) +
        0.5 * Math.sin(y * 11.7 + x * 4.1 + 0.4) +
        0.22 * Math.sin(x * 19 - y * 13)),
    bend *
      (Math.sin(x * 4.7 + 2.6) +
        0.5 * Math.sin(x * 10.3 - y * 5.2 + 1.9) +
        0.22 * Math.sin(y * 21 + x * 9)),
  ];
}

/** Where a point of the window meets the ground, in pixels from the place the camera looks at. */
function groundUnder(px: number, py: number, lens: Lens, stage: Pick<Stage, "w" | "h">) {
  const sx = px - stage.w / 2;
  const sy = py - stage.h / 2;
  const cos = Math.cos(lens.tilt);
  const sin = Math.sin(lens.tilt);
  const y = (sy * lens.focal) / Math.max(lens.focal * cos + sy * sin, lens.focal * 0.04);
  return [(sx * (lens.focal - y * sin)) / lens.focal, y] as const;
}

export function toLand(
  px: number,
  py: number,
  camera: Camera,
  lens: Lens,
  stage: Stage,
): [number, number] {
  const [gx, gy] = groundUnder(px, py, lens, stage);
  const bentX = camera.x + gx / lens.scale;
  const bentY = camera.y + gy / lens.scale;
  // Undo the bend. It is so gentle that a few rounds of guessing settle.
  let [x, y] = [bentX, bentY];
  for (let i = 0; i < 6; i++) {
    const [bx, by] = bendBy(x, y, lens.bend);
    x = bentX - bx;
    y = bentY - by;
  }
  return [x, y];
}

/** A place on the land as a point of the window, and how large things look there (1 in the middle). */
export function toScreen(
  x: number,
  y: number,
  camera: Camera,
  lens: Lens,
  stage: Stage,
): [number, number, number] {
  const [bx, by] = bendBy(x, y, lens.bend);
  const gx = (x + bx - camera.x) * lens.scale;
  const gy = (y + by - camera.y) * lens.scale;
  const k = lens.focal / Math.max(lens.focal - gy * Math.sin(lens.tilt), 1);
  return [stage.w / 2 + gx * k, stage.h / 2 + gy * Math.cos(lens.tilt) * k, k];
}

/** The camera that has the place (x, y) under the point (px, py) of the window. */
export function holding(
  x: number,
  y: number,
  px: number,
  py: number,
  z: number,
  stage: Stage,
): Camera {
  const lens = lensAt(z, stage);
  const [bx, by] = bendBy(x, y, lens.bend);
  const [gx, gy] = groundUnder(px, py, lens, stage);
  return { x: x + bx - gx / lens.scale, y: y + by - gy / lens.scale, z };
}

export const isPhone = (w: number) => w < 720;

/** The part of the window the land may use, between the sentence and the legend. */
export function frame(w: number, h: number) {
  const phone = isPhone(w);
  const tilt = phone ? 0.5 : 0.68;
  const lens: Lens = { t: 0, tilt, bend: 0, scale: 1, focal: focalOf(w, h) };
  const [, far] = groundUnder(w / 2, h * (phone ? 0.205 : 0.178), lens, { w, h });
  const [, near] = groundUnder(w / 2, h * (phone ? 0.875 : 0.872), lens, { w, h });
  // The near edge is the widest on the screen, so it decides.
  const pixels = (w * (phone ? 0.955 : 0.95) * (lens.focal - near * Math.sin(tilt))) / lens.focal;
  return { tilt, pixels, aspect: (near - far) / pixels, far, near };
}

/** The stage for a land that is laid out `pixels` wide at home. */
export function stageFor(w: number, h: number, pixels: number, layout: Layout): Stage {
  const { tilt, far, near } = frame(w, h);
  // A small island lies in the middle of the space there is.
  const middle = (far + near) / 2;
  const home = {
    x: 0.5,
    y: layout.aspect / 2 - middle / pixels,
    z: Math.log2(pixels),
  };
  const zoomFor = (line: number) => Math.log2(line / (LEADING * Math.max(layout.largest, 1e-9)));
  return { w, h, home, tilt, flat: Math.max(zoomFor(FLAT_LINE), home.z + 0.3) };
}

/** The zoom at which the lines of a file are as high as this step goes. */
export function deepest(cw: number, stage: Stage): number {
  return Math.max(Math.log2(DEEPEST_LINE / (LEADING * cw)), stage.home.z);
}

export type Path = { length: number; at: (t: number) => Camera };

/**
 * The smooth way between two views by van Wijk and Nuij (2003): out, across and in, at one
 * perceived speed. `w` is the width of the window in pixels.
 */
export function route(from: Camera, to: Camera, w: number): Path {
  const rho = 1.25;
  const w0 = w / 2 ** from.z;
  const w1 = w / 2 ** to.z;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const d = Math.hypot(dx, dy);
  if (d < 1e-7) {
    const s = Math.log(w1 / w0) / rho;
    return { length: Math.abs(s), at: (t) => ({ ...from, z: mix(from.z, to.z, t) }) };
  }
  const b = (width: number, sign: number) =>
    (w1 * w1 - w0 * w0 + sign * rho ** 4 * d * d) / (2 * width * rho * rho * d);
  const r = (x: number) => -Math.asinh(x);
  const r0 = r(b(w0, 1));
  const length = (r(b(w1, -1)) - r0) / rho;
  return {
    length,
    at(t) {
      const s = rho * t * length + r0;
      const across = (w0 / (rho * rho * d)) * (Math.cosh(r0) * Math.tanh(s) - Math.sinh(r0));
      const width = (w0 * Math.cosh(r0)) / Math.cosh(s);
      return { x: from.x + across * dx, y: from.y + across * dy, z: Math.log2(w / width) };
    },
  };
}
