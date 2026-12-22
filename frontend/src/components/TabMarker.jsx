import React, { useLayoutEffect, useRef } from "react";
import { EASE_OUT, MOTION, prefersCalm } from "../motion";

const ACTIVE = '[aria-selected="true"],[aria-current="page"],[aria-pressed="true"],.active';

/**
 * One marker that slides to the chosen tab. Put it first inside the element
 * that holds the tabs (which must be position: relative). `active` is the
 * chosen key: the marker measures again whenever it changes, and on resize.
 * axis "x" underlines a row of tabs; axis "y" marks the side of a list.
 */
export default function TabMarker({ active, axis = "x" }) {
  const marker = useRef(null);
  const place = useRef(null);

  useLayoutEffect(() => {
    const element = marker.current;
    const holder = element?.parentElement;
    if (!holder) return undefined;
    const move = (glide) => {
      const tab = [...holder.querySelectorAll(ACTIVE)].find((item) => item !== element);
      if (!tab || !tab.offsetWidth) {
        element.style.opacity = "0";
        place.current = null;
        return;
      }
      const next = axis === "y"
        ? `translate(${tab.offsetLeft}px, ${tab.offsetTop}px) scaleY(${tab.offsetHeight})`
        : `translate(${tab.offsetLeft}px, ${tab.offsetTop + tab.offsetHeight}px) scaleX(${tab.offsetWidth})`;
      if (next === place.current) return;
      const from = place.current;
      place.current = next;
      element.style.opacity = "1";
      element.style.transform = next;
      if (glide && from && !prefersCalm()) {
        element.animate([{ transform: from }, { transform: next }], { duration: MOTION.panel, easing: EASE_OUT });
      }
    };
    move(true);
    if (typeof ResizeObserver === "undefined") return undefined;
    const watch = new ResizeObserver(() => move(false));
    watch.observe(holder);
    return () => watch.disconnect();
  }, [active, axis]);

  return <span ref={marker} className={`ui-marker ui-marker-${axis}`} aria-hidden="true" />;
}
