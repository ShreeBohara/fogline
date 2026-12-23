/**
 * Four levels of drawing quality, best first. They differ in the sharpness of land and fog and in
 * the steps through the fog. Names are always sharp. Fields under 14 pixels can catch fog from their
 * neighbours, and more of it at a lower level: there the fog is coarser than they are. In larger
 * fields the fog can be a little further off its share at the two lowest levels. The last level is
 * for computers without a graphics card.
 */
export interface Quality {
  /** The most device pixels per CSS pixel. */
  dpr: number;
  /** Pixels of the fog picture per CSS pixel, on a desktop and on a phone. */
  fog: number;
  fogOnPhone: number;
  /** Steps through the cloud for every pixel. */
  steps: number;
}
export const QUALITIES: readonly Quality[] = [
  { dpr: 2, fog: 0.62, fogOnPhone: 1, steps: 12 },
  { dpr: 1.5, fog: 0.48, fogOnPhone: 0.75, steps: 9 },
  { dpr: 1, fog: 0.34, fogOnPhone: 0.5, steps: 6 },
  { dpr: 0.6, fog: 0.22, fogOnPhone: 0.35, steps: 5 },
];

/** How many frames, or how many milliseconds of them, are enough to judge. */
const WINDOW = 40;
const LONG_ENOUGH = 1500;
/** Slower than about 45 frames a second. */
const TOO_SLOW = 22;
/** Slower than this, one step down would not be enough. */
const FAR_TOO_SLOW = 66;

/** Watches how long frames take while something moves, and lowers the quality until they are fast enough. */
export class Pace {
  private frames: number[] = [];
  private before = 0;
  private levelBefore = 0;
  private settled = false;
  private paused = false;

  constructor(public level = 0) {}

  /** Takes the time since the last frame in milliseconds. True if the level changed. */
  add(ms: number): boolean {
    if (this.settled) return false;
    // One very long frame is a pause: the tab was hidden, or nothing moved. Two in a row are slow.
    const pause = ms > 400 && !this.paused;
    this.paused = ms > 400;
    if (pause) return false;
    this.frames.push(ms);
    const time = this.frames.reduce((sum, frame) => sum + frame, 0);
    if (this.frames.length < WINDOW && (time < LONG_ENOUGH || this.frames.length < 4)) return false;
    // The middle one, so that a single hiccup doesn't count.
    const middle = this.frames.sort((a, b) => a - b)[this.frames.length >> 1] ?? 0;
    this.frames = [];
    if (this.before > 0 && middle > 0.92 * this.before) {
      // The last step down didn't help, so the graphics card is not what is slow. Take it back.
      this.level = this.levelBefore;
      this.settled = true;
      return true;
    }
    if (middle <= TOO_SLOW) return false;
    if (this.level >= QUALITIES.length - 1) {
      this.settled = true;
      return false;
    }
    this.before = middle;
    this.levelBefore = this.level;
    this.level = middle > FAR_TOO_SLOW ? QUALITIES.length - 1 : this.level + 1;
    return true;
  }
}
