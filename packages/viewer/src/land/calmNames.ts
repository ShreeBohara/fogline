import { type Box, boxOf, choose, type Measure, type Name, touches, type Wish } from "./names";

/** So many seconds the place of a new name has to be free before the name appears. */
const WAIT = 0.2;
/** And if everything goes on as it did, it has to be in the window and fit for so many seconds more. */
const AHEAD = 0.8;

/**
 * Remembers which names are on the map, so that they stay calm while it moves. choose() alone would
 * begin with an empty map in every frame, and names would flash up wherever there is room for a
 * moment.
 */
export class CalmNames {
  /** The names on the map now, by the key of their wish. */
  private held = new Map<string, Name>();
  /** New names whose place is free: for how many seconds, and how things were at first. */
  private waiting = new Map<string, { seconds: number; x: number; y: number; spare: number }>();

  has = (wish: string) => this.held.has(wish);
  names = () => [...this.held.values()];
  /** The map must not come to rest while a name is still waiting. */
  isWaiting = () => this.waiting.size > 0;

  /** Chooses the names for the next picture, `seconds` after the last one. */
  next(
    list: Wish[],
    taken: readonly Box[],
    size: [number, number],
    measure: Measure,
    seconds: number,
    moving: boolean,
  ): Name[] {
    // A name never jumps to another place of its field, or it could be read twice for a moment. It
    // fades out where it is, and then its other place waits like a new name. Only with reduced
    // motion, where nothing fades and `seconds` is infinite, it may change its place at once.
    const fades = Number.isFinite(seconds);
    // On the way up every field shrinks. If names were cut to fit all the time, a file would show one
    // text after another. So a name that has no room any more leaves, and names are only cut at rest.
    const rules = { fixed: fades, mayCut: !(fades && moving) };
    const pick = (wishes: Wish[]) => choose(wishes, taken, size, measure, this.held, rules);
    // First: who would be on the map if nobody had to wait? The new ones among them wait.
    const waiting: typeof this.waiting = new Map();
    const ready = new Set<string>(this.held.keys());
    for (const name of pick(list)) {
      if (this.held.has(name.wish)) continue;
      const spare = Math.min(name.spare, name.room - name.w);
      const first = this.waiting.get(name.wish) ?? { seconds: 0, x: name.x, y: name.y, spare };
      const waited = first.seconds + seconds;
      const ahead = moving && waited > 0 ? AHEAD / waited : 0;
      const x = name.x + (name.x - first.x) * ahead;
      const y = name.y + (name.y - first.y) * ahead;
      const fits = spare + (spare - first.spare) * ahead >= 0;
      const stays = fits && isFree(boxOf({ ...name, x, y }, 8), taken, size);
      if (waited >= WAIT && stays) ready.add(name.wish);
      else waiting.set(name.wish, { ...first, seconds: waited });
    }
    this.waiting = waiting;
    // Then: who is there, and who has waited long enough? Until then nobody has to make room.
    const names = pick(list.filter(({ key }) => ready.has(key)));
    this.held = new Map(names.map((name) => [name.wish, { ...name, age: name.age + seconds }]));
    return names;
  }
}

const isFree = (box: Box, taken: readonly Box[], [w, h]: [number, number]) =>
  box[0] > 0 && box[1] > 0 && box[2] < w && box[3] < h && !taken.some((t) => touches(box, t));
