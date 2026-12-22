import { vi } from "vitest";
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import Tags from "./Tags";

test("each tag is a switch that says whether it is on", () => {
  const change = vi.fn();
  render(<Tags tags={["VIP", "New"]} selected={["VIP"]} onChange={change} />);
  expect(screen.getByRole("button", { name: "VIP" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: "New" })).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(screen.getByRole("button", { name: "New" }));
  expect(change).toHaveBeenLastCalledWith(["VIP", "New"]);
  fireEvent.click(screen.getByRole("button", { name: "VIP" }));
  expect(change).toHaveBeenLastCalledWith([]);
});

test("a new tag is added with Enter, and a known one is not written twice", () => {
  const change = vi.fn();
  render(<Tags tags={["VIP"]} selected={["Regular"]} onChange={change} />);
  // A tag the client has is shown even when the workspace's list lacks it.
  expect(screen.getByRole("button", { name: "Regular" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: "New tag" }));
  fireEvent.change(screen.getByLabelText("New tag"), { target: { value: " vip " } });
  fireEvent.keyDown(screen.getByLabelText("New tag"), { key: "Enter" });
  expect(change).toHaveBeenLastCalledWith(["Regular", "VIP"]);
});

test("Escape leaves the new tag field without adding or closing what it is in", () => {
  const change = vi.fn();
  const outside = vi.fn();
  render(<div role="presentation" onKeyDown={outside}><Tags tags={[]} selected={[]} onChange={change} /></div>);
  fireEvent.click(screen.getByRole("button", { name: "New tag" }));
  fireEvent.change(screen.getByLabelText("New tag"), { target: { value: "Maybe" } });
  fireEvent.keyDown(screen.getByLabelText("New tag"), { key: "Escape" });
  expect(screen.queryByLabelText("New tag")).not.toBeInTheDocument();
  expect(change).not.toHaveBeenCalled();
  expect(outside).not.toHaveBeenCalled();
});
