import { vi } from "vitest";
import React, { StrictMode, useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { BrowserRouter, Link, Route, Routes } from "react-router";
import useBackToClose, { leavingPage } from "./useBackToClose";
import pressBack from "./pressBack";

const settled = () => act(() => new Promise((resolve) => setTimeout(resolve, 60)));
const at = () => window.location.pathname;
const press = async (name) => { fireEvent.click(screen.getByRole("button", { name })); await settled(); };
const isOpen = (name) => Boolean(screen.queryByRole("group", { name }));

function Layer({ name, may, onClose }) {
  const [open, setOpen] = useState(false);
  const close = () => {
    if (may && !may()) return;
    onClose?.();
    setOpen(false);
  };
  useBackToClose(open, close);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Open {name}</button>
      {open ? (
        <div role="group" aria-label={name}>
          <button type="button" onClick={close}>Close {name}</button>
          <Link to="/next" onClick={close}>Go on from {name}</Link>
        </div>
      ) : null}
    </>
  );
}

const pages = (props) => (
  <BrowserRouter>
    <Routes>
      <Route path="/here" element={<><Layer name="panel" {...props} /><Layer name="editor" /></>} />
      <Route path="*" element={<p>Another page</p>} />
    </Routes>
  </BrowserRouter>
);

beforeEach(() => {
  window.history.pushState({}, "", "/before");
  window.history.pushState({ idx: 1, key: "kept", usr: null }, "", "/here");
});

test.each([["", React.Fragment], [" in StrictMode", StrictMode]])("Back closes the last thing opened, then the first, then leaves the page%s", async (_, Wrapper) => {
  render(<Wrapper>{pages()}</Wrapper>);
  await press("Open panel");
  await press("Open editor");
  expect(window.history.state).toMatchObject({ idx: 1, key: "kept" });
  await pressBack();
  expect([isOpen("panel"), isOpen("editor"), at()]).toEqual([true, false, "/here"]);
  await pressBack();
  expect([isOpen("panel"), at()]).toEqual([false, "/here"]);
  await pressBack();
  expect(at()).toBe("/before");
});

test("what will not close stays open and is asked again on every Back", async () => {
  const may = vi.fn(() => false);
  render(pages({ may }));
  await press("Open panel");
  await pressBack();
  await pressBack();
  expect(may).toHaveBeenCalledTimes(2);
  expect([isOpen("panel"), at()]).toEqual([true, "/here"]);
  may.mockReturnValue(true);
  await pressBack();
  expect([isOpen("panel"), at()]).toEqual([false, "/here"]);
  await pressBack();
  expect(at()).toBe("/before");
});

test("closing it any other way takes its entry along, also when it is told twice", async () => {
  const onClose = vi.fn();
  render(pages({ onClose }));
  await press("Open panel");
  const close = screen.getByRole("button", { name: "Close panel" });
  act(() => { close.click(); close.click(); });
  await settled();
  expect(onClose).toHaveBeenCalledTimes(2);
  expect([isOpen("panel"), at()]).toEqual([false, "/here"]);
  await pressBack();
  expect(at()).toBe("/before");
});

test("Forward does not open it again, and the next Back still leaves the page", async () => {
  render(pages());
  await press("Open panel");
  await pressBack();
  await pressBack(1);
  expect([isOpen("panel"), at()]).toEqual([false, "/here"]);
  await pressBack();
  expect(at()).toBe("/before");
});

test("Forward after Back closed the top one leaves the one under it open", async () => {
  render(pages());
  await press("Open panel");
  await press("Open editor");
  await pressBack();
  await pressBack(1);
  expect([isOpen("panel"), isOpen("editor"), at()]).toEqual([true, false, "/here"]);
  await pressBack();
  expect([isOpen("panel"), at()]).toEqual([false, "/here"]);
  await pressBack();
  expect(at()).toBe("/before");
});

test("a link pressed inside it wins over the closing, and Back from there costs one press a page", async () => {
  render(pages());
  await press("Open panel");
  fireEvent.click(screen.getByRole("link", { name: "Go on from panel" }));
  await settled();
  expect(at()).toBe("/next");
  await pressBack();
  expect([isOpen("panel"), at()]).toEqual([false, "/here"]);
  await pressBack();
  expect(at()).toBe("/before");
});

test("one that takes another's place takes its entry too", async () => {
  render(pages());
  await press("Open panel");
  const entries = window.history.length;
  act(() => { screen.getByRole("button", { name: "Close panel" }).click(); screen.getByRole("button", { name: "Open editor" }).click(); });
  await settled();
  expect(window.history.length).toBe(entries);
  await pressBack();
  expect([isOpen("editor"), at()]).toEqual([false, "/here"]);
  await pressBack();
  expect(at()).toBe("/before");
});

test("closing never steps back over a page that is being loaded", async () => {
  const go = vi.spyOn(window.history, "go");
  render(pages({ onClose: leavingPage }));
  await press("Open panel");
  await press("Close panel");
  expect(go).not.toHaveBeenCalled();
  go.mockRestore();
});

test("the browser is told not to scroll when an entry goes, or it jumps to the section named in the address", async () => {
  delete window.history.scrollRestoration;
  render(pages());
  await press("Open panel");
  expect(window.history.scrollRestoration).toBe("manual");
});

test("a page opened in the moment an entry takes to go is opened again", async () => {
  const keys = ["before", "here", "panel"];
  const traverseTo = vi.fn();
  window.navigation = { entries: () => keys.map((key) => ({ key })), traverseTo };
  render(pages());
  await press("Open panel");
  const go = vi.spyOn(window.history, "go").mockImplementation((by) => {
    keys.push("next");
    History.prototype.go.call(window.history, by);
  });
  await press("Close panel");
  expect(traverseTo).toHaveBeenCalledWith("next");
  go.mockRestore();
  delete window.navigation;
});

test("an entry left by a reload is stepped over", async () => {
  // The page has just loaded on it: nothing is open and this file knows of no entry.
  window.history.pushState({ ...window.history.state, openLayer: Date.now() }, "");
  vi.resetModules();
  await import("./useBackToClose");
  await pressBack();
  expect(at()).toBe("/before");
});
