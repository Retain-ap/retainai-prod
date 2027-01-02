import { vi } from "vitest";
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import Tags from "./Tags";

test("tags are buttons that say whether they are chosen and never submit the form", () => {
  const onChange = vi.fn(), onSubmit = vi.fn((event) => event.preventDefault());
  render(<form onSubmit={onSubmit}><Tags tags={["VIP", "New"]} selected={["New"]} onChange={onChange} /></form>);
  const vip = screen.getByRole("button", { name: "VIP" });
  expect(vip).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByRole("button", { name: "New" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(vip);
  expect(onChange).toHaveBeenLastCalledWith(["New", "VIP"]);
  fireEvent.click(screen.getByRole("button", { name: "New" }));
  expect(onChange).toHaveBeenLastCalledWith([]);
  expect(onSubmit).not.toHaveBeenCalled();
});
