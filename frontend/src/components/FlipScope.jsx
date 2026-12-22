import React, { createRef } from "react";
import { EASE_OUT, MOTION, prefersCalm } from "../motion";

/**
 * Gives a control the keyboard. If it sits in a row that is still travelling,
 * the page waits for the row to land before scrolling to it.
 */
export function focusInPlace(target) {
  if (!target) return;
  target.focus({ preventScroll: true });
  setTimeout(() => {
    // The whole row, not only the name in it that has the keyboard.
    if (document.activeElement === target) (target.closest("[data-flip]") || target).scrollIntoView?.({ block: "nearest" });
  }, prefersCalm() ? 0 : MOTION.travel + 30);
}

export const rowNamed = (name) => name && [...document.querySelectorAll("[data-flip]")].find((item) => item.dataset.flip === name);

/** Gives the keyboard to one row, by its data-flip name, or to the page's title when that row has gone. */
export function focusRow(name) {
  const row = rowNamed(name);
  const heading = document.querySelector(".crm-main-content h1");
  heading?.setAttribute("tabindex", "-1");
  focusInPlace(row?.querySelector("button, a") || heading);
}

export function onScreen(item) {
  const top = document.querySelector(".crm-mobile-header")?.offsetHeight || 0;
  const at = item.getBoundingClientRect();
  return item.isConnected && at.top >= top && at.top < window.innerHeight;
}

/**
 * After Back: gives the keyboard to the row it was in or, when that has gone, to
 * the first title or row on screen, or else the first button or link there. The
 * page's own title can be far above.
 */
export function focusPlaceLeft(name) {
  if (rowNamed(name)) {
    focusRow(name);
    return;
  }
  const first = (kinds) => [...document.querySelectorAll(`.crm-main-content :is(${kinds})`)]
    .find((item) => !item.closest(".ui-sr") && onScreen(item));
  const place = first("h1, h2, h3, [data-flip] button, [data-flip] a") || first("button:enabled, a[href]");
  if (!place) return;
  if (/^H/.test(place.tagName)) place.setAttribute("tabindex", "-1");
  place.focus({ preventScroll: true });
}

/** onKeyDown for a dialog that stays open while it saves: on Escape, Headless UI blurs the control in use before it asks to close. */
export const keepOnEscape = (saving) => (event) => {
  if (saving && event.key === "Escape") event.preventDefault();
};

/**
 * Rows glide from where they were to where they are now.
 *
 * Give each row data-flip="<stable id>" and change `dep` when their order or
 * grouping changes. A row that React re-creates in another list still travels,
 * because it is matched by id. A row whose new place is off screen is not flown
 * there: its neighbours close the gap. A change mid-flight carries on from where
 * the rows are at that moment. A class, because only getSnapshotBeforeUpdate can
 * measure the page before React changes it.
 */
export default class FlipScope extends React.Component {
  scope = createRef();
  running = new Map();

  rows() {
    return this.scope.current ? [...this.scope.current.querySelectorAll("[data-flip]")] : [];
  }

  getSnapshotBeforeUpdate(previous) {
    if (previous.dep === this.props.dep || prefersCalm()) return null;
    return new Map(this.rows().map((row) => [row.dataset.flip, row.getBoundingClientRect()]));
  }

  componentDidUpdate(_props, _state, before) {
    if (!before) return;
    this.stop();
    const height = window.innerHeight;
    const moves = [];
    // Read every new place first, then start: no layout work between writes.
    this.rows().forEach((row) => {
      const now = row.getBoundingClientRect();
      if (now.top > height || now.bottom < 0) return;
      const was = before.get(row.dataset.flip);
      if (!was) {
        moves.push({ row, fresh: true });
        return;
      }
      const y = was.top - now.top;
      if (Math.abs(y) >= 1) moves.push({ row, y, far: Math.abs(y) - now.height * 1.5 });
    });
    // The one row that changed place passes over the ones that only shuffle.
    const traveller = moves.filter((move) => move.far > 0).sort((a, b) => b.far - a.far)[0];
    moves.forEach((move) => {
      const { row } = move;
      const animation = move.fresh
        ? row.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION.fast, easing: "linear" })
        : row.animate([{ transform: `translateY(${move.y}px)` }, { transform: "none" }], {
          duration: move === traveller ? MOTION.travel : MOTION.panel,
          easing: EASE_OUT,
        });
      if (move === traveller) row.classList.add("is-travelling");
      animation.onfinish = () => row.classList.remove("is-travelling");
      this.running.set(row, animation);
    });
  }

  componentWillUnmount() {
    this.stop();
  }

  stop() {
    this.running.forEach((animation, row) => {
      animation.cancel();
      row.classList.remove("is-travelling");
    });
    this.running.clear();
  }

  render() {
    const { dep: _dep, children, ...rest } = this.props;
    return <div ref={this.scope} {...rest}>{children}</div>;
  }
}
