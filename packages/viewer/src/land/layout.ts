import type { Parcel } from "./parcels";

/**
 * Where everything lies. The land is 1 wide and `aspect` high, whatever the size of the window,
 * and all places are in those units until the camera turns them into pixels.
 */
export interface Placed {
  parcel: Parcel;
  x: number;
  y: number;
  w: number;
  h: number;
  /** 0 for an island, 1 for what lies on it, and so on. */
  depth: number;
  /** How far each side may move out on the way down, up to the middle of the gap: left, top, right, bottom. */
  room: [number, number, number, number];
}

/** A file. Its lines run in columns, like in a newspaper. */
export interface Field extends Placed {
  file: number;
  /** Where the text begins, how large it is. */
  tx: number;
  ty: number;
  tw: number;
  th: number;
  /** Width of one character. A line is LEADING times as high. */
  cw: number;
  /** Columns of text, lines per column, and the distance between two columns in characters. */
  cols: number;
  rows: number;
  pitch: number;
}

export interface Layout {
  aspect: number;
  /** Folders with ground of their own, islands first. */
  folders: Placed[];
  /** Folders whose kids are the islands. They only have a name. */
  groups: Placed[];
  fields: Field[];
  /** The character width most of the land is set at. */
  typical: number;
  /** The largest one. */
  largest: number;
}

/** The height of a line, in character widths. */
export const LEADING = 2.25;
/** With the whole land in view no line is higher than this, so a tiny repository is a small island. */
export const HIGHEST_LINE = 5;
/** Pixels of water or hedge between neighbours with the whole land in view, by depth. */
const GAP = [17, 6.4, 2.8, 1.6, 1.3, 1.2];

/**
 * Squarified treemap (Bruls, Huizing and van Wijk, 2000): fills a rectangle row by row and keeps
 * every piece as close to a square as it can. `kids` have to come largest first.
 */
export function squarify<T extends { weight: number }>(
  kids: T[],
  [x, y, w, h]: [number, number, number, number],
  put: (kid: T, x: number, y: number, w: number, h: number) => void,
) {
  const unit = (w * h) / kids.reduce((sum, k) => sum + k.weight, 0);
  let next = 0;
  while (next < kids.length) {
    const side = Math.min(w, h);
    const largest = (kids[next]?.weight ?? 0) * unit;
    // How far the worst piece of a row is from a square, if the row has this area and smallest piece.
    const worst = (sum: number, smallest: number) =>
      Math.max((side * side * largest) / (sum * sum), (sum * sum) / (side * side * smallest));
    let sum = largest;
    let smallest = largest;
    let end = next + 1;
    while (end < kids.length) {
      const area = (kids[end]?.weight ?? 0) * unit;
      if (worst(sum + area, area) > worst(sum, smallest)) break;
      sum += area;
      smallest = area;
      end++;
    }
    const thick = sum / side;
    let along = 0;
    for (const kid of kids.slice(next, end)) {
      const length = (kid.weight * unit) / thick;
      if (w >= h) put(kid, x, y + along, thick, length);
      else put(kid, x + along, y, length, thick);
      along += length;
    }
    if (w >= h) {
      x += thick;
      w -= thick;
    } else {
      y += thick;
      h -= thick;
    }
    next = end;
  }
}

/** How much longer the fields of a folder may get for the sake of a clearing: about a tenth. */
const SLACK = 0.1;

/** One parcel, or several that lie side by side as if they were one. */
interface Bunch {
  weight: number;
  holds: Parcel | Bunch[];
}
const together = (holds: Bunch[]): Bunch => ({
  weight: holds.reduce((sum, b) => sum + b.weight, 0),
  holds: holds.sort((a, b) => b.weight - a.weight),
});

/**
 * Lets the parcels with little or no fog in a folder lie next to each other: none at all, a little,
 * and about half. They become one large clearing with thin clouds around it, instead of many small
 * holes. The outlook is known from the start, so nothing moves when the facts per line arrive.
 */
export function byOutlook(kids: readonly Parcel[], groups = 3): Bunch[] {
  // Up to three groups: no fog at all, little, and more, but less than most of the file.
  const limits =
    groups === 3 ? [1e-9, 0.35, 0.7] : groups === 2 ? [0.35, 0.7] : groups ? [0.7] : [];
  const bunches = (from: number, to: number) =>
    kids
      .filter((k) => k.outlook >= from && k.outlook < to)
      .map((k): Bunch => ({ weight: k.weight, holds: k }));
  const open = limits.map((to, i) => bunches(limits[i - 1] ?? 0, to)).filter((b) => b.length);
  const foggy = bunches(limits.at(-1) ?? 0, Number.POSITIVE_INFINITY);
  return together(open.length ? [...foggy, together(open.map(together))] : foggy).holds as Bunch[];
}

type Area = [x: number, y: number, w: number, h: number];
type Put = (kid: Parcel, ...area: Area) => void;

function spread(bunches: Bunch[], within: Area, put: Put) {
  squarify(bunches, within, ({ holds }, ...at) => {
    if (Array.isArray(holds)) spread(holds, at, put);
    else put(holds, ...at);
  });
}

/**
 * Lays out what a folder holds, with one clearing if that works. A small group next to a large one
 * becomes a thin strip, and so do the fields in it. So the clearing gets fewer groups, or is left
 * out, until the fields are nearly as compact as they would be without it.
 */
function spreadOut(kids: readonly Parcel[], within: Area, put: Put) {
  // How long the fields are on average, as a logarithm: 0 for squares, 0.1 more is a tenth longer.
  const length = (groups: number) => {
    let sum = 0;
    spread(byOutlook(kids, groups), within, (_, _x, _y, w, h) => {
      sum += Math.log(Math.max(w / h, h / w));
    });
    return sum / kids.length;
  };
  const enough = length(0) + SLACK;
  const groups = [3, 2, 1].find((n) => length(n) <= enough) ?? 0;
  spread(byOutlook(kids, groups), within, put);
}

/**
 * Lays the land out. `pixels` is how wide it is on the screen with everything in view: gaps are
 * chosen in pixels. `wide` says how many characters a column of a file needs.
 */
export function layOut(
  root: Parcel,
  aspect: number,
  pixels: number,
  wide: (file: number) => number,
): Layout {
  const out: Layout = { aspect, folders: [], groups: [], fields: [], typical: 0, largest: 0 };

  function place(
    parcel: Parcel,
    [x, y, w, h]: [number, number, number, number],
    depth: number,
    edge: [number, number, number, number],
  ) {
    const gap = Math.min(
      ((GAP[Math.min(depth, GAP.length - 1)] ?? 1) / pixels) * 0.5,
      Math.min(w, h) * 0.07,
    );
    x += gap;
    y += gap;
    w -= 2 * gap;
    h -= 2 * gap;
    const placed: Placed = {
      parcel,
      x,
      y,
      w,
      h,
      depth,
      room: [x - edge[0], y - edge[1], edge[2] - x - w, edge[3] - y - h],
    };
    if (parcel.file !== null) {
      out.fields.push(plough(placed, parcel.file, wide(parcel.file), Number.POSITIVE_INFINITY));
      return;
    }
    const islandsInside = parcel.archipelago;
    (islandsInside ? out.groups : out.folders).push(placed);
    // A shore around an island, a hedge around a folder on it. A group has neither.
    const shore = islandsInside
      ? 0
      : Math.min((depth ? 2.2 : 6) / pixels, Math.min(w, h) * (depth ? 0.04 : 0.09));
    const [left, top, right, bottom] = [x + shore, y + shore, x + w - shore, y + h - shore];
    const near = 1e-9;
    const put = (kid: Parcel, kx: number, ky: number, kw: number, kh: number) =>
      place(kid, [kx, ky, kw, kh], islandsInside ? 0 : depth + 1, [
        kx - left < near ? edge[0] : kx,
        ky - top < near ? edge[1] : ky,
        right - kx - kw < near ? edge[2] : kx + kw,
        bottom - ky - kh < near ? edge[3] : ky + kh,
      ]);
    const inner: [number, number, number, number] = [left, top, right - left, bottom - top];
    if (islandsInside) squarify(parcel.kids, inner, put);
    else spreadOut(parcel.kids, inner, put);
  }
  if (root.weight > 0)
    squarify(root.kids, [0, 0, 1, aspect], (kid, x, y, w, h) =>
      place(kid, [x, y, w, h], 0, [x, y, x + w, y + h]),
    );

  // The size most of the land is set at: half of it is set smaller, half larger.
  const sizes = out.fields
    .map((f) => ({ cw: f.cw, weight: f.parcel.weight }))
    .sort((a, b) => a.cw - b.cw);
  let left = sizes.reduce((sum, s) => sum + s.weight, 0) / 2;
  for (const size of sizes) {
    out.typical = size.cw;
    left -= size.weight;
    if (left <= 0) break;
  }
  // A file of three lines would be set in huge letters. Limit it, so that one camera suits all.
  const limit = Math.min(1.5 * out.typical, HIGHEST_LINE / LEADING / pixels);
  out.fields = out.fields.map((f) => (f.cw > limit ? plough(f, f.file, wide(f.file), limit) : f));
  for (const f of out.fields) out.largest = Math.max(out.largest, f.cw);
  return out;
}

/** Chooses how many columns a file is set in: large letters that fill the field well. */
function plough(at: Placed, file: number, wide: number, limit: number): Field {
  const lines = at.parcel.lines;
  const margin = Math.min(at.w, at.h) * 0.035;
  const w = at.w - 2 * margin;
  const h = at.h - 2 * margin;
  const guess = Math.sqrt((lines * LEADING * w) / (h * wide));
  let best = { score: -1, cw: 0, cols: 1, rows: lines, pitch: wide };
  for (let cols = Math.max(1, Math.floor(guess) - 1); cols <= Math.ceil(guess) + 1; cols++) {
    const rows = Math.ceil(lines / cols);
    const cw = Math.min(w / (cols * wide), h / (rows * LEADING), limit);
    const pitch = Math.min(w / (cols * cw), wide * 1.9);
    const filled = (cols * pitch * cw * rows * LEADING * cw) / (w * h);
    const score = cw * (0.3 + 0.7 * filled);
    if (score > best.score) best = { score, cw, cols, rows, pitch };
  }
  const { cw, cols, rows, pitch } = best;
  const tw = cw * cols * pitch;
  const th = cw * LEADING * rows;
  return {
    ...at,
    file,
    cw,
    cols,
    rows,
    pitch,
    tw,
    th,
    tx: at.x + (at.w - tw) / 2,
    ty: at.y + (at.h - th) / 2,
  };
}

/**
 * How many characters wide a column of this file is. Taken from its average line, because that is
 * known at once: the real line lengths arrive later, and by then nothing may move any more.
 */
export function columnWidth(bytes: number, lines: number): number {
  return Math.round(Math.min(110, Math.max(44, (1.7 * bytes) / Math.max(1, lines) + 18)));
}

/**
 * The part of the available width a repository gets. Below about 600 lines the lines would grow
 * higher than HIGHEST_LINE, so the land becomes a small island in a wide sea instead.
 */
export function landWidth(root: Parcel, pixelsWide: number, aspect: number): number {
  const perLine = HIGHEST_LINE * 80 * (HIGHEST_LINE / LEADING) * 1.5;
  const needed = Math.sqrt((root.weight * perLine) / aspect);
  return Math.min(pixelsWide, Math.max(needed, Math.min(300, pixelsWide)));
}
