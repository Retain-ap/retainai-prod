import { render, screen } from "@testing-library/react";
import App from "./App";
import fs from "node:fs";
import vm from "node:vm";
import { vi } from "vitest";
import { WorkspaceBoundary } from "./App";

test("renders the RetainAI landing experience", () => {
  window.history.pushState({}, "", "/");
  render(<App />);
  expect(
    screen.getByRole("heading", { level: 1, name: /See which regulars are due for a visit/i })
  ).toBeInTheDocument();
  expect(screen.getAllByText(/start.*14-day trial/i).length).toBeGreaterThan(0);
});


test("installed workspace launches into the app", () => {
  expect(JSON.parse(fs.readFileSync("public/manifest.webmanifest","utf8")).start_url).toBe("/app");
});

test("offline navigation returns its own retry page even with empty caches", async () => {
  const listeners = {};
  const self = {addEventListener: (event, fn) => { listeners[event] = fn; }};
  const offline = vi.fn().mockRejectedValue(new Error("offline"));
  class Response { constructor(body) { this.body = body; } static error() { return {body:""}; } }
  vm.runInNewContext(fs.readFileSync("public/service-worker.js","utf8"), {
    self, URL, Response, fetch:offline, caches:{open:async () => ({match:async () => null})},
    setTimeout, clearTimeout, AbortController,
  });
  const respondWith = vi.fn();
  listeners.fetch({request:{method:"GET",url:"https://example.test/app",mode:"navigate"},respondWith});
  expect((await respondWith.mock.calls[0][0]).body).toContain("Try again");
  listeners.fetch({request:{method:"GET",url:"https://example.test/api/session"},respondWith});
  expect(respondWith).toHaveBeenCalledTimes(1);
});

test("an online navigation is fetched untouched, as browsers refuse to rebuild one", async () => {
  const listeners = {};
  const self = {addEventListener: (event, fn) => { listeners[event] = fn; }};
  const online = vi.fn().mockResolvedValue("page");
  vm.runInNewContext(fs.readFileSync("public/service-worker.js","utf8"), {
    self, URL, Response, fetch:online, caches:{}, setTimeout, clearTimeout,
  });
  const request = {method:"GET",url:"https://example.test/app",mode:"navigate"};
  const respondWith = vi.fn();
  listeners.fetch({request,respondWith});
  expect(await respondWith.mock.calls[0][0]).toBe("page");
  expect(online.mock.calls[0]).toEqual([request]);
});

test("render failures offer workspace reload", () => {
  function Broken() { throw new Error("chunk failed"); }
  const log = vi.spyOn(console,"error").mockImplementation(() => {});
  try {
    render(<WorkspaceBoundary><Broken /></WorkspaceBoundary>);
    expect(screen.getByRole("button",{name:"Reload"})).toBeInTheDocument();
  } finally { log.mockRestore(); }
});
