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
  /** How many pixels its field can lose before it is too small for a name. */
  spare: number;
  folder: boolean;
  /** Where its middle is on the land. A group of islands has none: its line depends on the window. */
  land?: [x: number, y: number];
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
  /**
   * The key of the wish it came from. Its own key also says its text and which of its places it has:
   * when one of them changes, the old name fades out and a new one fades in.
   */
  wish: string;
  /** Which of its places it has. 0 is the first one. */
  place: number;
  /** For how many seconds it has been on the map. */
  age: number;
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
  /** Whether the map moves. Then only the file right under the pointer gets a name, not those near it. */
  moving: boolean;
}

/** With less descent than this (Lens.t) the page shows its title and its legend. */
export const FROM_ABOVE = 0.12;
const NEARLY_HOME = 0.3;

/** All names that could be shown from here, before anybody asks whether there is room. */
export function wishes(
  { groups, folders, fields }: Scenery,
  stage: Stage,
  lens: Lens,
  toScreen: ToScreen,
  pointer: Pointer,
  measure: Measure,
  isShown: (key: string) => boolean = () => false,
): Wish[] {
  const list: Wish[] = [];
  const { w: W, h: H } = stage;
  const high = lens.t < 0.16;
  // A name that is on the map already may stay in a little less space than it needs to appear.
  // Without that it would come and go while the space is just about enough.
  const LESS = 0.88;
  const least = (key: string, pixels: number) => pixels * (isShown(key) ? LESS : 1);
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
      ...{ room: right - left - 50, spare: right - left - 90, span: right - left, folder: true },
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
    const key = `d${f.parcel.path}`;
    const [wide, tall] = island ? [56, 22] : [96, 52];
    if (w < least(key, wide) || h < least(key, tall) || far(x, y, w, h)) return;
    // A folder that fills the window is named by the path at the top.
    if (Math.max(w / W, h / H) > 1) return;
    const large = Math.sqrt(w * h);
    const [small, big] = island ? [14.5, 44] : [14, 27];
    let size = clamp(large * (island ? 0.088 : 0.06), small, big);
    const fontAt = (px: number) =>
      `${island ? "450" : px < 20 ? "italic 460" : "italic 400"} ${Math.round(px * 2) / 2}px ${SERIF}`;
    // A long name on a small island gets smaller letters.
    const over = measure(fontAt(size), f.parcel.name) / (w * 0.96);
    if (over > 1) size = Math.max(12.5, size / over);
    list.push({
      key,
      text: f.parcel.name,
      land: [f.x + f.w / 2, f.y + f.h / 2],
      ...{ x, y, size, font: fontAt(size), room: w * 1.02, folder: true },
      spare: Math.min(w - LESS * wide, h - LESS * tall),
      weight: large * (island ? 3 : 1.3),
      // An island gives way to the name of its neighbour, instead of losing its own.
      ...(island && (high || isShown(key)) && { others: [-0.25 * h, 0.25 * h] }),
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
    const key = `f${f.parcel.path}`;
    const under = Math.abs(x - pointer.x) < w / 2 && Math.abs(y - pointer.y) < h / 2;
    const atPointer = isShown(key) ? near > 0 : near >= 0.5 && (under || !pointer.moving);
    if (!atPointer && (high || w < least(key, 84) || h < least(key, 34))) continue;
    const size = clamp(Math.sqrt(w * h) * 0.06, 12, 17);
    list.push({
      key,
      text: f.parcel.name,
      land: [f.x + f.w / 2, f.y + f.h / 2],
      ...{ x, y, size, font: `500 ${Math.round(size * 2) / 2}px ${SANS}`, folder: false },
      room: atPointer ? 400 : w * 0.96,
      spare: atPointer ? 400 : Math.min(w - LESS * 84, h - LESS * 34),
      apart: [w * 1.2, h * 1.2],
      weight: Math.sqrt(w * h) * 0.8 + near * 60,
    });
  }
  // Shortly before the view from above, small names go and the title of the page comes back. A name
  // that appears on the way through would have to leave at once.
  const nearlyHome = pointer.moving && lens.t < NEARLY_HOME && lens.t >= FROM_ABOVE;
  return nearlyHome ? list.filter(({ key }) => isShown(key)) : list;
}

export const touches = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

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

/** Finds what people see as one letter. An emoji or an accent may be several characters to a computer. */
const segmenter = new Intl.Segmenter();

/**
 * Cuts the end off a name until it fits, and puts "…" there. It ends with a whole word if that
 * costs at most a third of the letters: "method-call…" instead of "method-call-ow…". More would leave
 * several files with the same name.
 */
export function shorten(text: string, fits: (text: string) => boolean): string | null {
  if (fits(text)) return text;
  const letters = Array.from(segmenter.segment(text), ({ segment }) => segment);
  const first = (count: number) => `${letters.slice(0, count).join("")}…`;
  let end = letters.length - 1;
  while (end >= FEWEST && !fits(first(end))) end--;
  if (end < FEWEST) return null;
  for (let word = end; word >= Math.max(FEWEST, (end * 2) / 3); word--)
    if (/[a-z0-9]/i.test(letters[word - 1] ?? "") && /^[^a-z0-9]/i.test(letters[word] ?? ""))
      return first(word);
  return first(end);
}

/**
 * A name on the map only makes way for one that is this many times as heavy. A folder weighs 1.6
 * times as much as a file of its size, so it doesn't drive the file away.
 */
const CLEARLY = 2;
/** For so many seconds a name that has just appeared makes way for nobody and keeps its text. */
const YOUNG = 0.4;

/** This close to the edge of the window a name on the map doesn't grow: it is about to leave. */
const LEAVING = 80;

/**
 * The text for a wish: all of it, or cut to the room it has. A name on the map keeps its text. If
 * nothing may be cut now, a name that has no room for its text gets none.
 */
function textFor(
  wish: Wish,
  old: Name | undefined,
  measure: Measure,
  [W, H]: [number, number],
  mayCut: boolean,
): string | null {
  // A text that is there may reach a little over its room, or it would change back and forth.
  const fits = (text: string) =>
    measure(wish.font, text) <= wish.room * (text === old?.text ? 1.06 : 1);
  const aside = Math.abs(wish.x - W / 2) + measure(wish.font, wish.text) / 2;
  const leaves = aside > W / 2 - LEAVING || Math.abs(wish.y - H / 2) > H / 2 - LEAVING;
  if (old && (old.age < YOUNG || leaves) && fits(old.text)) return old.text;
  if (fits(wish.text)) return wish.text;
  if (!wish.apart) return null;
  if (old && fits(old.text)) return old.text;
  return mayCut ? shorten(wish.text, fits) : null;
}

/**
 * Lets the names choose their places, each time the largest first: first the whole ones and those
 * that are on the map already (`held`), then new shortened ones. A name that would touch another
 * name, a word of the page (`taken`) or the edge of the window stays away. With `fixed`, a name that
 * is on the map already may only have the place it has. Without `mayCut`, no name is cut anew.
 */
export function choose(
  list: Wish[],
  taken: readonly Box[],
  [W, H]: [number, number],
  measure: Measure,
  held: ReadonlyMap<string, Name> = new Map(),
  { fixed = false, mayCut = true } = {},
): Name[] {
  const boxes = [...taken];
  const chosen: Name[] = [];
  const all = list.flatMap((wish) => {
    const old = held.get(wish.key);
    const text = textFor(wish, old, measure, [W, H], mayCut);
    if (!text) return [];
    const late = !old && text !== wish.text;
    const lead = !old ? 1 : old.age < YOUNG ? 1000 : CLEARLY;
    return [{ wish, old, text, late, weight: wish.weight * lead }];
  });
  all.sort(
    (a, b) =>
      Number(a.late) - Number(b.late) || b.weight - a.weight || (a.wish.key < b.wish.key ? -1 : 1),
  );
  for (const { wish, old, text, late } of all) {
    const w = measure(wish.font, text);
    const [besides, above] = (late && wish.apart) || [0, 0];
    let places = [0, ...(wish.others ?? [])].map((aside, place) => ({ aside, place }));
    // The place it has comes first.
    if (old && fixed) places = places.filter(({ place }) => place === old.place);
    else if (old)
      places.sort((a, b) => Number(b.place === old.place) - Number(a.place === old.place));
    for (const { aside, place } of places) {
      const key = `${wish.key} ${place} ${text}`;
      const where = { y: wish.y + aside, aside, place, wish: wish.key, age: old?.age ?? 0 };
      const name: Name = { ...wish, ...where, key, text, w };
      const box = boxOf(name, old ? 6 : 12);
      const [left, top, right, bottom] = box;
      if (left < 4 || top < 4 || right > W - 4 || bottom > H - 4) continue;
      const around: Box = [left - besides, top - above, right + besides, bottom + above];
      if (boxes.some((other) => touches(around, other))) continue;
      boxes.push(box);
      chosen.push(name);
      break;
    }
  }
  return chosen;
}
