import { vi } from "vitest";
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import TwoFactorSettings from "./TwoFactorSettings";

let enabled;
beforeEach(() => {
  enabled = false;
  global.fetch = vi.fn(async (url, options = {}) => {
    const answer = (body, ok = true) => ({ ok, json: async () => body });
    if (url.endsWith("/status")) return answer({ enabled, backupCodesRemaining: 10, required: false });
    if (url.endsWith("/setup")) return answer({ secret: "SETUPKEY", uri: "otpauth://totp/RetainAI:owner?secret=SETUPKEY" });
    if (JSON.parse(options.body).code !== "123456") return answer({ error: "That verification code is not valid." }, false);
    enabled = url.endsWith("/confirm");
    return answer(enabled ? { enabled, backupCodes: ["AAAA-1111", "BBBB-2222"] } : { enabled });
  });
});

test("turning it on takes a code from the app and hands over the recovery codes", async () => {
  render(<TwoFactorSettings />);
  expect(await screen.findByText("Off")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Set up two-step sign-in" }));
  const code = await screen.findByLabelText("Six-digit code from the app");
  await waitFor(() => expect(code).toHaveFocus());
  expect(screen.getByText("SETUPKEY")).toBeInTheDocument();
  fireEvent.change(code, { target: { value: "000000" } });
  fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("not valid");
  fireEvent.change(code, { target: { value: "123456" } });
  fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
  expect(await screen.findByText("Two-step sign-in is on.")).toHaveAttribute("role", "status");
  expect(screen.getByText("AAAA-1111")).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole("group", { name: "Recovery codes" })).toHaveFocus());
  expect(await screen.findByText("On, with 10 recovery codes left")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "I saved them" }));
  expect(screen.queryByText("AAAA-1111")).toBeNull();
  await waitFor(() => expect(screen.getByRole("button", { name: "Turn off two-step sign-in" })).toHaveFocus());
});

test("turning it off takes a code too, so one press changes nothing", async () => {
  enabled = true;
  render(<TwoFactorSettings />);
  fireEvent.click(await screen.findByRole("button", { name: "Turn off two-step sign-in" }));
  expect(global.fetch.mock.calls.some(([url]) => url.endsWith("/disable"))).toBe(false);
  fireEvent.change(screen.getByLabelText("Code from your app, or a recovery code"), { target: { value: "123456" } });
  fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
  expect(await screen.findByText("Two-step sign-in is off.")).toBeInTheDocument();
  expect(await screen.findByText("Off")).toBeInTheDocument();
});
