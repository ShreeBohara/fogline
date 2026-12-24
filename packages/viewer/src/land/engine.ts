import type { Files } from "../bundle/data";
import { CalmNames } from "./calmNames";
import { clamp, frame, type Lens, smooth, stageFor } from "./camera";
import { listen } from "./controls";
import type { Land } from "./data";
import { type Furrows, placeFurrows, plantFurrows } from "./furrows";
import { drawsInSoftware } from "./gl";
import type { GroundFacts } from "./ground";
import { columnWidth, type Layout, landWidth, layOut } from "./layout";
import { Mover } from "./mover";
import { NamePainter } from "./namePainter";
import { type Box, boxOf, FROM_ABOVE, type Name, wishes } from "./names";
import { billows } from "./noise";
import { type Parcel, plant } from "./parcels";
import { Pace, QUALITIES } from "./quality";
import { CLOUD_SIZE, groundNoise, type Moment, Scene } from "./scene";
import { drawStill } from "./still";

/** What the words around the map need to know. */
export interface Outlook {
  /** The folders and the file in the middle of the window. Empty at home. */
  path: Parcel[];
  /** 0 from above, 1 on the way down, 2 where single lines are visible. */
  depth: 0 | 1 | 2;
  /** The map is a drawing that cannot move. */
  still: boolean;
}

/** The wind blows this long after the last touch, in milliseconds, and then dies down. */
const WIND = 4000;
const WIND_FADES = 2500;

/** Runs the map: it owns the two canvases, decides when to draw, and draws nothing while nothing changes. */
export class Engine {
  readonly root: Parcel;
  layout: Layout;
  readonly mover: Mover;
  private scene: Scene | null = null;
  private readonly painter: NamePainter;
  private readonly names = new CalmNames();
  private readonly place: ReturnType<typeof placeFurrows>;
  private facts: GroundFacts | null = null;
  private furrows: Furrows | null = null;
  private cloud: Uint8Array | null = null;
  private growing: Generator<undefined, Uint8Array> | null = null;
  private readonly noise: Uint8Array;
  private readonly calm = matchMedia("(prefers-reduced-motion: reduce)");
  private readonly end = new AbortController();
  private stopListening: (() => void) | null = null;
  private readonly resizing: ResizeObserver;
  private readonly pace = new Pace();
  private request = 0;
  private last = 0;
  private touched = 0;
  private wind = 1;
  private time = 0;
  private dawn = 0;
  private known = 0;
  private arrive = 0;
  /** The lamp at the pointer. `here` stays true for as long as the pointer is on the map, `on` goes out after a while. */
  private readonly lamp = {
    ...{ x: 0, y: 0, here: false },
    ...{ on: 0, want: 0, last: -1e9, leanX: 0, leanY: 0 },
  };
  private outlook = "";
  private lost = false;
  /** Pixels of the screen per CSS pixel when the canvases got their size. */
  private sharpness = 0;

  constructor(
    private readonly ground: HTMLCanvasElement,
    private readonly paper: HTMLCanvasElement,
    private readonly files: Files,
    private readonly onOutlook: (outlook: Outlook) => void,
    /** Something failed between two frames. The map has stopped. */
    private readonly onTrouble: (error: unknown) => void,
  ) {
    this.root = plant(files);
    this.noise = groundNoise();
    this.painter = new NamePainter(paper);
    const { layout, stage } = this.survey();
    this.layout = layout;
    this.place = placeFurrows(layout.fields, files.n);
    this.mover = new Mover(layout, stage, () => this.isStill());
    this.makeScene();

    const { signal } = this.end;
    ground.addEventListener(
      "webglcontextlost",
      (e) => {
        e.preventDefault(); // Without this the browser never gives the card back.
        this.lost = true;
        this.scene = null;
        this.wake();
      },
      { signal },
    );
    ground.addEventListener(
      "webglcontextrestored",
      () => {
        this.lost = false;
        this.makeScene();
        this.wake();
      },
      { signal },
    );
    this.calm.addEventListener("change", () => this.wake(), { signal });
    document.addEventListener("visibilitychange", () => this.wake(), { signal });
    // The bundled fonts may arrive after the first picture.
    document.fonts.ready.then(() => {
      this.painter.forget();
      this.wake();
    });
    this.resizing = new ResizeObserver(() => this.resize());
    this.resizing.observe(ground);
    // Browsers also send this when the window moves to a screen with other pixels.
    window.addEventListener("resize", () => this.wake(), { signal });
    this.resize();
  }

  /** Then every move is a single step. Each frame of a still picture would cost as much as the first. */
  private isStill(): boolean {
    return this.calm.matches || !this.scene;
  }

  /** Files that are drawn smaller than their length. */
  capped(): Parcel[] {
    return this.layout.fields.map((f) => f.parcel).filter((p) => p.capped);
  }

  dispose() {
    cancelAnimationFrame(this.request);
    this.resizing.disconnect();
    this.stopListening?.();
    this.end.abort();
  }

  /** Lays the land out for the present size of the window. */
  private survey() {
    const w = Math.max(1, this.ground.clientWidth);
    const h = Math.max(1, this.ground.clientHeight);
    const { aspect, pixels } = frame(w, h);
    const width = landWidth(this.root, pixels, aspect);
    const layout = layOut(this.root, aspect, width, (file) => this.columnOf(file));
    return { layout, stage: stageFor(w, h, width, layout) };
  }
  private columnOf(file: number) {
    return columnWidth(this.files.bytes[file] ?? 0, this.files.lines[file] ?? 1);
  }
  /** Where a line ends as long as nobody knows how long it really is. */
  private readonly evenEnd = (file: number) => 0.62 * this.columnOf(file);

  private makeScene() {
    const wanted: WebGLContextAttributes = {
      antialias: false,
      alpha: false,
      powerPreference: "high-performance",
    };
    const gl = this.ground.getContext("webgl2", wanted);
    // Without a graphics card the processor has to draw everything, so begin with the lowest quality.
    if (gl && drawsInSoftware(gl)) this.pace.level = QUALITIES.length - 1;
    this.scene = null;
    if (!gl || gl.isContextLost()) return;
    try {
      this.scene = new Scene(gl, this.noise);
    } catch (error) {
      this.giveUpScene(error);
      return;
    }
    // Only a map that can be drawn anew can be moved. The graphics card may be away at the start
    // and come later, so this is the moment to begin listening, not the constructor.
    this.stopListening ??= listen(this.ground, {
      mover: this.mover,
      wake: (pointer) => this.wake(pointer),
      leave: () => {
        this.lamp.want = 0;
        this.lamp.here = false;
        this.wake();
      },
    });
    this.fillScene();
    if (this.furrows) this.scene.setFurrows(this.furrows);
    if (this.cloud) this.scene.setCloud(this.cloud);
    this.fitScene();
  }
  /** The graphics card can't draw the map. The still picture takes over, and nothing can move it. */
  private giveUpScene(error: unknown) {
    console.warn("Kenmap draws a still map because WebGL2 failed.", error);
    this.scene = null;
    this.stopListening?.();
    this.stopListening = null;
    this.mover.letGo();
    this.mover.flyHome();
  }
  private checkFog() {
    try {
      this.scene?.checkFog();
    } catch (error) {
      this.giveUpScene(error);
    }
  }
  private fillScene() {
    this.scene?.setLayout(this.layout, this.place.first, this.evenEnd);
    if (this.facts) this.scene?.setShares(this.facts.files);
  }
  private isLowest() {
    return this.pace.level === QUALITIES.length - 1;
  }
  private dpr() {
    return Math.min(devicePixelRatio || 1, QUALITIES[this.pace.level]?.dpr ?? 1);
  }
  private fitScene() {
    const { w, h } = this.mover.stage;
    const quality = QUALITIES[this.pace.level];
    const dpr = this.dpr();
    this.ground.width = Math.round(w * dpr);
    this.ground.height = Math.round(h * dpr);
    if (quality) this.scene?.resize(w, h, dpr, quality);
    this.ground.dataset.quality = String(this.pace.level);
  }
  private resize() {
    this.sharpness = devicePixelRatio;
    const { w, h } = this.mover.stage;
    if (this.ground.clientWidth !== w || this.ground.clientHeight !== h) {
      const { layout, stage } = this.survey();
      this.layout = layout;
      this.mover.setLayout(layout, stage);
      this.fillScene();
    }
    this.painter.resize(this.mover.stage.w, this.mover.stage.h, Math.min(devicePixelRatio || 1, 3));
    this.fitScene();
    // Setting the size of a canvas empties it, so draw in the same moment.
    this.paint(0, true);
    this.wake();
  }

  /** The facts about the lines are there: the fog may roll in. Nothing on the land moves. */
  setFacts(facts: GroundFacts, land: Land | null) {
    this.facts = facts;
    this.scene?.setShares(facts.files);
    if (land) {
      this.furrows = plantFurrows(this.files, land, this.place, this.evenEnd);
      this.scene?.setFurrows(this.furrows);
    }
    this.wake();
  }

  /** Something happened, so the map draws until it has come to rest again. */
  wake(pointer?: { x: number; y: number; touch: boolean }) {
    // On a sharper screen the window keeps its size, but the canvases need more pixels.
    if (devicePixelRatio !== this.sharpness) this.resize();
    this.touched = performance.now();
    if (pointer) {
      const { x, y } = pointer;
      Object.assign(this.lamp, { x, y, here: true, last: this.touched, want: 1 });
      if (pointer.touch) this.lamp.last -= 2000;
    }
    if (!this.request && !document.hidden) {
      this.last = performance.now();
      this.request = requestAnimationFrame(this.tick);
    }
  }

  private readonly tick = (now: number) => {
    this.request = 0;
    try {
      this.drawFrame(now);
    } catch (error) {
      this.onTrouble(error);
    }
  };
  private drawFrame(now: number) {
    const ms = Math.max(0, now - this.last);
    this.last = now;
    if (document.hidden) return;
    // After a hiccup things go on from where they were instead of jumping. Where every frame is
    // slow, larger steps are the lesser evil, or the fog would need half a minute to roll in.
    const slowest = this.isLowest() ? 0.4 : 0.05;
    const seconds = Math.min(ms / 1000, slowest);
    const busy = this.step(seconds);
    this.paint(seconds);
    // Only frames in a row say how fast this computer draws.
    if (busy && this.known > 0 && this.scene?.canFog() && ms > 0 && this.pace.add(ms)) {
      this.fitScene();
      // The new size has emptied the canvas. Without a second picture this frame would be black.
      this.paint(0);
    }
    // The browser tests wait for this.
    if (this.known >= 1 && this.arrive >= 1) this.ground.dataset.fog = "settled";
    if (busy || this.fading) this.request = requestAnimationFrame(this.tick);
    else this.rest();
  }
  private fading = false;

  /** Moves everything on by a moment. Returns whether anything is still on its way. */
  private step(seconds: number): boolean {
    this.checkFog();
    const calm = this.isStill();
    const now = performance.now();
    const { lamp, mover } = this;
    const toOne = (value: number, over: number) => (calm ? 1 : Math.min(1, value + seconds / over));
    this.dawn = toOne(this.dawn, 1.1);
    this.growCloud(seconds);
    const fogReady = this.facts !== null && (this.scene === null || this.scene.canFog());
    if (fogReady) {
      this.known = toOne(this.known, 1.6);
      this.arrive = toOne(this.arrive, 2.4);
    }
    mover.move(seconds);
    const awake = now - this.touched;
    // On the lowest level the wind would keep the whole processor busy.
    this.wind = calm || this.isLowest() ? 0 : 1 - smooth(WIND, WIND + WIND_FADES, awake);
    this.time += seconds * this.wind;
    if (now - lamp.last > 3200) lamp.want = 0;
    const lampStep = calm ? 1 : 1 - Math.exp(-seconds * 6);
    lamp.on += (lamp.want - lamp.on) * lampStep;
    if (Math.abs(lamp.want - lamp.on) < 0.004) lamp.on = lamp.want;
    if (!calm && lamp.last > 0) {
      const k = 1 - Math.exp(-seconds * 2.6);
      const { w, h } = mover.stage;
      lamp.leanX += (clamp((2 * lamp.x) / w - 1, -1, 1) - lamp.leanX) * k;
      lamp.leanY += (clamp((2 * lamp.y) / h - 1, -1, 1) - lamp.leanY) * k;
    }
    return (
      mover.isBusy() ||
      this.dawn < 1 ||
      this.growing !== null ||
      (this.facts !== null && this.scene !== null && !fogReady) ||
      (fogReady && this.arrive < 1) ||
      lamp.on !== lamp.want ||
      lamp.want === 1 ||
      this.wind > 0
    );
  }

  /** Works out the noise for the clouds bit by bit, a few milliseconds in every frame, more if frames are slow anyway. */
  private growCloud(seconds: number) {
    if (this.cloud || !this.scene) return;
    this.growing ??= billows(CLOUD_SIZE);
    const until = performance.now() + Math.max(7, 300 * seconds);
    while (performance.now() < until) {
      const next = this.growing.next();
      if (!next.done) continue;
      this.cloud = next.value;
      this.scene.setCloud(this.cloud);
      this.growing = null;
      return;
    }
  }

  private moment(): Moment {
    const { camera, lens, stage } = this.mover;
    const eased = (x: number) => x * x * (3 - 2 * x);
    return {
      ...{ camera, lens, stage, lamp: this.lamp, time: this.time, arrive: this.arrive },
      dawn: eased(this.dawn),
      known: eased(this.known),
    };
  }

  /** Paints one picture, `seconds` after the last one. `atOnce`: names don't fade in or out. */
  private paint(seconds: number, atOnce = false) {
    const moment = this.moment();
    const { camera, lens, stage } = this.mover;
    if (this.scene) this.scene.draw(moment);
    this.ground.style.visibility = this.scene ? "" : "hidden";

    const moving = this.mover.isBusy();
    const dt = atOnce || this.calm.matches ? Number.POSITIVE_INFINITY : seconds;
    const names = this.chooseNames(lens, dt, moving);
    const place = ({ land }: Name) => {
      if (!land) return;
      const [x, y] = this.mover.toScreen(...land);
      return { x, y };
    };
    this.fading = this.painter.paint(names, place, dt, moment.dawn, moving);
    this.fading ||= this.names.isWaiting();
    if (!this.scene) this.paintStill({ camera, lens, stage });
    this.tellOutlook(lens);
    if (!this.started) {
      this.started = true;
      performance.mark("kenmap:land-first");
    }
  }
  private started = false;

  private chooseNames(lens: Lens, seconds: number, moving: boolean): Name[] {
    const { mover, painter, names } = this;
    const toScreen = (x: number, y: number) => mover.toScreen(x, y);
    const { stage } = mover;
    const { measure } = painter;
    const pointer = { ...this.lamp, moving };
    const list = wishes(this.layout, stage, lens, toScreen, pointer, measure, names.has);
    const words = this.wordsOnThePage();
    return names.next(list, words, [stage.w, stage.h], measure, seconds, moving);
  }
  /** Where the sentence, the legend and the buttons are, so that no name runs into them. */
  private wordsOnThePage(): Box[] {
    const origin = this.ground.getBoundingClientRect();
    const words = this.ground.parentElement?.querySelectorAll("[data-words]") ?? [];
    return [...words]
      .map((element) => element.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0)
      .map((r) => [
        r.left - origin.left - 8,
        r.top - origin.top - 4,
        r.right - origin.left + 8,
        r.bottom - origin.top + 4,
      ]);
  }

  /** Without a graphics card the drawing goes behind the names, on their canvas. */
  private paintStill(view: Pick<Moment, "camera" | "lens" | "stage">) {
    const c = this.paper.getContext("2d");
    if (!c) return;
    c.save();
    c.globalCompositeOperation = "destination-over";
    const buffer = document.createElement("canvas");
    buffer.width = this.paper.width;
    buffer.height = this.paper.height;
    const b = buffer.getContext("2d");
    if (b)
      drawStill(b, this.layout, this.facts?.files ?? null, {
        ...view,
        dpr: buffer.width / view.stage.w,
      });
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.drawImage(buffer, 0, 0);
    c.restore();
  }

  private tellOutlook(lens: Lens) {
    const still = this.scene === null && !this.lost;
    const depth = lens.t < FROM_ABOVE ? 0 : lens.t < 0.75 ? 1 : 2;
    const path = depth === 0 ? [] : this.mover.inView();
    const key = `${still} ${depth} ${path.map((p) => p.path).join("|")}`;
    if (key === this.outlook) return;
    this.outlook = key;
    this.onOutlook({ path, depth, still });
  }

  /** The map has come to rest. Tests and measurements read what it shows from here. */
  private rest() {
    const names = this.names.names();
    const { x, y, z } = this.mover.camera;
    this.ground.dataset.names = JSON.stringify(
      names.map((n) => ({ text: n.text, box: boxOf(n).map((v) => Math.round(v * 10) / 10) })),
    );
    this.ground.dataset.camera = [x, y, z].map((v) => v.toFixed(5)).join(" ");
    this.ground.dispatchEvent(new CustomEvent("kenmap:rest", { bubbles: true }));
  }

  /** True once nothing is drawn any more. */
  isResting(): boolean {
    return this.request === 0 && this.started;
  }

  /** How much fog and haze lies on every pixel, and where each field is. Only for bench/land/. */
  measure() {
    if (!this.scene) throw Error("There is nothing to measure without WebGL2.");
    const lamp = { ...this.lamp, on: 0 };
    return {
      ...this.scene.measure({ ...this.moment(), lamp }),
      fields: this.layout.fields,
      toScreen: (x: number, y: number) => this.mover.toScreen(x, y),
      tally: (file: number) => this.facts?.files[file] ?? null,
      stage: this.mover.stage,
    };
  }
}
