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

export async function measureMotion(page) {
  return page.evaluate(async () => {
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
    const phases = [];
    for (const operation of ["pan", "zoom"]) {
      reset.click();
      await nextFrame();
      await nextFrame();
      const phase = { draws: [], instances: [] };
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
          canvas.dispatchEvent(
            new WheelEvent("wheel", {
              ...center,
              cancelable: true,
              deltaY: issued % 2 ? 20 : -20,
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
      if (instances.length && instances.some((count) => count !== 7000)) {
        throw Error(`WebGL submitted a different number of instances during ${operation}.`);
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
        instancesPerDraw: instances[0] ?? null,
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
  });
}
