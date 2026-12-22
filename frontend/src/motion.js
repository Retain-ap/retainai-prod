// Scripted motion. The numbers match --t-* and --e-* in tokens.css.
export const MOTION = { press: 100, fast: 160, panel: 240, travel: 320 };
export const EASE_OUT = "cubic-bezier(.2,.8,.2,1)";
export const EASE_IN = "cubic-bezier(.4,0,1,1)";

/** True when the person asked for less motion, or the browser can't animate (tests, old browsers). */
export function prefersCalm() {
  if (typeof window === "undefined" || typeof Element === "undefined" || !Element.prototype.animate) return true;
  try {
    return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  } catch {
    return true;
  }
}

/** Fade an element out, then run `done`. Runs `done` at once when motion is off. */
export function fadeAway(element, done, duration = MOTION.fast) {
  if (!element || prefersCalm()) {
    done();
    return;
  }
  const animation = element.animate([{ opacity: 1 }, { opacity: 0 }], { duration, easing: EASE_IN, fill: "forwards" });
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    done();
  };
  animation.onfinish = finish;
  animation.oncancel = finish;
}
