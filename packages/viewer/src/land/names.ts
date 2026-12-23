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
  /**
   * If given, the name may be shortened to fit. Then it keeps this distance to other names, to the
   * side and up or down, so that only some of the fields carry a shortened name.
   */
  apart?: [x: number, y: number];
}
export interface Name extends Wish {
  w: number;
  /** The key of the wish it came from. Its own key differs if it had to move aside. */
  wish: string;
  /** How far up or down it moved to make room for another name, in pixels. */
  aside: number;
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
/** The mouse or a finger. */
export interface Pointer {
  x: number;
  y: number;
  /** Whether it is on the map at all. */
  here: boolean;
}

/** All names that could be shown from here, before anybody asks whether there is room. */
export function wishes(
  { groups, folders, fields }: Scenery,
  stage: Stage,
  lens: Lens,
  toScreen: ToScreen,
  pointer: Pointer,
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
    if (far(x, y, w, h)) continue;
    // The path at the top names a field that fills the window, if the middle of the window is in it.
    const inTheMiddle = Math.abs(x - W / 2) < w / 2 && Math.abs(y - H / 2) < h / 2;
    if (inTheMiddle && Math.max(w / W, h / H) > 0.74) continue;
    // From high up only the files around the pointer have names. This asks where the pointer is, not
    // how bright its lamp still is: the lamp goes out by itself, and names must not change by themselves.
    const away = Math.hypot(x - pointer.x, y - pointer.y);
    const near = pointer.here ? 1 - smooth(70, 150, away) : 0;
    if (near < 0.5 && (high || w < 84 || h < 34)) continue;
    const size = clamp(Math.sqrt(w * h) * 0.06, 12, 17);
    list.push({
      key: `f${f.parcel.path}`,
      text: f.parcel.name,
      ...{ x, y, size, font: `500 ${Math.round(size * 2) / 2}px ${SANS}`, folder: false },
      room: near >= 0.5 ? 400 : w * 0.96,
      apart: [w * 1.2, h * 1.2],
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

/** Fewer letters than this say too little about a file. */
const FEWEST = 6;

/**
 * Cuts the end off a name until it fits, and puts "…" there. It ends with a whole word if that
 * costs at most a third of the letters: "method-call…" instead of "method-call-ow…". More would leave
 * several files with the same name.
 */
export function shorten(text: string, fits: (text: string) => boolean): string | null {
  if (fits(text)) return text;
  let end = text.length - 1;
  while (end >= FEWEST && !fits(`${text.slice(0, end)}…`)) end--;
  if (end < FEWEST) return null;
  for (let word = end; word >= Math.max(FEWEST, (end * 2) / 3); word--)
    if (/[a-z0-9][^a-z0-9]/i.test(text.slice(word - 1, word + 1))) return `${text.slice(0, word)}…`;
  return `${text.slice(0, end)}…`;
}

/**
 * Lets the names choose their places: first the whole ones, then the shortened ones, each time the
 * largest first. A name that would touch another name, a word of the page (`taken`) or the edge of
 * the window stays away.
 */
export function choose(
  list: Wish[],
  taken: readonly Box[],
  [W, H]: [number, number],
  measure: Measure,
): Name[] {
  const boxes = [...taken];
  const chosen: Name[] = [];
  const sorted = list.sort((a, b) => b.weight - a.weight || (a.key < b.key ? -1 : 1));
  const fits = (wish: Wish) => measure(wish.font, wish.text) <= wish.room;
  const whole = sorted.filter(fits);
  const tooLong = sorted.filter((wish) => wish.apart && !fits(wish));
  for (const wish of [...whole, ...tooLong]) {
    const text = shorten(wish.text, (part) => measure(wish.font, part) <= wish.room);
    if (!text) continue;
    const width = measure(wish.font, text);
    const [besides, above] = (text !== wish.text && wish.apart) || [0, 0];
    for (const [i, aside] of [0, ...(wish.others ?? [])].entries()) {
      // In another place it is another name, so it fades over instead of jumping.
      const key = i ? `${wish.key} ${i}` : wish.key;
      const place = { y: wish.y + aside, aside, wish: wish.key };
      const name: Name = { ...wish, ...place, key, text, w: width };
      const box = boxOf(name, 12);
      if (box[0] < 4 || box[1] < 4 || box[2] > W - 4 || box[3] > H - 4) continue;
      const [left, top, right, bottom] = box;
      const around: Box = [left - besides, top - above, right + besides, bottom + above];
      if (boxes.some((other) => touches(around, other))) continue;
      boxes.push(box);
      chosen.push(name);
      break;
    }
  }
  return chosen;
}
