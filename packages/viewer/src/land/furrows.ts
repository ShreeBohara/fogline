import type { Files } from "../bundle/data";
import type { Land } from "./data";
import { FOG, groundOf, HAZE } from "./ground";
import type { Field } from "./layout";

/**
 * The lines of code as a texture, so that the graphics card can look up any of them.
 *
 * From far above, thousands of lines share a pixel. So there are eight tables: one entry per line,
 * one per two lines, and so on up to one per 128 lines. A furrow on the screen always
 * stands for as many lines as fit, and splits in two on the way down.
 *
 * One entry is four bytes: where the line begins, where it ends (both in half characters), fog
 * and haze (four bits each), and sun.
 */
export const LEVELS = 8;
/** Entries side by side in the texture. */
export const ENTRIES_WIDE = 2048;
/** Every file begins at a multiple of this, so that an entry never mixes two files. */
const STEP = 2 ** (LEVELS - 1);

/** The place of every file in the tables, by row of files.json. It follows from the lengths alone. */
export function placeFurrows(fields: readonly Field[], fileCount: number) {
  const first = new Int32Array(fileCount).fill(-1);
  let total = 0;
  // In the order of files.json, so that a new layout for another window changes nothing here.
  for (const field of [...fields].sort((a, b) => a.file - b.file)) {
    first[field.file] = total;
    total += Math.ceil(field.parcel.lines / STEP) * STEP;
  }
  return { first, total };
}

export interface Furrows {
  bytes: Uint8Array;
  rows: number;
  /** Where each table begins. */
  starts: Int32Array;
  /** The finest table that is there. More than 0 only for a repository with many millions of lines. */
  finest: number;
}

export function plantFurrows(
  files: Files,
  land: Land,
  place: ReturnType<typeof placeFurrows>,
  /** Where the lines of a file end, in characters, if their real lengths are not known. */
  evenEnd: (file: number) => number,
  mostRows = 8192,
): Furrows {
  // Leave out the finest tables until the rest fits into one texture.
  let finest = 0;
  const entries = () => {
    let sum = 0;
    for (let level = finest; level < LEVELS; level++) sum += place.total / 2 ** level;
    return sum;
  };
  while (finest < LEVELS - 1 && entries() > ENTRIES_WIDE * mostRows) finest++;
  const starts = new Int32Array(LEVELS);
  let room = 0;
  for (let level = finest; level < LEVELS; level++) {
    starts[level] = room;
    room += place.total / 2 ** level;
  }
  for (let level = 0; level < finest; level++) starts[level] = starts[finest] ?? 0;
  const rows = Math.max(1, Math.ceil(room / ENTRIES_WIDE));
  const bytes = new Uint8Array(rows * ENTRIES_WIDE * 4);

  const { at, class: classes } = land.commits;
  const ofCommit = at.map((time, i) => groundOf(classes[i] ?? 3, time, land.before));
  // Room for one file at a time: per entry the start, the end, fog, haze and a weight.
  let sums = new Float32Array(5 * 4096);

  land.files.forEach((entry, file) => {
    const first = place.first[file] ?? -1;
    if (entry === null || first < 0) return;
    const lines = files.lines[file] ?? 0;
    const padded = Math.ceil(lines / STEP) * STEP;
    if (sums.length < 5 * padded) sums = new Float32Array(5 * padded);
    sums.fill(0, 0, 5 * padded);
    const shape = entry.shape === undefined ? null : decode(entry.shape);
    const even = evenEnd(file);
    let line = 0;
    for (let k = 0; k < entry.spans.length; k += 2) {
      const ground = ofCommit[entry.spans[k + 1] ?? 0] ?? HAZE;
      for (let n = entry.spans[k] ?? 0; n > 0; n--, line++) {
        const o = 5 * line;
        const start = shape ? (shape[2 * line] ?? 0) : 0;
        const end = shape ? (shape[2 * line + 1] ?? 0) : even;
        // An empty line hardly counts, or the furrows above and below it would grow thin.
        const weight = end > 0 ? 1 : 0.02;
        sums[o] = start * weight;
        sums[o + 1] = end * weight;
        sums[o + 2] = ground === FOG ? weight : 0;
        sums[o + 3] = ground === HAZE ? weight : 0;
        sums[o + 4] = weight;
      }
    }
    for (let level = 0, size = padded; level < LEVELS; level++, size /= 2) {
      if (level > 0)
        // Each entry of this table is the sum of two entries of the one before.
        for (let i = 0; i < size; i++)
          for (let c = 0; c < 5; c++)
            sums[5 * i + c] = (sums[10 * i + c] ?? 0) + (sums[10 * i + 5 + c] ?? 0);
      if (level < finest) continue;
      let o = ((starts[level] ?? 0) + first / 2 ** level) * 4;
      for (let i = 0; i < size; i++, o += 4) {
        const s = 5 * i;
        const weight = sums[s + 4] || 1;
        bytes[o] = Math.min(255, (2 * (sums[s] ?? 0)) / weight);
        bytes[o + 1] = Math.min(255, (2 * (sums[s + 1] ?? 0)) / weight);
        bytes[o + 2] =
          (Math.round((15 * (sums[s + 2] ?? 0)) / weight) << 4) |
          Math.round((15 * (sums[s + 3] ?? 0)) / weight);
      }
    }
  });
  return { bytes, rows, starts, finest };
}

function decode(base64: string): Uint8Array {
  const text = atob(base64);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}
