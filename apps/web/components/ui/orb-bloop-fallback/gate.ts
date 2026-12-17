/**
 * Keeps orbs cheap: nothing starts until an orb is near the screen, drawing
 * pauses while it is off screen or the tab is hidden, and small orbs (or a
 * visitor who prefers reduced motion) get a low-power mode at a lower frame
 * rate.
 */

/** Calls `start` once the element is within 200 px of the viewport. Returns a dispose function. */
export function deferUntilVisible(el: Element, start: () => void): () => void {
  if (typeof IntersectionObserver === "undefined") {
    start();
    return () => undefined;
  }
  let done = false;
  const io = new IntersectionObserver(
    (entries) => {
      if (done || !entries.some((e) => e.isIntersecting)) return;
      done = true;
      io.disconnect();
      start();
    },
    { rootMargin: "200px" },
  );
  io.observe(el);
  return () => io.disconnect();
}

export type GpuGate = {
  state: { paused: boolean; lowPower: boolean; visible: boolean; reducedMotion: boolean };
  /** Smallest time between frames, in ms. */
  frameMs: number;
  dispose: () => void;
};

/** Watches visibility (element and tab) and decides power mode. */
export function attachGpuGate(el: HTMLElement, opts: { smallPx?: number } = {}): GpuGate {
  const reducedMotion = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency ?? 8 : 8;
  const px = el.getBoundingClientRect().width || el.clientWidth;
  const lowPower = reducedMotion || cores <= 4 || px <= (opts.smallPx ?? 48);
  const gate: GpuGate = {
    state: { paused: false, lowPower, visible: true, reducedMotion },
    frameMs: lowPower ? 66 : 33,
    dispose: () => undefined,
  };
  const update = () => {
    gate.state.paused = !gate.state.visible || (typeof document !== "undefined" && document.hidden);
  };
  const io =
    typeof IntersectionObserver !== "undefined"
      ? new IntersectionObserver((entries) => {
          gate.state.visible = entries.some((e) => e.isIntersecting);
          update();
        })
      : null;
  io?.observe(el);
  const onVis = () => update();
  document.addEventListener("visibilitychange", onVis);
  gate.dispose = () => {
    io?.disconnect();
    document.removeEventListener("visibilitychange", onVis);
  };
  return gate;
}
