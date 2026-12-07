import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { vi } from "vitest";
import LostRevenueScan from "./LostRevenueScan";

test("the sample scan shows lapsed regulars, their yearly value and a trial CTA, without any network call", () => {
  const originalFetch = window.fetch;
  const fetchSpy = vi.fn();
  window.fetch = fetchSpy;
  render(<LostRevenueScan />);
  expect(screen.getByText(/Your file never leaves this browser/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /Start your 14-day trial/ })).toHaveAttribute("href", "/signup");
  fireEvent.click(screen.getByRole("button", { name: "Try it with sample data" }));
  expect(screen.getByRole("heading", { name: "3. Your scan" })).toBeInTheDocument();
  const headline = screen.getAllByRole("article").find((tile) => tile.textContent.startsWith("Revenue at risk each year"));
  expect(headline).toHaveTextContent(/each year\$[\d,]+if these regulars/);
  const rows = within(screen.getByRole("table")).getAllByRole("row");
  expect(rows.length).toBeGreaterThan(3);
  expect(screen.getByRole("button", { name: /Download win-back list/ })).toBeInTheDocument();
  // No business totals in the URL; the two headline counts stay in this tab's
  // sessionStorage for the signup recap, and no names, emails or phones.
  const trial = screen.getByRole("link", { name: /Start your 14-day trial/ });
  expect(trial.getAttribute("href")).toBe("/signup?from=scan");
  sessionStorage.clear();
  fireEvent.click(trial);
  const saved = JSON.parse(sessionStorage.getItem("retainai.scanRecap"));
  expect(saved).toEqual({ lapsed: expect.any(Number), value: expect.any(Number) });
  expect(Object.keys(saved)).toEqual(["lapsed", "value"]);
  sessionStorage.clear();
  expect(screen.getByText(/a year is walking out the door/)).toBeInTheDocument();
  expect(fetchSpy).not.toHaveBeenCalled();
  window.fetch = originalFetch;
});

test("a one-row customer export describes a single lapsed regular", async () => {
  const lastVisit = new Date();
  lastVisit.setDate(lastVisit.getDate() - 120);
  const csv = "Client,Last visit,Visit count,Total spend\n" +
    `Fictional client,${lastVisit.toISOString().slice(0, 10)},3,225`;
  const file = new File([csv], "one-client.csv", { type: "text/csv" });

  render(<LostRevenueScan />);
  fireEvent.change(screen.getByLabelText("Choose a bookings or customer CSV file"), { target: { files: [file] } });
  await screen.findByRole("heading", { name: "3. Your scan" });
  expect(screen.getByText(/one-client\.csv:/)).toHaveTextContent("one-client.csv: 1 row.");
  expect(screen.getByText("of 1 client in this file")).toBeVisible();
  expect(screen.getByText("Regular who stopped returning")).toBeVisible();
  expect(screen.getByText("if this regular doesn’t come back")).toBeVisible();
  expect(screen.getByRole("link", { name: /Start your 14-day trial/ })).toHaveAttribute("href", "/signup?from=scan");
});

test("lets the owner fix a column the scan could not find", () => {
  render(<LostRevenueScan />);
  const input = screen.getByLabelText("Choose a bookings or customer CSV file");
  const file = new File(["Who,When\nAna,2026-01-01\nAna,2026-02-01\nAna,2026-03-01\n"], "export.csv", { type: "text/csv" });
  fireEvent.change(input, { target: { files: [file] } });
  return screen.findByText(/couldn't find a visit date/).then(() => {
    fireEvent.change(screen.getByLabelText("Visit date"), { target: { value: "When" } });
    fireEvent.change(screen.getByLabelText("Client name"), { target: { value: "Who" } });
    expect(screen.getByRole("table")).toHaveTextContent("Ana");
  });
});
