import { type Box, boxOf, type Measure, type Name } from "./names";

interface Shown extends Name {
  alpha: number;
}

/**
 * Paints the chosen names onto their own canvas above the land, and lets them fade in and out.
 * A name with its shadows takes a while to draw, so each one is drawn once and then reused.
 */
export class NamePainter {
  private readonly context: CanvasRenderingContext2D;
  private readonly shown = new Map<string, Shown>();
  private readonly widths = new Map<string, number>();
  private readonly pictures = new Map<string, HTMLCanvasElement>();
  private dpr = 1;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const context = canvas.getContext("2d");
    if (!context) throw Error("The browser gave no canvas to write names on.");
    this.context = context;
  }

  resize(w: number, h: number, dpr: number) {
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    if (dpr !== this.dpr) this.pictures.clear();
    this.dpr = dpr;
  }

  /** Forget all measurements. Needed when the fonts arrive after the first picture. */
  forget() {
    this.widths.clear();
    this.pictures.clear();
  }

  readonly measure: Measure = (font, text) => {
    const key = `${font} ${text}`;
    let width = this.widths.get(key);
    if (width === undefined) {
      this.context.font = font;
      width = this.context.measureText(text).width;
      if (this.widths.size > 20000) this.widths.clear();
      this.widths.set(key, width);
    }
    return width;
  };

  /**
   * Paints one picture. `names` are the ones to show and `at` finds the present place of a wish,
   * for a name that is on its way out. Returns whether anything is still fading.
   */
  paint(
    names: readonly Name[],
    at: (wish: string) => { x: number; y: number } | undefined,
    seconds: number,
    light: number,
    moving: boolean,
  ): boolean {
    const { context: c, dpr } = this;
    const keep = new Set(names.map((n) => n.key));
    const step = Number.isFinite(seconds) ? 1 - Math.exp(-seconds * 9) : 1;
    let fading = false;
    const boxes: Box[] = [];
    for (const name of names) {
      const old = this.shown.get(name.key);
      const alpha = (old?.alpha ?? 0) + (1 - (old?.alpha ?? 0)) * step;
      const next = { ...name, alpha: alpha > 0.985 ? 1 : alpha };
      fading ||= next.alpha < 1;
      this.shown.set(name.key, next);
      boxes.push(boxOf(next, 4));
    }
    for (const [key, name] of this.shown) {
      if (keep.has(key)) continue;
      name.alpha *= 1 - step;
      const place = at(name.wish);
      // Only the place. The wish may have another text by now, and that needs a wider picture.
      if (place) Object.assign(name, { x: place.x, y: place.y + name.aside });
      // An old name makes way at once if a new one needs its place, so that two never overlap.
      const box = boxOf(name, 4);
      const inTheWay = boxes.some(
        (b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1],
      );
      if (name.alpha < 0.03 || !place || inTheWay) this.shown.delete(key);
      else {
        boxes.push(box);
        fading = true;
      }
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.canvas.width, this.canvas.height);
    for (const name of this.shown.values()) {
      const picture = this.pictureOf(name);
      let x = name.x * dpr - picture.width / 2;
      let y = name.y * dpr - picture.height / 2;
      // Whole pixels make sharp letters. In motion they would make them tremble.
      if (!moving) [x, y] = [Math.round(x), Math.round(y)];
      c.globalAlpha = name.alpha * light;
      c.drawImage(picture, x, y);
      if (name.span) this.bracket(name, name.span);
    }
    c.globalAlpha = 1;
    return fading;
  }

  /** The line that spans a group of islands, with its ends bent down towards them. */
  private bracket({ x, y, w, size }: Name, span: number) {
    const { context: c, dpr } = this;
    const middle = Math.round(y * dpr) + 0.5;
    c.strokeStyle = "rgba(255,253,245,.55)";
    c.lineWidth = Math.max(1, dpr * 0.75);
    c.beginPath();
    for (const side of [-1, 1]) {
      c.moveTo((x + side * (w / 2 + size * 0.7)) * dpr, middle);
      c.lineTo((x + (side * span) / 2) * dpr, middle);
      c.lineTo((x + (side * span) / 2) * dpr, middle + 5 * dpr);
    }
    c.stroke();
  }

  private pictureOf(name: Name): HTMLCanvasElement {
    const key = `${name.font} ${name.text}`;
    const known = this.pictures.get(key);
    if (known) return known;
    if (this.pictures.size > 300) this.pictures.clear();
    const { dpr } = this;
    const { size, folder } = name;
    // The cloud lies in soft shade behind a name.
    const wide = name.w * 0.62 + 44;
    const high = size * 1.3 + 17;
    const picture = document.createElement("canvas");
    picture.width = Math.ceil(2 * wide * dpr);
    picture.height = Math.ceil(2 * high * dpr);
    const c = picture.getContext("2d");
    if (!c) return picture;
    c.setTransform(dpr, 0, 0, dpr, picture.width / 2, picture.height / 2);
    c.save();
    c.scale(wide, high);
    const shade = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    const strength = !folder ? 0.34 : size < 20 ? 0.6 : 0.44;
    for (let i = 0; i <= 8; i++) {
      const alpha = strength * (0.5 + 0.5 * Math.cos((Math.PI * i) / 8));
      shade.addColorStop(i / 8, `rgba(14,44,54,${alpha.toFixed(3)})`);
    }
    c.fillStyle = shade;
    c.fillRect(-1, -1, 2, 2);
    c.restore();
    c.font = name.font;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillStyle = "#fffdf5";
    // A wide soft shadow, then a tight one under the letters. Small names need a firmer edge.
    // Only the shadow is drawn: the letters that throw it are outside the picture. Drawing them
    // three times on top of each other would make them bold.
    const outside = 2 * wide;
    c.shadowOffsetX = outside * dpr;
    const shadow = (colour: string, blur: number) => {
      c.shadowColor = colour;
      c.shadowBlur = blur * dpr;
      c.fillText(name.text, -outside, 0);
    };
    shadow("rgba(16,48,58,.85)", folder ? 18 : 11);
    shadow("rgba(8,32,38,.9)", folder ? 5 : 3.5);
    if (size < 20) shadow("rgba(8,32,38,.9)", 2.5);
    c.shadowColor = "transparent";
    c.fillText(name.text, 0, 0);
    this.pictures.set(key, picture);
    return picture;
  }
}
