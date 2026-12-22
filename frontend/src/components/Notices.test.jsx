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
  await pass(200);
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
  expect(screen.getByRole("button", { name: "Undoing" })).toBeDisabled();
  fireEvent.click(button);
  expect(undo).toHaveBeenCalledTimes(1);
  await act(async () => finish());
  expect(screen.queryByRole("button")).toBeNull();
});

test("a failed undo says why", async () => {
  open();
  show("Lily marked as contacted.", { undo: async () => { throw new Error("Lily was contacted again since."); } });
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await pass(0);
  expect(screen.getByRole("status")).toHaveTextContent("Lily was contacted again since.");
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
