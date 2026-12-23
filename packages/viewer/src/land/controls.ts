import type { Mover } from "./mover";

export interface Hands {
  mover: Mover;
  /** Something happened: draw again, and light the lamp at this point if there is one. */
  wake(pointer?: { x: number; y: number; touch: boolean }): void;
  /** The pointer has left the map. */
  leave(): void;
}

/** Turns wheel, pointers and keys into moves. Returns a function that takes all of it back. */
export function listen(canvas: HTMLCanvasElement, hands: Hands): () => void {
  const { mover } = hands;
  const end = new AbortController();
  const { signal } = end;
  const fingers = new Map<number, [number, number]>();
  /** How far the pointer has come since it went down. A click hardly moves. */
  let travelled = 0;
  let severalFingers = false;

  const at = (e: PointerEvent | WheelEvent) => {
    const box = canvas.getBoundingClientRect();
    return [e.clientX - box.left, e.clientY - box.top] as const;
  };
  const middle = () => {
    const all = [...fingers.values()];
    const [a, b] = all;
    const x = all.reduce((sum, f) => sum + f[0], 0) / all.length;
    const y = all.reduce((sum, f) => sum + f[1], 0) / all.length;
    return [x, y, a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : 0] as const;
  };

  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const [x, y] = at(e);
      // Firefox may count in lines. A pinch on a touchpad arrives as a wheel with Ctrl.
      const pixels = e.deltaMode === 1 ? e.deltaY * 18 : e.deltaY;
      const step = -pixels * (e.ctrlKey ? 0.011 : 0.0026);
      mover.scroll(Math.min(0.9, Math.max(-0.9, step)), x, y);
      hands.wake({ x, y, touch: false });
    },
    { passive: false, signal },
  );
  canvas.addEventListener(
    "pointerdown",
    (e) => {
      if (e.button !== 0) return;
      const [x, y] = at(e);
      canvas.setPointerCapture(e.pointerId);
      if (fingers.size === 0) [travelled, severalFingers] = [0, false];
      fingers.set(e.pointerId, [x, y]);
      severalFingers ||= fingers.size > 1;
      mover.grab(...middle());
      canvas.dataset.held = "";
      hands.wake({ x, y, touch: e.pointerType === "touch" });
    },
    { signal },
  );
  canvas.addEventListener(
    "pointermove",
    (e) => {
      const [x, y] = at(e);
      // If the button went up where the page could not see it, the land would stick to the pointer.
      if (e.buttons === 0) release(e);
      const before = fingers.get(e.pointerId);
      if (before) {
        travelled += Math.hypot(x - before[0], y - before[1]);
        fingers.set(e.pointerId, [x, y]);
        if (travelled >= 5 || severalFingers) mover.drag(...middle());
      }
      hands.wake({ x, y, touch: e.pointerType === "touch" });
    },
    { signal },
  );
  const release = (e: PointerEvent) => {
    if (!fingers.delete(e.pointerId)) return;
    if (fingers.size) mover.grab(...middle());
    else {
      mover.letGo();
      delete canvas.dataset.held;
      if (e.type === "pointerup" && travelled < 5 && !severalFingers) mover.descend(...at(e));
    }
    hands.wake();
    if (e.pointerType === "touch") hands.leave();
  };
  canvas.addEventListener("pointerup", release, { signal });
  canvas.addEventListener("pointercancel", release, { signal });
  canvas.addEventListener("pointerleave", () => hands.leave(), { signal });

  window.addEventListener(
    "keydown",
    (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector("dialog[open]")) return;
      const onMap = document.activeElement === canvas || document.activeElement === document.body;
      const middleOfMap = [mover.stage.w / 2, mover.stage.h / 2] as const;
      const arrow = {
        ArrowLeft: [-90, 0],
        ArrowRight: [90, 0],
        ArrowUp: [0, -90],
        ArrowDown: [0, 90],
      }[e.key];
      if (arrow && onMap) mover.pan(arrow[0] ?? 0, arrow[1] ?? 0);
      else if (e.key === "Enter" && onMap) mover.descend(...middleOfMap);
      else if (e.key === "Escape") mover.ascend();
      else if (e.key === "0") mover.flyHome();
      else if (e.key === "+" || e.key === "=") mover.scroll(0.8, ...middleOfMap);
      else if (e.key === "-") mover.scroll(-0.8, ...middleOfMap);
      else return;
      e.preventDefault();
      hands.wake();
    },
    { signal },
  );
  return () => end.abort();
}
