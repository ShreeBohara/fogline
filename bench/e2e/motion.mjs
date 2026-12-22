// Use the real production draw path without changing the released viewer.
// One transform starts each map draw. The microtask marks the completion
// of its synchronous Canvas2D work and any WebGL command submissions.
export function installDrawProbe() {
  const state = { phase: null, renderer: null };
  window.foglineDrawProbe = state;

  const transform = CanvasRenderingContext2D.prototype.setTransform;
  CanvasRenderingContext2D.prototype.setTransform = function (...args) {
    const phase = state.phase;
    if (!phase || !this.canvas.classList.contains("map-interaction")) {
      return transform.apply(this, args);
    }
    const started = performance.now();
    const value = transform.apply(this, args);
    queueMicrotask(() => {
      const finished = performance.now();
      phase.draws.push({ finished, cpuMs: finished - started });
    });
    return value;
  };

  const fill = CanvasRenderingContext2D.prototype.fillRect;
  CanvasRenderingContext2D.prototype.fillRect = function (...args) {
    const phase = state.phase;
    if (phase && this.canvas.classList.contains("map-ground")) phase.fillRects++;
    return fill.apply(this, args);
  };

  if (typeof WebGL2RenderingContext !== "undefined") {
    const draw = WebGL2RenderingContext.prototype.drawArraysInstanced;
    WebGL2RenderingContext.prototype.drawArraysInstanced = function (...args) {
      if (this.canvas.classList.contains("map-fills")) {
        if (state.renderer === null) {
          const info = this.getExtension("WEBGL_debug_renderer_info");
          state.renderer = info ? this.getParameter(info.UNMASKED_RENDERER_WEBGL) : "";
        }
        if (state.phase) state.phase.instances.push(args[3]);
      }
      return draw.apply(this, args);
    };
  }
}

/** Follow a range entrance, restore its territory from the URL, and
 * navigate back. The grid deliberately uses public pointer hit testing. */
export async function checkRangeNavigation(page) {
  const canvas = page.locator(".map-interaction");
  const box = await canvas.boundingBox();
  const tip = page.getByRole("tooltip");
  const original = new URL(page.url()).hash;
  let entered = "";
  for (const y of [0.14, 0.33, 0.53, 0.76, 0.9]) {
    for (const x of [0.12, 0.3, 0.52, 0.71, 0.89]) {
      const px = box.x + box.width * x;
      const py = box.y + box.height * y;
      await page.mouse.move(px, py);
      if ((await tip.isVisible()) && (await tip.textContent()).includes("Open range")) {
        entered = await tip.locator("strong").textContent();
        await page.mouse.dblclick(px, py, { delay: 80 });
        break;
      }
    }
    if (entered) break;
  }
  if (!entered) throw Error("Could not find an interactive range in the 50,000-file overview.");
  await page.waitForFunction(() => new URLSearchParams(location.hash.slice(1)).has("range"));
  const route = new URLSearchParams(new URL(page.url()).hash.slice(1));
  const [, first, last] = JSON.parse(route.get("range")).at(-1);
  if (route.has("file") || entered !== `Range · ${first} … ${last}`)
    throw Error("Double-click drilled past the selected range.");
  const crumb = page.locator('.breadcrumbs [aria-current="location"]');
  const enteredLabel = await crumb.textContent();
  const count = await page.locator(".range-focus").textContent();
  if (!enteredLabel.startsWith("Range ·") || !count.includes("mapped files"))
    throw Error("Range selection did not open a named territory.");
  await page.reload();
  await page.waitForFunction(() => window.__fogline?.ready);
  if (
    (await crumb.textContent()) !== enteredLabel ||
    (await page.locator(".range-focus").textContent()) !== count
  )
    throw Error("Range deep link lost its territory.");
  await page.goBack();
  await page.waitForFunction((hash) => location.hash === hash, original);
  await page.waitForFunction(
    () => document.querySelector('output[aria-label="Zoom level"]')?.textContent === "1×",
  );
}

// A browser can accept changing pattern transforms without changing a pixel.
// Check the stationary camera before measuring panning and zooming.
export async function checkFogMotion(page) {
  return page.evaluate(async () => {
    const field = document.querySelector(".map-weather");
    if (!(field instanceof HTMLCanvasElement) || field.hidden) throw Error("Missing visible fog.");
    const sample = document.createElement("canvas");
    sample.width = 64;
    sample.height = 40;
    const context = sample.getContext("2d", { willReadFrequently: true });
    function pixels() {
      context.clearRect(0, 0, sample.width, sample.height);
      context.drawImage(field, 0, 0, sample.width, sample.height);
      return context.getImageData(0, 0, sample.width, sample.height).data;
    }
    const first = pixels(),
      start = performance.now();
    while (performance.now() - start < 3000) {
      await new Promise((r) => setTimeout(r, 120));
      const now = pixels();
      let changed = 0;
      for (let i = 0; i < now.length; i += 4) {
        if (now[i] !== first[i] || now[i + 1] !== first[i + 1] || now[i + 2] !== first[i + 2])
          changed++;
      }
      if (changed >= 16)
        return {
          sampledPixels: sample.width * sample.height,
          changedPixels: changed,
          elapsedMs: performance.now() - start,
        };
    }
    throw Error("The active fog did not change visible pixels while the camera was still.");
  });
}

export async function measureMotion(page, fileCount) {
  return page.evaluate(async (fileCount) => {
    const probe = window.foglineDrawProbe;
    const canvas = document.querySelector(".map-interaction");
    const panControl = document.querySelector('.map-controls button[aria-label="Zoom in"]');
    const reset = document.querySelector(".map-controls button[title]");
    if (!probe || !canvas || !panControl || !reset)
      throw Error("Missing map draw or motion hooks.");

    const bounds = canvas.getBoundingClientRect();
    const center = {
      clientX: bounds.left + bounds.width / 2,
      clientY: bounds.top + bounds.height / 2,
    };
    const nextFrame = () => new Promise(requestAnimationFrame);
    const percentile = (values, fraction) => {
      const sorted = [...values].sort((a, b) => a - b);
      return sorted[Math.ceil(sorted.length * fraction) - 1];
    };
    // The first frame can paint in Canvas while hardware WebGL initializes.
    // Start the motion sample after that asynchronous choice settles.
    while (!canvas.dataset.renderer) await nextFrame();
    const phases = [];
    for (const operation of ["pan", "zoom", "zoom sweep"]) {
      reset.click();
      await nextFrame();
      await nextFrame();
      // Zoom in before panning so the bounded camera actually moves.
      panControl.click();
      await nextFrame();
      await nextFrame();
      const phase = { draws: [], instances: [], fillRects: 0 };
      const start = await nextFrame();
      probe.phase = phase;
      let issued = 0;
      while (performance.now() - start < 1500) {
        if (operation === "pan") {
          panControl.dispatchEvent(
            new KeyboardEvent("keydown", {
              bubbles: true,
              cancelable: true,
              key: issued % 2 ? "ArrowLeft" : "ArrowRight",
            }),
          );
        } else {
          // Traverse multiple semantic levels, then zoom back out. Alternate
          // small movements separately to isolate steady wheel responsiveness.
          const delta =
            operation === "zoom sweep"
              ? performance.now() - start < 750
                ? -18
                : 18
              : issued % 2
                ? 20
                : -20;
          canvas.dispatchEvent(
            new WheelEvent("wheel", {
              ...center,
              cancelable: true,
              deltaY: delta,
            }),
          );
        }
        issued++;
        await nextFrame();
      }
      await nextFrame();
      probe.phase = null;
      const { draws, instances } = phase;
      if (draws.length < 2 || draws.length > issued + 1) {
        throw Error(`Unexpected ${operation} draw count: ${draws.length} for ${issued} inputs.`);
      }
      const intervals = draws
        .slice(1)
        .map(({ finished }, index) => finished - draws[index].finished);
      const fps = (1000 * intervals.length) / (draws.at(-1).finished - draws[0].finished);
      const renderer = instances.length ? "WebGL2" : "Canvas2D";
      if (instances.length && instances.length !== draws.length) {
        throw Error(`The fill backend changed during ${operation}.`);
      }
      if (instances.some((count) => count <= 0 || count >= fileCount)) {
        throw Error(`The overview submitted absent or unculled geometry during ${operation}.`);
      }
      const canvasRectsPerDraw = phase.fillRects / draws.length;
      if (renderer === "Canvas2D" && (canvasRectsPerDraw < 1 || canvasRectsPerDraw >= fileCount)) {
        throw Error(
          `The Canvas overview submitted absent or unculled geometry during ${operation}.`,
        );
      }
      const gpu = renderer === "WebGL2" ? probe.renderer : null;
      const software = /swiftshader|llvmpipe|software|basic render/i.test(gpu ?? "");
      const acceleration = gpu ? (software ? "software" : "hardware indicated") : "unverified";
      phases.push({
        operation,
        issued,
        renderer,
        gpu,
        acceleration,
        draws: draws.length,
        instancesPerDraw: instances.length ? Math.max(...instances) : null,
        canvasRectsPerDraw,
        fps,
        p95IntervalMs: percentile(intervals, 0.95),
        p95CpuMs: percentile(
          draws.map(({ cpuMs }) => cpuMs),
          0.95,
        ),
      });
    }
    reset.click();
    return phases;
  }, fileCount);
}
