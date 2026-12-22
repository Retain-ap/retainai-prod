import { vi } from "vitest";
import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import ImportSourceChooser from "./ImportSourceChooser";
import { SOURCES } from "./contactImportSources";
import pressBack from "./pressBack";

test("offers every source with what it needs, and says importing sends and records nothing", () => {
  const select = vi.fn();
  render(<ImportSourceChooser open onClose={vi.fn()} onSelect={select} />);
  const dialog = screen.getByRole("dialog", { name: "Where are your contacts?" });
  expect(within(dialog).getByText("Importing never sends a message or records marketing consent.")).toBeInTheDocument();
  for (const source of SOURCES) {
    expect(within(dialog).getByRole("button", { name: source.label })).toHaveAccessibleDescription(source.detail);
  }
  expect(within(screen.getByRole("region", { name: "CRMs" })).getAllByRole("button")).toHaveLength(4);
  fireEvent.click(within(dialog).getByRole("button", { name: "Pipedrive" }));
  expect(select).toHaveBeenCalledWith("pipedrive");
});

test("closes with its button and with Escape", () => {
  const close = vi.fn();
  render(<ImportSourceChooser open onClose={close} onSelect={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Close import source chooser" }));
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(close).toHaveBeenCalledTimes(2);
});

test("every source explains how to get its file in sentences", () => {
  for (const source of SOURCES) {
    expect(source.ways.length).toBeGreaterThan(0);
    for (const way of source.ways) expect(way.steps).toMatch(/\.$/);
  }
});

test("closes with Back", async () => {
  const close = vi.fn();
  render(<ImportSourceChooser open onClose={close} onSelect={vi.fn()} />);
  await pressBack();
  expect(close).toHaveBeenCalled();
});
