import React from "react";
import { act, render, screen } from "@testing-library/react";
import { MarketingNav } from "./MarketingFrame";
import pressBack from "./pressBack";

test("Back closes the phone's menu, and only then leaves the page", async () => {
  window.history.pushState({}, "", "/before");
  window.history.pushState({}, "", "/about");
  render(<MarketingNav />);
  const menu = screen.getByRole("group", { name: "Site sections" });
  await act(async () => {
    menu.open = true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  await pressBack();
  expect(menu).not.toHaveAttribute("open");
  expect(window.location.pathname).toBe("/about");
  await pressBack();
  expect(window.location.pathname).toBe("/before");
});
