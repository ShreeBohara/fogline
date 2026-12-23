import { clamp, type Lens, type Stage, smooth } from "./camera";
import type { Field, Placed } from "./layout";

export const SERIF = '"Newsreader Variable", "Iowan Old Style", Palatino, Georgia, serif';
export const SANS = '"Inter Variable", system-ui, "Segoe UI", sans-serif';

/** A name that would like to be on the map. x and y are its middle. */
export interface Wish {
  key: string;
  text: string;
  x: number;
  y: number;
  font: string;
  size: number;
  /** The larger the weight, the earlier it chooses its place. */
  weight: number;
  /** How wide it may be. */
  room: number;
  folder: boolean;
  /** Other places for it, if its first one is taken: how far up or down, in pixels. */
  others?: number[];
  /** For a group of islands: how long the line is that spans them, in pixels. */
  span?: number;
}
export interface Name extends Wish {
  w: number;
}
export type Box = [left: number, top: number, right: number, bottom: number];

/** How wide a text is in a font, in pixels. */
export type Measure = (font: string, text: string) => number;
type ToScreen = (x: number, y: number) => [number, number, number];

export interface Scenery {
  groups: readonly Placed[];
  folders: readonly Placed[];
  fields: readonly Field[];
}
export interface Lamp {
  x: number;
  y: number;
  on: number;
}

/** All names that could be shown from here, before anybody asks whether there is room. */
export function wishes(
  { groups, folders, fields }: Scenery,
  stage: Stage,
  lens: Lens,
  toScreen: ToScreen,
  lamp: Lamp,
  measure: Measure,
): Wish[] {
  const list: Wish[] = [];
  const { w: W, h: H } = stage;
  const high = lens.t < 0.16;
  const far = (x: number, y: number, w: number, h: number) =>
    x < -w || x > W + w || y < -h || y > H + h;

  // The name of a group of islands sits on a thin line along the upper coast of all of them. In
  // the middle it would look like the name of one more island.
  const groupWish = (g: Placed) => {
    const [ax, ay] = toScreen(g.x, g.y);
    const [bx, by] = toScreen(g.x + g.w, g.y);
    const [left, right] = [Math.max(ax, 14), Math.min(bx, W - 14)];
    const size = W < 600 ? 14 : 18;
    if (right - left < 90) return;
    list.push({
      key: `g${g.parcel.path}`,
      text: g.parcel.name,
      ...{ x: (left + right) / 2, y: (ay + by) / 2 - size * 0.55, size },
      font: `450 ${size}px ${SERIF}`,
      ...{ room: right - left - 50, span: right - left, folder: true },
      // First come, first served: the islands have other places to go to.
      weight: 1e6,
    });
  };
  const folderWish = (f: Placed) => {
    const island = f.depth === 0;
    if (high && f.depth > 1) return;
    const [x, y, k] = toScreen(f.x + f.w / 2, f.y + f.h / 2);
    const w = f.w * lens.scale * k;
    const h = f.h * lens.scale * k;
    if (w < (island ? 56 : 96) || h < (island ? 22 : 52) || far(x, y, w, h)) return;
    // A folder that fills the window is named by the path at the top.
    if (Math.max(w / W, h / H) > 1) return;
    const large = Math.sqrt(w * h);
    const [least, most] = island ? [14.5, 44] : [14, 27];
    let size = clamp(large * (island ? 0.088 : 0.06), least, most);
    const fontAt = (px: number) =>
      `${island ? "450" : px < 20 ? "italic 460" : "italic 400"} ${Math.round(px * 2) / 2}px ${SERIF}`;
    // A long name on a small island gets smaller letters.
    const over = measure(fontAt(size), f.parcel.name) / (w * 0.96);
    if (over > 1) size = Math.max(12.5, size / over);
    list.push({
      key: `d${f.parcel.path}`,
      text: f.parcel.name,
      ...{ x, y, size, font: fontAt(size), room: w * 1.02, folder: true },
      weight: large * (island ? 3 : 1.3),
      // An island gives way to the name of its neighbour, instead of losing its own.
      ...(island && high && { others: [-0.25 * h, 0.25 * h] }),
    });
  };
  for (const g of groups) groupWish(g);
  for (const f of folders) folderWish(f);
  // A file that lies in the water by itself is an island too.
  if (high) for (const f of fields) if (f.depth === 0) folderWish(f);

  for (const f of fields) {
    const flatWidth = f.w * lens.scale;
    const flatHeight = f.h * lens.scale;
    if (flatWidth < 34 || flatHeight < 16) continue;
    const [x, y, k] = toScreen(f.x + f.w / 2, f.y + f.h / 2);
    const w = flatWidth * k;
    const h = flatHeight * k;
    if (far(x, y, w, h) || Math.max(w / W, h / H) > 0.74) continue;
    // From high up only the lamp reads the names of files.
    const near = lamp.on * (1 - smooth(70, 150, Math.hypot(x - lamp.x, y - lamp.y)));
    if (near < 0.5 && (high || w < 84 || h < 34)) continue;
    const size = clamp(Math.sqrt(w * h) * 0.06, 12, 17);
    list.push({
      key: `f${f.parcel.path}`,
      text: f.parcel.name,
      ...{ x, y, size, font: `500 ${Math.round(size * 2) / 2}px ${SANS}`, folder: false },
      room: near >= 0.5 ? 400 : w * 0.96,
      weight: Math.sqrt(w * h) * 0.8 + near * 60,
    });
  }
  return list;
}

const touches = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

export function boxOf(name: Name, gap = 0): Box {
  // Letters reach a little further than their size says: accents above, tails below.
  const h = name.size * 1.24;
  const w = name.span ?? name.w;
  return [
    name.x - w / 2 - gap,
    name.y - h / 2 - gap / 2,
    name.x + w / 2 + gap,
    name.y + h / 2 + gap / 2,
  ];
}

/**
 * Lets the names choose their places, largest first. A name is there or it isn't: one that would
 * touch another name, a word of the page (`taken`) or the edge of the window stays away.
 */
export function choose(
  list: Wish[],
  taken: readonly Box[],
  [W, H]: [number, number],
  measure: Measure,
): Name[] {
  const boxes = [...taken];
  const chosen: Name[] = [];
  for (const wish of list.sort((a, b) => b.weight - a.weight || (a.key < b.key ? -1 : 1))) {
    const width = measure(wish.font, wish.text);
    if (width > wish.room) continue;
    for (const [i, aside] of [0, ...(wish.others ?? [])].entries()) {
      // In another place it is another name, so it fades over instead of jumping.
      const key = i ? `${wish.key} ${i}` : wish.key;
      const name: Name = { ...wish, key, y: wish.y + aside, w: width };
      const box = boxOf(name, 12);
      if (box[0] < 4 || box[1] < 4 || box[2] > W - 4 || box[3] > H - 4) continue;
      if (boxes.some((other) => touches(box, other))) continue;
      boxes.push(box);
      chosen.push(name);
      break;
    }
  }
  return chosen;
}
