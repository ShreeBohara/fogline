import { clamp, mix } from "./camera";

/** Random numbers that are the same on every computer (mulberry32), so the land always looks the same. */
export function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A number from 0 to 1 that belongs to a name. */
export function seedOf(name: string): number {
  let hash = 7;
  for (let i = 0; i < name.length; i++) hash = (Math.imul(hash, 31) + name.charCodeAt(i)) | 0;
  return ((hash >>> 0) % 997) / 997;
}

/** Four pictures of soft spots in one texture. They repeat without a seam. */
export function grain(size: number): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  const sum = new Float32Array(size * size);
  for (let channel = 0; channel < 4; channel++) {
    sum.fill(0);
    let total = 0;
    let cells = channel === 0 ? 6 : 4;
    let strength = 1;
    for (let octave = 0; octave < 6; octave++) {
      const next = random(101 + channel * 17 + octave * 7);
      const grid = Float32Array.from({ length: cells * cells }, next);
      total += strength;
      for (let y = 0; y < size; y++) {
        const v = (y / size) * cells;
        const y0 = Math.floor(v);
        const sy = (v - y0) ** 2 * (3 - 2 * (v - y0));
        const above = (y0 % cells) * cells;
        const below = ((y0 + 1) % cells) * cells;
        for (let x = 0; x < size; x++) {
          const u = (x / size) * cells;
          const x0 = Math.floor(u);
          const sx = (u - x0) ** 2 * (3 - 2 * (u - x0));
          const left = x0 % cells;
          const right = (x0 + 1) % cells;
          const top = mix(grid[above + left] ?? 0, grid[above + right] ?? 0, sx);
          const bottom = mix(grid[below + left] ?? 0, grid[below + right] ?? 0, sx);
          sum[y * size + x] = (sum[y * size + x] ?? 0) + strength * mix(top, bottom, sy);
        }
      }
      cells *= 2;
      strength *= 0.55;
    }
    for (let i = 0; i < sum.length; i++)
      out[4 * i + channel] = clamp((((sum[i] ?? 0) / total - 0.5) * 1.75 + 0.5) * 255, 0, 255);
  }
  return out;
}

/**
 * Billows: round shapes packed together at three sizes, in a cube. This is what makes the fog look
 * like cloud. It takes a while, so it hands back control after every slice of the cube, and the
 * land can be drawn in the meantime.
 */
export function* billows(size: number): Generator<undefined, Uint8Array> {
  const sum = new Float32Array(size ** 3);
  for (const [cells, strength, seed] of [
    [4, 0.56, 5],
    [8, 0.29, 11],
    [16, 0.15, 23],
  ] as const) {
    // One point in every cell. The closer the nearest point, the denser the cloud.
    const points = Float32Array.from({ length: cells ** 3 * 3 }, random(seed));
    const step = cells / size;
    let i = 0;
    for (let z = 0; z < size; z++) {
      const Z = z * step;
      const cz = Math.floor(Z);
      for (let y = 0; y < size; y++) {
        const Y = y * step;
        const cy = Math.floor(Y);
        for (let x = 0; x < size; x++, i++) {
          const X = x * step;
          const cx = Math.floor(X);
          let nearest = 9;
          for (let c = cz - 1; c < cz + 2; c++)
            for (let b = cy - 1; b < cy + 2; b++)
              for (let a = cx - 1; a < cx + 2; a++) {
                const cell =
                  ((((c + cells) % cells) * cells + ((b + cells) % cells)) * cells +
                    ((a + cells) % cells)) *
                  3;
                const dx = a + (points[cell] as number) - X;
                const dy = b + (points[cell + 1] as number) - Y;
                const dz = c + (points[cell + 2] as number) - Z;
                nearest = Math.min(nearest, dx * dx + dy * dy + dz * dz);
              }
          sum[i] = (sum[i] as number) + strength * (1 - Math.sqrt(nearest));
        }
      }
      yield;
    }
  }
  return evenOut(sum);
}

/**
 * Spreads the values evenly from 0 to 255: a tenth of them lies below 26, half of them below 128.
 * So a threshold of 30% really leaves 30% of the sky, which the cover of the fog relies on.
 */
function evenOut(values: Float32Array): Uint8Array {
  let low = 9;
  let high = -9;
  for (const v of values) {
    low = Math.min(low, v);
    high = Math.max(high, v);
  }
  const bins = 4096;
  const counts = new Uint32Array(bins);
  const bin = (v: number) => Math.min(bins - 1, Math.floor(((v - low) / (high - low)) * bins));
  for (const v of values) counts[bin(v)] = (counts[bin(v)] ?? 0) + 1;
  let before = 0;
  const rank = Uint8Array.from(counts, (n) => {
    before += n;
    return Math.round((255 * (before - n / 2)) / values.length);
  });
  return Uint8Array.from(values, (v) => rank[bin(v)] ?? 0);
}
