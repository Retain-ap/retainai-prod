import { useCallback, useLayoutEffect, useRef } from "react";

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

/**
 * Rows glide from where they were to where they are now.
 *
 * Give each row data-flip="<stable id>" inside `scope`, call the returned
 * snapshot() just before the state change, and change `dep` with it. A row that
 * React re-created in another list still travels, because it is matched by id.
 * A row whose new place is off screen is not flown there: its neighbours close
 * the gap and it is simply gone. A second change mid-flight continues from
 * where the rows are at that moment.
 */
export function useFlip(scope, dep, { duration = MOTION.travel, easing = EASE_OUT } = {}) {
  const seen = useRef(new Map());
  const running = useRef(new Map());

  const snapshot = useCallback(() => {
    const places = new Map();
    if (!prefersCalm()) {
      scope.current?.querySelectorAll("[data-flip]").forEach((row) => {
        places.set(row.dataset.flip, row.getBoundingClientRect());
      });
    }
    seen.current = places;
  }, [scope]);

  useLayoutEffect(() => {
    const before = seen.current;
    seen.current = new Map();
    if (!before.size) return;
    running.current.forEach((animation) => animation.cancel());
    running.current.clear();
    const height = window.innerHeight;
    const moves = [];
    // Read every new place first, then start: no layout work between writes.
    scope.current?.querySelectorAll("[data-flip]").forEach((row) => {
      const was = before.get(row.dataset.flip);
      if (!was) return;
      const now = row.getBoundingClientRect();
      const x = was.left - now.left;
      const y = was.top - now.top;
      if (Math.abs(x) < 1 && Math.abs(y) < 1) return;
      if (now.top > height || now.bottom < 0) return;
      moves.push([row, x, y]);
    });
    moves.forEach(([row, x, y]) => {
      const animation = row.animate(
        [{ transform: `translate(${x}px, ${y}px)` }, { transform: "none" }],
        { duration, easing }
      );
      running.current.set(row.dataset.flip, animation);
    });
  }, [dep, duration, easing, scope]);

  return snapshot;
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
