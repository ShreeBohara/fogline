import type { Camera, Lens, Stage } from "./camera";
import { isPhone, mix, smooth } from "./camera";
import { ENTRIES_WIDE, type Furrows, LEVELS } from "./furrows";
import { type Program, program, type Target, target, type Uniforms } from "./gl";
import type { Tally } from "./ground";
import type { Field, Layout, Placed } from "./layout";
import { grain, seedOf } from "./noise";
import type { Quality } from "./quality";
import { PIECE_VERTEX, SCREEN_VERTEX } from "./shaders/common";
import { COVER_FRAGMENT, FIELD_FRAGMENT } from "./shaders/fields";
import { FOG_FRAGMENT, LAY_FRAGMENT } from "./shaders/fog";
import { FOLDER_FRAGMENT, WATER_FRAGMENT } from "./shaders/water";

/** Everything that changes from one picture to the next. */
export interface Moment {
  camera: Camera;
  lens: Lens;
  stage: Stage;
  /** Seconds of wind so far. */
  time: number;
  /** 0 to 1: the picture lights up, the facts settle, the fog rolls in. */
  dawn: number;
  known: number;
  arrive: number;
  /** The lamp at the pointer, in CSS pixels, and how far the clouds lean away from it (-1 to 1). */
  lamp: { x: number; y: number; on: number; leanX: number; leanY: number };
}

/** The numbers of the texture units, one for each texture. */
const NOISE = 0;
const CLOUD = 1;
const FURROWS = 2;
const COVER = 3;
const FOG = 4;
export const CLOUD_SIZE = 64;
/** Numbers per piece of land in the buffer: five groups of four. */
const NUMBERS = 20;
/** A piece at least this large is drawn as 8 by 8 cells, so that the bend can curve its sides. */
const LARGE = 0.03;

interface Pieces {
  shape: WebGLVertexArrayObject;
  numbers: WebGLBuffer;
  shares: WebGLBuffer;
  /** Row of files.json for every piece, in drawing order. */
  files: number[];
}

/** Draws the land with WebGL2. It knows nothing about pointers or time: every picture gets a Moment. */
export class Scene {
  private readonly water: Program;
  private readonly folder: Program;
  private readonly field: Program;
  private readonly cover: Program;
  private readonly fog: Program;
  private readonly lay: Program;
  private readonly pieces: Record<"folders" | "large" | "little", Pieces>;
  private readonly blank: WebGLVertexArrayObject;
  private aspect = 1;
  private furrows: Furrows | null = null;
  private hasCloud = false;
  private coverTarget: Target | undefined;
  private fogTarget: Target | undefined;
  private dpr = 1;
  private quality: Quality = { dpr: 1, fog: 0.5, fogOnPhone: 0.5, steps: 6 };

  constructor(
    private readonly gl: WebGL2RenderingContext,
    noise: Uint8Array,
  ) {
    this.water = program(gl, SCREEN_VERTEX, WATER_FRAGMENT);
    this.folder = program(gl, PIECE_VERTEX, FOLDER_FRAGMENT);
    this.field = program(gl, PIECE_VERTEX, FIELD_FRAGMENT);
    this.cover = program(gl, PIECE_VERTEX, COVER_FRAGMENT);
    this.fog = program(gl, SCREEN_VERTEX, FOG_FRAGMENT);
    this.lay = program(gl, SCREEN_VERTEX, LAY_FRAGMENT);
    this.blank = gl.createVertexArray();

    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    const size = Math.sqrt(noise.length / 4);
    gl.activeTexture(gl.TEXTURE0 + NOISE);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, noise);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
    // Until the facts are there, the table of furrows is a single empty row.
    this.uploadFurrows(new Uint8Array(ENTRIES_WIDE * 4), 1);

    const eight = this.grid(8);
    const one = this.grid(1);
    this.pieces = {
      folders: this.makePieces(eight),
      large: this.makePieces(eight),
      little: this.makePieces(one),
    };
    gl.bindVertexArray(null);
    // Ask for the result now, so that a shader that failed is found here and not in the first picture.
    for (const shader of [this.water, this.folder, this.field]) shader.use();
  }

  /** The corners of a square cut into n by n cells, two triangles each. */
  private grid(n: number): { buffer: WebGLBuffer; corners: number } {
    const { gl } = this;
    const at: number[] = [];
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++)
        for (const [a, b] of [
          [0, 0],
          [1, 0],
          [0, 1],
          [0, 1],
          [1, 0],
          [1, 1],
        ] as const)
          at.push((x + a) / n, (y + b) / n);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(at), gl.STATIC_DRAW);
    return { buffer, corners: at.length / 2 };
  }

  private makePieces(grid: { buffer: WebGLBuffer }): Pieces {
    const { gl } = this;
    const shape = gl.createVertexArray();
    const numbers = gl.createBuffer();
    const shares = gl.createBuffer();
    gl.bindVertexArray(shape);
    gl.bindBuffer(gl.ARRAY_BUFFER, grid.buffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, numbers);
    for (let i = 0; i < 5; i++) {
      gl.enableVertexAttribArray(1 + i);
      gl.vertexAttribPointer(1 + i, 4, gl.FLOAT, false, NUMBERS * 4, 16 * i);
      gl.vertexAttribDivisor(1 + i, 1);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, shares);
    gl.enableVertexAttribArray(6);
    gl.vertexAttribPointer(6, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(6, 1);
    return { shape, numbers, shares, files: [] };
  }

  setLayout(layout: Layout, firstLine: Int32Array, evenEnd: (file: number) => number) {
    this.aspect = layout.aspect;
    this.fill(this.pieces.folders, layout.folders, (f) => [
      ...[f.x, f.y, f.w, f.h, 0, 0, 1, 1, 0, 0, 0, 0],
      ...[0, seedOf(f.parcel.path), f.depth, 0, ...f.room],
    ]);
    const numbers = (f: Field) => [
      ...[f.x, f.y, f.w, f.h, f.tx - f.x, f.ty - f.y, f.cw, f.pitch],
      ...[firstLine[f.file] ?? 0, f.parcel.lines, f.cols, f.rows],
      ...[cropOf(f.parcel.path), seedOf(f.parcel.path), f.depth, evenEnd(f.file), ...f.room],
    ];
    const isLarge = (f: Field) => Math.max(f.w, f.h) >= LARGE;
    this.fill(this.pieces.large, layout.fields.filter(isLarge), numbers);
    this.fill(
      this.pieces.little,
      layout.fields.filter((f) => !isLarge(f)),
      numbers,
    );
  }

  private fill<T extends Placed>(pieces: Pieces, list: T[], numbers: (piece: T) => number[]) {
    const { gl } = this;
    const all = new Float32Array(list.length * NUMBERS);
    list.forEach((piece, i) => {
      all.set(numbers(piece), i * NUMBERS);
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, pieces.numbers);
    gl.bufferData(gl.ARRAY_BUFFER, all, gl.STATIC_DRAW);
    pieces.files = list.map((piece) => piece.parcel.file ?? -1);
    gl.bindBuffer(gl.ARRAY_BUFFER, pieces.shares);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(list.length * 4), gl.STATIC_DRAW);
  }

  /** The share of fog and haze in every file. Call it after setLayout. */
  setShares(tallies: readonly Tally[]) {
    const { gl } = this;
    for (const pieces of [this.pieces.large, this.pieces.little]) {
      const all = new Float32Array(pieces.files.length * 4);
      pieces.files.forEach((file, i) => {
        const [clear, haze, fog] = tallies[file] ?? [0, 0, 0];
        const lines = Math.max(1, clear + haze + fog);
        all[4 * i] = fog / lines;
        all[4 * i + 1] = haze / lines;
      });
      gl.bindBuffer(gl.ARRAY_BUFFER, pieces.shares);
      gl.bufferData(gl.ARRAY_BUFFER, all, gl.STATIC_DRAW);
    }
  }

  setFurrows(furrows: Furrows) {
    this.furrows = furrows;
    this.uploadFurrows(furrows.bytes, furrows.rows);
  }
  private furrowTexture: WebGLTexture | null = null;
  private uploadFurrows(bytes: Uint8Array, rows: number) {
    const { gl } = this;
    gl.deleteTexture(this.furrowTexture);
    this.furrowTexture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + FURROWS);
    gl.bindTexture(gl.TEXTURE_2D, this.furrowTexture);
    gl.texImage2D(
      ...([gl.TEXTURE_2D, 0, gl.RGBA8, ENTRIES_WIDE, rows, 0] as const),
      ...([gl.RGBA, gl.UNSIGNED_BYTE, bytes] as const),
    );
    // The shader fetches single entries. Blending two of them would mix two lines.
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  }

  setCloud(cloud: Uint8Array) {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + CLOUD);
    gl.bindTexture(gl.TEXTURE_3D, gl.createTexture());
    gl.texImage3D(
      ...([gl.TEXTURE_3D, 0, gl.R8, CLOUD_SIZE, CLOUD_SIZE, CLOUD_SIZE, 0] as const),
      ...([gl.RED, gl.UNSIGNED_BYTE, cloud] as const),
    );
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    this.hasCloud = true;
  }

  /** The fog can be drawn as soon as its noise is worked out and its shaders are compiled. */
  canFog(): boolean {
    return this.hasCloud && this.fogChecked;
  }
  private fogChecked = false;
  /**
   * The shaders of the fog take longest to compile, so the land is drawn without waiting for them.
   * Call this in every frame. It throws if one of them failed.
   */
  checkFog() {
    const shaders = [this.cover, this.fog, this.lay];
    if (this.fogChecked || !shaders.every((shader) => shader.isReady())) return;
    for (const shader of shaders) shader.use();
    this.fogChecked = true;
  }

  resize(w: number, h: number, dpr: number, quality: Quality) {
    const { gl } = this;
    this.dpr = dpr;
    this.quality = quality;
    const k = isPhone(w) ? quality.fogOnPhone : quality.fog;
    const [fw, fh] = [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
    this.coverTarget = target(gl, COVER, fw, fh, true, this.coverTarget);
    this.fogTarget = target(gl, FOG, fw, fh, false, this.fogTarget);
  }

  draw(moment: Moment) {
    const { gl, dpr } = this;
    const { stage } = moment;
    const fogTarget = this.fogTarget;
    const foggy = moment.known > 0 && fogTarget && this.canFog();
    if (foggy) this.drawFog(moment, false);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, Math.round(stage.w * dpr), Math.round(stage.h * dpr));
    gl.disable(gl.BLEND);
    this.share(this.water, moment);
    this.drawScreen();
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    const folder = this.share(this.folder, moment);
    gl.uniform1f(folder.uApron ?? null, 24 * dpr);
    this.drawPieces("folders");
    const field = this.share(this.field, moment);
    gl.uniform1f(field.uApron ?? null, 0);
    this.drawPieces("large");
    this.drawPieces("little");
    if (foggy) {
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      this.share(this.lay, moment);
      this.drawScreen();
    }
  }

  private drawFog(moment: Moment, measure: boolean) {
    const { gl, dpr, coverTarget, fogTarget } = this;
    if (!coverTarget || !fogTarget) return;
    const { stage, lens, lamp } = moment;
    const coverDpr = coverTarget.w / stage.w;
    gl.disable(gl.BLEND);
    // First the cover: which field is where, and how much fog it has.
    gl.bindFramebuffer(gl.FRAMEBUFFER, coverTarget.frame);
    gl.viewport(0, 0, coverTarget.w, coverTarget.h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const cover = this.share(this.cover, moment);
    gl.uniform1f(cover.uApron ?? null, 0);
    gl.uniform1f(cover.uCoverDpr ?? null, coverDpr);
    this.drawPieces("large");
    this.drawPieces("little");
    gl.activeTexture(gl.TEXTURE0 + COVER);
    gl.bindTexture(gl.TEXTURE_2D, coverTarget.texture);
    gl.generateMipmap(gl.TEXTURE_2D);
    // Then the clouds over it.
    gl.bindFramebuffer(gl.FRAMEBUFFER, fogTarget.frame);
    gl.viewport(0, 0, fogTarget.w, fogTarget.h);
    const u = this.share(this.fog, moment);
    gl.uniform2f(u.uPointer ?? null, (lamp.x - stage.w / 2) * dpr, (lamp.y - stage.h / 2) * dpr);
    gl.uniform1f(u.uLantern ?? null, lamp.on);
    const high = mix(isPhone(stage.w) ? 40 : 62, 150, smooth(0, 0.7, lens.t));
    gl.uniform1f(u.uDepth ?? null, high * dpr);
    const sway = 26 * dpr * (1 - smooth(0.4, 0.8, lens.t));
    gl.uniform2f(u.uSway ?? null, lamp.leanX * sway, lamp.leanY * sway);
    gl.uniform1f(u.uArrive ?? null, moment.arrive);
    gl.uniform1f(u.uCoverDpr ?? null, coverDpr);
    gl.uniform1i(u.uSteps ?? null, this.quality.steps);
    gl.uniform1f(u.uMeasure ?? null, measure ? 1 : 0);
    this.drawScreen();
  }

  /** The bare amounts of fog and haze as numbers, for the measurement in bench/land/. */
  measure(moment: Moment): { w: number; h: number; pixels: Uint8Array } {
    const { gl, fogTarget } = this;
    if (!fogTarget || !this.canFog()) throw Error("There is no fog to measure yet.");
    this.drawFog(moment, true);
    const pixels = new Uint8Array(fogTarget.w * fogTarget.h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fogTarget.frame);
    gl.readPixels(0, 0, fogTarget.w, fogTarget.h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { w: fogTarget.w, h: fogTarget.h, pixels };
  }

  /** Sets what all shaders share. */
  private share(shader: Program, { camera, lens, stage, ...moment }: Moment): Uniforms {
    const { gl, dpr } = this;
    const u = shader.use();
    const one = (name: string, value: number) => gl.uniform1f(u[name] ?? null, value);
    gl.uniform2f(u.uCentre ?? null, camera.x, camera.y);
    gl.uniform2f(u.uView ?? null, stage.w * dpr, stage.h * dpr);
    gl.uniform2f(u.uTilt ?? null, Math.cos(lens.tilt), Math.sin(lens.tilt));
    gl.uniform2f(u.uLand ?? null, 1, this.aspect);
    one("uScale", lens.scale * dpr);
    one("uFocal", lens.focal * dpr);
    one("uBend", lens.bend);
    one("uTime", moment.time);
    one("uDawn", moment.dawn);
    one("uDpr", dpr);
    one("uThrough", smooth(0.12, 0.72, lens.t));
    one("uClose", smooth(0.5, 0.86, lens.t));
    one("uKnown", moment.known);
    one("uShaped", this.furrows ? moment.known : 0);
    one("uHome", 2 ** stage.home.z * dpr);
    for (const [name, unit] of [
      ["uNoise", NOISE],
      ["uCloud", CLOUD],
      ["uFurrows", FURROWS],
      ["uCover", COVER],
      ["uFrom", FOG],
    ] as const)
      gl.uniform1i(u[name] ?? null, unit);
    gl.uniform1iv(u.uStarts ?? null, this.furrows?.starts ?? new Int32Array(LEVELS));
    gl.uniform1i(u.uFinest ?? null, this.furrows?.finest ?? 0);
    return u;
  }
  private drawPieces(name: "folders" | "large" | "little") {
    const { gl } = this;
    const { shape, files } = this.pieces[name];
    if (!files.length) return;
    gl.bindVertexArray(shape);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, name === "little" ? 6 : 384, files.length);
  }
  private drawScreen() {
    this.gl.bindVertexArray(this.blank);
    this.gl.drawArrays(this.gl.TRIANGLES, 0, 3);
  }
}

/** Which crop grows on a field: 0 code, 1 tests, styles and pages, 2 documents and translations, 3 settings and data. */
export function cropOf(path: string): number {
  if (/\.(md|mdx|rst|txt|adoc|po|pot)$/i.test(path)) return 2;
  if (/\.(toml|ya?ml|json|ini|cfg|conf|lock|sh|csv|xml)$/i.test(path)) return 3;
  if (
    /(^|\/)(tests?|__tests__|spec)\//i.test(path) ||
    /\.(css|scss|html|svelte|astro)$/i.test(path)
  )
    return 1;
  return 0;
}

/** Works out the noise for the ground. The same on every computer. */
export const groundNoise = () => grain(512);
