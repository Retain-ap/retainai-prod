import { useLayoutEffect, useState } from "react";
import { flushSync } from "react-dom";

// Back closes what is open before it leaves the page. Each open thing (a
// "layer") has its own history entry: the page's address and React Router's
// state as they were, plus a number that only this file reads.
//
// Nothing here gets in the way of a navigation. One that starts in a layer
// leaves the layer's entry behind it, and the popstate listener steps over it.
const MARK = "openLayer";

const layers = []; // what is open, the first opened first
let trail = []; // the entries made for them, upwards from the page: { mark, layer }
let ground = {}; // the entry of the page under them
let seen = {}; // the entry the browser was last known to be on
let moving = 0; // a step of our own is under way (the timer that gives up on it)
let known = []; // the entries there were when it began
let settling = 0;

const entryNow = () => {
  const { [MARK]: mark = 0, ...state } = window.history.state || {};
  return { mark, page: JSON.stringify([window.location.href, state]) };
};

// Not in every browser yet; without it only the check below is missing.
const entryKeys = () => window.navigation?.entries().map(({ key }) => key) || [];

function step(by) {
  known = entryKeys();
  moving = setTimeout(() => { moving = 0; settle(); }, 1000);
  window.history.go(by);
}

/** After React has drawn what a press changed, so that a close and an open together count as one. */
function settleSoon() {
  clearTimeout(settling);
  settling = setTimeout(settle);
}

/** Makes the browser's history match what is open. */
function settle() {
  if (moving) return;
  const now = entryNow();
  let at = trail.findIndex(({ mark }) => mark === now.mark);
  if (now.page !== ground.page || (at < 0 && now.mark > ground.mark)) {
    // Another page: its layers' entries stay behind.
    trail = [];
    ground = now;
  } else if (at < 0) ground = now;

  // Back went past these. A layer that asks first may stay open: the browser
  // then returns to its entry, so that Back works again next time.
  while (trail.length > at + 1) {
    const { layer } = trail[trail.length - 1];
    if (layers.includes(layer)) flushSync(() => layer.close?.());
    if (layers.includes(layer)) return step(trail.length - 1 - at);
    trail.pop();
  }

  // One layer that took another's place takes its entry too.
  trail.forEach((entry, index) => { entry.layer = layers[index]; });
  if (trail.length > layers.length) return step(layers.length - trail.length);
  // The page scrolls in #root. Left to itself, the browser goes back to the
  // section named in the address each time a layer's entry is taken away.
  if (layers.length > trail.length) window.history.scrollRestoration = "manual";
  for (const layer of layers.slice(trail.length)) {
    // Higher than every entry under it, also after a reload.
    const mark = Math.max(Date.now(), entryNow().mark + 1);
    window.history.pushState({ ...window.history.state, [MARK]: mark }, "");
    trail.push({ mark, layer });
  }
  seen = entryNow();
}

if (typeof window !== "undefined") {
  seen = entryNow();
  window.addEventListener("popstate", () => {
    const ours = moving;
    clearTimeout(moving);
    moving = 0;
    const from = seen;
    seen = entryNow();
    // A page opened in the milliseconds the step took was left again by it.
    const lost = ours && entryKeys().find((key) => !known.includes(key));
    if (lost) {
      window.navigation.traverseTo(lost);
      return;
    }
    if (!ours && !layers.length && seen.page === from.page && seen.mark !== from.mark) {
      // An entry left behind by a navigation, a reload or Back itself. The
      // press has changed nothing on screen, so it goes one further.
      window.history.go(seen.mark > from.mark ? 1 : -1);
    } else if (seen.page === from.page) settle();
    else settleSoon();
  });
}

/**
 * While `open`, Back calls `close`: give it what the close button does, with
 * its question about unsaved text. If it stays open, Back asks again next time.
 */
export default function useBackToClose(open, close) {
  const [layer] = useState(() => ({}));
  useLayoutEffect(() => { layer.close = close; });
  useLayoutEffect(() => {
    if (!open) return undefined;
    layers.push(layer);
    settleSoon();
    return () => {
      layers.splice(layers.indexOf(layer), 1);
      settleSoon();
    };
  }, [open, layer]);
}

/**
 * Call it when a link or `location.assign` is about to load another page from
 * something open: closing it must not step back in history, which would stop
 * that page from loading.
 */
export function leavingPage() {
  trail = [];
  ground = {};
}
