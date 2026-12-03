import { colors, fit, layout } from "./scene.js";

const candidates = {
  A: () => import("./geographic.js"),
  B: () => import("./orthographic.js"),
  C: () => import("./custom.js"),
};
const frame = () => new Promise((r) => requestAnimationFrame(r));
const waitForPaint = async () => {
  await frame();
  await frame();
};
const mix = (a, b, t) => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
  zoom: a.zoom + (b.zoom - a.zoom) * t,
});
const elapsed = () => performance.now();
function p95(samples) {
  const sorted = samples.toSorted((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * 0.95) - 1];
}
// Record only completed draws of a newly requested state. In particular,
// MapLibre schedules its own paints and can coalesce several camera updates.
function trace() {
  let revision = 0;
  let painted = 0;
  let recording;
  return {
    update() {
      revision++;
    },
    draw() {
      if (revision === painted) return;
      painted = revision;
      recording?.push(elapsed());
    },
    async animate(ms, update) {
      recording = [];
      await frame();
      const start = elapsed();
      let now = start;
      do {
        this.update();
        update(Math.min(1, (now - start) / ms));
        await frame();
        now = elapsed();
      } while (now - start < ms);
      this.update();
      update(1);
      const draws = recording;
      recording = undefined;
      if (!draws.length) throw Error("No new frames were rendered");
      return draws.map((time, i) => (i ? time - draws[i - 1] : time - start));
    },
  };
}

async function start() {
  const params = new URLSearchParams(location.search);
  const name = params.get("candidate") ?? "C";
  const { mount } = await candidates[name]();
  const frames = trace();
  const adapter = await mount(document.querySelector("#map"), frames.draw);
  const response = await fetch("./bundle/files.json");
  if (!response.ok) throw Error("files.json could not be loaded");
  const bytes = await response.arrayBuffer();
  const start = elapsed();
  const scene = layout(JSON.parse(new TextDecoder().decode(bytes)));
  const initial = colors(scene, 0);
  adapter.setData(scene, initial);
  await waitForPaint();
  await adapter.settled();
  const firstFrameMs = elapsed() - start;
  const snapshots = Array.from({ length: 24 }, (_, i) => (i === 0 ? initial : colors(scene, i)));
  async function measure() {
    const frameMs = [];
    const pan = { x: scene.focus.x + 40, y: scene.focus.y + 25, zoom: scene.focus.zoom };
    for (let round = 0; round < 3; round++) {
      for (const [from, to, ms] of [
        [fit, scene.focus, 3000],
        [scene.focus, pan, 2000],
        [pan, fit, 3000],
      ]) {
        frameMs.push(...(await frames.animate(ms, (t) => adapter.flyTo(mix(from, to, t)))));
      }
    }
    await adapter.settled();
    const pickMs = [];
    let hits = 0;
    for (let i = 0; i < 200; i++) {
      const t = elapsed();
      const id = adapter.pick(
        innerWidth * (0.1 + (0.8 * i) / 199),
        innerHeight * (0.2 + (0.6 * i) / 199),
      );
      if (id !== undefined && id !== null) hits++;
      pickMs.push(elapsed() - t);
    }
    const recolorMs = [];
    for (let i = 0; i < 20; i++) {
      await frame();
      const t = elapsed();
      frames.update();
      adapter.setColors(snapshots[i % 2 === 0 ? 23 : 0]);
      await frame();
      await adapter.settled();
      recolorMs.push(elapsed() - t);
    }
    let count = 0;
    const scrub = await frames.animate(5000, () => adapter.setColors(snapshots[count++ % 24]));
    await adapter.settled();
    adapter.setColors(initial);
    await waitForPaint();
    await adapter.settled();
    return {
      candidate: name,
      fileCount: scene.files.n,
      drawable: scene.cells.length,
      firstFrameMs,
      frameMs,
      frameP95Ms: p95(frameMs),
      hits,
      pickP95Ms: p95(pickMs),
      recolorMs,
      recolorMaxMs: Math.max(...recolorMs),
      scrubFps: (1000 * scrub.length) / scrub.reduce((a, b) => a + b, 0),
      scrubMs: scrub,
    };
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "+" || e.key === "=") adapter.flyTo(scene.focus);
    else if (e.key === "0") adapter.flyTo(fit);
  });
  window.spike = {
    measure,
    focus: async () => {
      adapter.flyTo(scene.focus);
      await waitForPaint();
      await adapter.settled();
    },
    firstFrameMs,
    files: scene.files.n,
    destroy: () => adapter.destroy(),
  };
}
start().catch((e) => {
  window.spikeError = String(e.stack ?? e);
  const pre = document.createElement("pre");
  pre.textContent = String(e);
  document.body.append(pre);
});
