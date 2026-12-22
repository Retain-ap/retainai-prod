import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import SignOutGate from "./SignOutGate";

afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); });

test("signing out says so, and warns only when the server can't confirm it", async () => {
  localStorage.setItem("retainai:sign-out-pending", "1");
  let finish;
  vi.stubGlobal("fetch", vi.fn(() => new Promise(resolve => { finish = resolve; })));
  render(<SignOutGate><p>Login form</p></SignOutGate>);
  expect(screen.getByRole("status")).toHaveTextContent("Signing you out");
  expect(screen.queryByText("Signed out on this device")).toBeNull();
  finish({ ok: false });
  expect(await screen.findByRole("alert")).toHaveTextContent("Signed out on this device");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  finish({ ok: true });
  expect(await screen.findByText("Login form")).toBeInTheDocument();
});
