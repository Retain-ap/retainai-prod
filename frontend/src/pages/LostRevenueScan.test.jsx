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
  fireEvent.click(screen.getByRole("button", { name: "See a sample scan" }));
  expect(screen.getByRole("heading", { name: "Sample salon results" })).toHaveFocus();
  const headline = screen.getAllByRole("article").find((tile) => tile.textContent.startsWith("Revenue at risk each year"));
  expect(headline).toHaveTextContent(/each year\$[\d,]+if these regulars/);
  const rows = within(screen.getByRole("table")).getAllByRole("row");
  expect(rows.length).toBeGreaterThan(3);
  expect(screen.getByRole("button", { name: /Download win-back list/ })).toBeInTheDocument();
  for (const trial of screen.getAllByRole("link", { name: /Start (free|your 14-day) trial/ })) {
    sessionStorage.setItem("retainai.scanRecap", JSON.stringify({ lapsed: 3, value: 1000 }));
    expect(trial).toHaveAttribute("href", "/signup?from=sample");
    fireEvent.click(trial);
    expect(sessionStorage.getItem("retainai.scanRecap")).toBeNull();
  }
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
  for (const trial of screen.getAllByRole("link", { name: /Start (free|your 14-day) trial/ })) {
    expect(trial).toHaveAttribute("href", "/signup?from=scan");
    fireEvent.click(trial);
    expect(JSON.parse(sessionStorage.getItem("retainai.scanRecap"))).toEqual({ lapsed: 1, value: expect.any(Number) });
    sessionStorage.clear();
  }
  fireEvent.change(screen.getByLabelText("Choose a bookings or customer CSV file"), {
    target: { files: [new File(["invalid"], "unsupported.pdf")] },
  });
  expect(await screen.findByRole("alert")).toHaveTextContent("Choose a CSV file");
  expect(screen.queryByRole("heading", { name: "3. Your scan" })).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Start free trial" })).toHaveAttribute("href", "/signup");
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

test("a customer list can recover from missing or invalid visit counts without reporting false totals", async () => {
  const day = new Date();
  day.setDate(day.getDate() - 140);
  const date = day.toISOString().slice(0, 10);
  const file = new File([[
    "Client,Last visit,Times seen,Bad count,Total spend",
    `Fictional regular,${date},4,unknown,240`,
    `Fictional unknown,${date},,unknown,1200`,
  ].join("\n")], "customers.csv", { type: "text/csv" });
  render(<LostRevenueScan />);
  fireEvent.change(screen.getByLabelText("Choose a bookings or customer CSV file"), { target: { files: [file] } });
  expect(await screen.findByRole("alert")).toHaveTextContent("Choose the Visit count column");
  expect(screen.queryByRole("heading", { name: "3. Your scan" })).not.toBeInTheDocument();
  const chooseCount = (value) => fireEvent.change(screen.getByLabelText("Visit count"), { target: { value } });
  chooseCount("Bad count");
  expect(screen.getByRole("alert")).toHaveTextContent("No clients had a usable visit count");
  chooseCount("Times seen");
  expect(screen.getByText(/1 row was left out/)).toHaveTextContent("These totals cover 1 client with a usable count.");
  expect(screen.getByRole("table")).toHaveTextContent("Fictional regular");
  expect(screen.queryByText("Fictional unknown")).not.toBeInTheDocument();
  expect(screen.getByText(/Check upcoming bookings/)).toBeVisible();
  expect(screen.getByRole("link", { name: "Start free trial" })).toHaveAttribute("href", "/signup?from=scan");
  chooseCount("");
  expect(screen.queryByRole("table")).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Start free trial" })).toHaveAttribute("href", "/signup");
});
