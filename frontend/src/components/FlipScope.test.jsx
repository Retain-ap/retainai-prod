/* eslint-disable testing-library/no-node-access --
   rows are matched by data-flip and measured, which no role exposes */
import { vi } from "vitest";
import React from "react";
import { render, screen } from "@testing-library/react";
import FlipScope, { focusPlaceLeft, onScreen } from "./FlipScope";
import { MOTION } from "../motion";

const HEIGHT = 60;
let calm;
let runs;

// Rows sit one under the other in document order, 60px each.
function layOut(root) {
  root.querySelectorAll("[data-flip]").forEach((row) => {
    row.getBoundingClientRect = () => {
      const top = [...root.querySelectorAll("[data-flip]")].indexOf(row) * HEIGHT;
      return { top, bottom: top + HEIGHT, height: HEIGHT };
    };
  });
}
const Rows = ({ ids, dep = ids.join() }) => <FlipScope dep={dep}><ul>{ids.map((id) => <li key={id} data-flip={id} ref={(node) => node && layOut(node.closest("ul"))}>{id}</li>)}</ul></FlipScope>;

beforeEach(() => {
  calm = false;
  runs = [];
  window.matchMedia = vi.fn(() => ({ matches: calm }));
  Element.prototype.animate = function animate(frames, options) {
    const run = { id: this.dataset.flip, frames, options, cancel: vi.fn(), row: this };
    runs.push(run);
    return run;
  };
});
afterEach(() => {
  delete Element.prototype.animate;
  delete window.matchMedia;
});

test("rows travel from where they were, and the one that changed place goes on top", () => {
  const { rerender } = render(<Rows ids={["a", "b", "c", "d"]} />);
  expect(runs).toHaveLength(0);
  rerender(<Rows ids={["b", "c", "d", "a"]} />);
  const by = Object.fromEntries(runs.map((run) => [run.id, run]));
  expect(by.a.frames[0].transform).toBe("translateY(-180px)");
  expect(by.b.frames[0].transform).toBe("translateY(60px)");
  expect(by.a.options.duration).toBe(MOTION.travel);
  expect(by.b.options.duration).toBe(MOTION.panel);
  expect(by.a.row).toHaveClass("is-travelling");
  expect(by.b.row).not.toHaveClass("is-travelling");
  by.a.onfinish();
  expect(by.a.row).not.toHaveClass("is-travelling");
});

test("a new row fades in where it is", () => {
  const { rerender } = render(<Rows ids={["a"]} />);
  rerender(<Rows ids={["a", "b"]} />);
  expect(runs.map((run) => [run.id, run.frames[0]])).toEqual([["b", { opacity: 0 }]]);
});

test("nothing moves when the order is the same or less motion was asked for", () => {
  const { rerender } = render(<Rows ids={["a", "b"]} dep="1" />);
  rerender(<Rows ids={["b", "a"]} dep="1" />);
  expect(runs).toHaveLength(0);
  calm = true;
  rerender(<Rows ids={["a", "b"]} dep="2" />);
  expect(runs).toHaveLength(0);
});

test("a second change takes over from the first, and leaving stops everything", () => {
  const { rerender, unmount } = render(<Rows ids={["a", "b", "c"]} />);
  rerender(<Rows ids={["c", "a", "b"]} />);
  const first = [...runs];
  rerender(<Rows ids={["a", "b", "c"]} />);
  first.forEach((run) => expect(run.cancel).toHaveBeenCalled());
  const second = runs.slice(first.length);
  expect(second.length).toBeGreaterThan(0);
  unmount();
  second.forEach((run) => expect(run.cancel).toHaveBeenCalled());
});

describe("the place that was left", () => {
  // Each line of the page is 100px high, and the page has been scrolled by 150px.
  const page = () => {
    render(
      <main className="crm-main-content">
        <h1>Clients</h1>
        <h2 className="ui-sr">Everyone</h2>
        <h2>Past due</h2>
        <ul>{["ava", "ben"].map((name) => <li key={name} data-flip={name}><button type="button">{name}</button></li>)}</ul>
        <button type="button" disabled>Not now</button>
        <button type="button">Show more</button>
      </main>
    );
    [...screen.getAllByRole("heading"), ...screen.getAllByRole("button")].forEach((item, index) => {
      item.getBoundingClientRect = () => ({ top: index * 100 - 150 });
    });
    // Words for the ear only are never where someone's eye can find the keyboard.
    screen.getByRole("heading", { name: "Everyone" }).getBoundingClientRect = () => ({ top: 20 });
  };

  test("is the row itself while it is there, even off screen", () => {
    page();
    screen.getByRole("button", { name: "ben" }).getBoundingClientRect = () => ({ top: -900 });
    focusPlaceLeft("ben");
    expect(screen.getByRole("button", { name: "ben" })).toHaveFocus();
  });

  test("is the first title or row in view once that row has gone, never the page title above", () => {
    page();
    focusPlaceLeft("cleo");
    expect(screen.getByRole("heading", { name: "Past due" })).toHaveFocus();
  });

  test("is a row when no title is in view", () => {
    page();
    screen.getByRole("heading", { name: "Past due" }).getBoundingClientRect = () => ({ top: -10 });
    focusPlaceLeft();
    expect(screen.getByRole("button", { name: "ava" })).toHaveFocus();
  });

  test("is not a control that has gone with its page", () => {
    page();
    const ava = screen.getByRole("button", { name: "ava" });
    ava.getBoundingClientRect = () => ({ top: 0 });
    expect(onScreen(ava)).toBe(true);
    ava.remove();
    expect(onScreen(ava)).toBe(false);
  });

  test("is another control when no title or row is in view", () => {
    page();
    [...screen.getAllByRole("heading"), ...["ava", "ben"].map((name) => screen.getByRole("button", { name }))]
      .forEach((item) => { item.getBoundingClientRect = () => ({ top: -10 }); });
    focusPlaceLeft();
    expect(screen.getByRole("button", { name: "Show more" })).toHaveFocus();
  });
});
