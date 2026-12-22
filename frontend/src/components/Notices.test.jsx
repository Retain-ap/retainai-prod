import fs from "node:fs";
import { vi } from "vitest";
import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { NoticeProvider, useNotify } from "./Notices";

let notify;
const Page = () => { notify = useNotify(); return <p>Page</p>; };
const show = (...args) => act(() => notify(...args));
const pass = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

const open = () => render(<NoticeProvider><Page /></NoticeProvider>);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test("says what happened in a live region, then goes away", async () => {
  open();
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
  show("Lily marked as contacted.");
  expect(screen.getByRole("status")).toHaveTextContent("Lily marked as contacted.");
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  await pass(5900);
  expect(screen.getByRole("status")).not.toBeEmptyDOMElement();
  await pass(400); // and the fade
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
});

test("reaching for Undo stops the clock and undoes once", async () => {
  open();
  let finish;
  const undo = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
  show("Lily marked as contacted.", { undo });
  fireEvent.focus(screen.getByRole("button", { name: "Undo" }));
  await pass(60000);
  const button = screen.getByRole("button", { name: "Undo" });
  fireEvent.click(button);
  // Kept in the tab order, so the keyboard's place is not lost while it works.
  expect(screen.getByRole("button", { name: "Undoing" })).toHaveAttribute("aria-disabled", "true");
  expect(screen.getByRole("button", { name: "Undoing" })).toBeEnabled();
  fireEvent.click(button);
  expect(undo).toHaveBeenCalledTimes(1);
  await act(async () => finish());
  await pass(300);
  expect(screen.queryByRole("button")).toBeNull();
});

test("a failed undo says why", async () => {
  open();
  show("Lily marked as contacted.", { undo: async () => { throw new Error("Lily was contacted again since."); } });
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await pass(0);
  expect(screen.getByText("Lily was contacted again since.")).toHaveAttribute("aria-live", "assertive");
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
  expect(screen.queryByRole("button")).toBeNull();
});

test("a slow undo never closes the notice that came after it", async () => {
  open();
  let finish;
  show("First.", { undo: () => new Promise((resolve) => { finish = resolve; }) });
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  show("Second.");
  await act(async () => finish());
  expect(screen.getByRole("status")).toHaveTextContent("Second.");
});

test("a failed undo is said even after another notice has appeared", async () => {
  open();
  let fail;
  show("Lily marked as contacted.", { undo: () => new Promise((_, reject) => { fail = reject; }) });
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  show("Theo marked as contacted.");
  await act(async () => fail(new Error("Lily is still marked as contacted.")));
  expect(screen.getByText("Lily is still marked as contacted.")).toBeInTheDocument();
});

test("Control Z undoes without a trip to the button, but never while someone is typing", async () => {
  render(<NoticeProvider><Page /><input aria-label="Name" /></NoticeProvider>);
  const undo = vi.fn().mockResolvedValue("Lily is no longer marked as contacted.");
  show("Lily marked as contacted.", { undo });
  expect(screen.getByRole("status")).toHaveTextContent("Control Z undoes it.");
  fireEvent.keyDown(screen.getByRole("textbox"), { key: "z", ctrlKey: true });
  expect(undo).not.toHaveBeenCalled();
  fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
  await pass(0);
  expect(undo).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("status")).toHaveTextContent("Lily is no longer marked as contacted.");
});

test("someone without a pointer gets longer, and lands on the row that came back", async () => {
  render(<NoticeProvider><Page /><ul><li data-flip="c-lily"><button type="button">Lily Pham</button></li></ul><button type="button">Mark</button></NoticeProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Mark" }), { detail: 0 });
  const row = screen.getByRole("listitem");
  row.scrollIntoView = vi.fn();
  show("Lily marked as contacted.", { undo: async () => "Lily is no longer marked as contacted.", row: "c-lily" });
  await pass(25000);
  const button = screen.getByRole("button", { name: "Undo" });
  button.focus();
  fireEvent.click(button);
  await pass(50);
  expect(screen.getByRole("button", { name: "Lily Pham" })).toHaveFocus();
  await pass(400); // once the row has landed, all of it is brought into view
  expect(row.scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
});

test("Control Z leaves the keyboard on what came back when that pushes out the row that had it", async () => {
  let putBack;
  function ShortList() {
    const [rows, setRows] = React.useState(["Lola Reyes"]);
    putBack = () => setRows(["Ivy Example"]);
    return <ul>{rows.map((name) => <li key={name} data-flip={name}><button type="button">{name}</button></li>)}</ul>;
  }
  render(<NoticeProvider><Page /><ShortList /></NoticeProvider>);
  show("Ivy marked as contacted.", { undo: async () => { putBack(); return "Ivy is no longer marked as contacted."; }, row: "Ivy Example" });
  const lola = screen.getByRole("button", { name: "Lola Reyes" });
  lola.focus();
  fireEvent.keyDown(lola, { key: "z", ctrlKey: true });
  await pass(50);
  expect(lola).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Ivy Example" })).toHaveFocus();
});

test("Control Z leaves the keyboard where it is when that is still there", async () => {
  render(<NoticeProvider><Page /><ul><li data-flip="c-ivy"><button type="button">Ivy Example</button></li></ul><button type="button">Elsewhere</button></NoticeProvider>);
  show("Ivy marked as contacted.", { undo: async () => "Ivy is no longer marked as contacted.", row: "c-ivy" });
  const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
  elsewhere.focus();
  fireEvent.keyDown(elsewhere, { key: "z", ctrlKey: true });
  await pass(50);
  expect(elsewhere).toHaveFocus();
});

test("a pointer that leaves an old notice does not cut the next one short", async () => {
  open();
  show("First.", { undo: async () => undefined });
  const button = screen.getByRole("button", { name: "Undo" });
  button.focus();
  fireEvent.click(button);
  await pass(300);
  show("Second.");
  await pass(5800);
  expect(screen.getByRole("status")).toHaveTextContent("Second.");
});

test("on a phone it is at the top of an open dialog, clear of the buttons below and of Close beside it", () => {
  const css = fs.readFileSync("src/components/Notices.css", "utf8");
  const phone = css.slice(css.indexOf("@media (max-width: 900px)"), css.indexOf("@media (min-width: 901px)"));
  const over = phone.match(/body:has\(\.ui-dialog-panel:not\(\[data-closed\]\)\) \.ui-toast\.ui-toast \{([^}]*)\}/)?.[1];
  expect(over).toMatch(/top: calc\(/);
  expect(over).toMatch(/bottom: auto/);
  expect(over).toMatch(/right: max\(64px/);
});

// jsdom's window is always 1024px wide and has no safe area, so the sheets are read for the width asked.
const sheet = (name, width) => fs.readFileSync(`src/components/${name}.css`, "utf8")
  .replace(/\((min|max)-width: (\d+)px\)/g, (_, side, px) => ((side === "min" ? width >= px : width <= px) ? "(min-width: 0)" : "(max-width: 0)"))
  .replace(/([\d.]+)vw/g, (_, share) => `${share * width / 100}px`)
  .replace(/env\([^)]*\)/g, "0px");

test.each([
  [390, "28px 64px auto 16px"],
  [820, "28px 214px auto 166px"],
  [1280, "auto auto 16px 16px"],
])("at %ipx an open dialog places it, not the message field on the page below", (width, sides) => {
  const style = document.createElement("style");
  style.textContent = sheet("Notices", width) + sheet("Messages", width);
  document.head.appendChild(style);
  try {
    render(
      <NoticeProvider>
        <Page />
        <div className="msg-foot"><textarea aria-label="Message" /></div>
        <div className="ui-dialog-panel" />
      </NoticeProvider>,
    );
    // eslint-disable-next-line testing-library/no-node-access -- the box has no role; only the words inside it do
    const placed = getComputedStyle(document.querySelector(".ui-toast"));
    expect(placed.getPropertyValue("position-anchor")).toBe("--msg-foot"); // the page's own place is in force too
    expect([placed.top, placed.right, placed.bottom, placed.left].join(" ")).toBe(sides);
  } finally { style.remove(); }
});
