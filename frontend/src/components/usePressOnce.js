import { useCallback, useRef } from "react";

const PAUSE = 400; // a double-click, or two taps meant as one

/**
 * For a list whose rows leave when a button is pressed: the row below moves up
 * under the pointer, so the second half of a double-click would act on the next
 * client. Give the result to the list as onClickCapture.
 */
export default function usePressOnce() {
  const last = useRef(null);
  return useCallback((event) => {
    const press = { at: event.timeStamp, x: event.clientX, y: event.clientY };
    const before = last.current;
    last.current = press;
    // The keyboard (detail 0) moves on to another control by itself.
    if (!event.detail || !before) return;
    const again = event.detail > 1
      || (press.at - before.at < PAUSE && Math.hypot(press.x - before.x, press.y - before.y) < 24);
    if (!again) return;
    event.preventDefault();
    event.stopPropagation();
  }, []);
}
