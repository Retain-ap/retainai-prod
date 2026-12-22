import { vi } from "vitest";
import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import Sidebar from "./Sidebar";

const user = { name: "Riley Marsh", email: "riley@example.test", business: "Northside Hair", role: "owner" };
beforeEach(() => { window.matchMedia = vi.fn(() => ({ matches: false })); });
afterEach(() => { delete window.matchMedia; });

const open = () => {
  render(<><Sidebar user={user} section="settings" setSection={vi.fn()} setCollapsed={vi.fn()} onLogout={vi.fn()} /><button type="button">On the page</button></>);
  const account = screen.getByRole("button", { name: /Account menu/ });
  fireEvent.click(account);
  return account;
};

test("the account menu takes the keyboard when it opens, without offering Log out first", () => {
  const account = open();
  expect(screen.getByRole("dialog", { name: "Account" })).toHaveFocus();
  fireEvent.keyDown(screen.getByRole("dialog", { name: "Account" }), { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(account).toHaveFocus();
});

test("the account menu closes once the keyboard has left it, not before", () => {
  open();
  act(() => screen.getByRole("button", { name: "Log out" }).focus());
  expect(screen.getByRole("dialog", { name: "Account" })).toBeInTheDocument();
  act(() => screen.getByRole("button", { name: "On the page" }).focus());
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("controls can be spoken by the words they show", () => {
  open();
  expect(screen.getByRole("button", { name: /^Quick search/ })).toHaveTextContent("Quick search");
  expect(screen.getByRole("button", { name: /Riley Marsh.*Account menu/ })).toBeInTheDocument();
});
