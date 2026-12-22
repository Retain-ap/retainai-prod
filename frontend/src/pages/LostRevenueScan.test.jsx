import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { vi } from "vitest";
import LostRevenueScan from "./LostRevenueScan";

const fileInput = () => screen.getByLabelText("Choose a bookings or customer CSV file");
const winBackList = () => screen.getByRole("list", { name: "Who to win back first" });
const daysAgo = (days) => {
  const day = new Date();
  day.setDate(day.getDate() - days);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
};
const csvFile = (lines, name) => new File([lines.join("\n")], name, { type: "text/csv" });

test("the sample scan shows lapsed regulars, their yearly value and a trial CTA, without any network call", () => {
  const originalFetch = window.fetch;
  const fetchSpy = vi.fn();
  window.fetch = fetchSpy;
  render(<LostRevenueScan />);
  expect(screen.getByText(/Your file never leaves this browser/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /Start your 14-day trial/ })).toHaveAttribute("href", "/signup");
  fireEvent.click(screen.getByRole("button", { name: "See a sample scan" }));
  expect(screen.getByRole("heading", { name: "Sample salon results" })).toHaveFocus();
  expect(screen.getByText(/^C\$20 a month after the trial\./)).toBeInTheDocument();
  const headline = screen.getAllByRole("article").find((tile) => tile.textContent.startsWith("Revenue at risk each year"));
  expect(headline).toHaveTextContent(/each year\$[\d,]+if these regulars/);
  const rows = within(winBackList()).getAllByRole("listitem");
  expect(rows.length).toBeGreaterThan(3);
  expect(rows[0]).toHaveTextContent(/\d+ days late/);
  expect(rows[0]).toHaveTextContent(/\$[\d,]+ a year/);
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
  await screen.findByRole("heading", { name: "Your scan" });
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
  expect(screen.queryByRole("heading", { name: "Your scan" })).not.toBeInTheDocument();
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
    expect(winBackList()).toHaveTextContent("Ana");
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
  expect(screen.queryByRole("heading", { name: "Your scan" })).not.toBeInTheDocument();
  const chooseCount = (value) => fireEvent.change(screen.getByLabelText("Visit count"), { target: { value } });
  chooseCount("Bad count");
  expect(screen.getByRole("alert")).toHaveTextContent("No clients had a usable visit count");
  chooseCount("Times seen");
  expect(screen.getByText(/1 row was left out/)).toHaveTextContent("These totals cover 1 client with a usable count.");
  expect(winBackList()).toHaveTextContent("Fictional regular");
  expect(screen.queryByText("Fictional unknown")).not.toBeInTheDocument();
  expect(screen.getByText(/Check upcoming bookings/)).toBeVisible();
  expect(screen.getByRole("link", { name: "Start free trial" })).toHaveAttribute("href", "/signup?from=scan");
  chooseCount("");
  expect(screen.queryByRole("list", { name: "Who to win back first" })).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Start free trial" })).toHaveAttribute("href", "/signup");
});

test("before a file is chosen, an example result is drawn from the sample salon", () => {
  render(<LostRevenueScan />);
  const example = screen.getByRole("figure", { name: /Example result from a sample salon/ });
  expect(example).toHaveTextContent(/\$[\d,]+ in revenue at risk each year/);
  const rows = within(example).getAllByRole("listitem");
  expect(rows).toHaveLength(3);
  rows.forEach((row) => expect(row).toHaveTextContent(/\d+ days late/));
});

test("the owner's own file takes them to the answer, and a later change on the page leaves them where they are", async () => {
  const scrolled = vi.fn();
  const original = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = scrolled;
  try {
    render(<LostRevenueScan />);
    fireEvent.change(fileInput(), { target: { files: [csvFile([
      "Client,Date,Price", `Fictional regular,${daysAgo(148)},60`, `Fictional regular,${daysAgo(120)},60`, `Fictional regular,${daysAgo(92)},60`,
    ], "bookings.csv")] } });
    const heading = await screen.findByRole("heading", { name: "Your scan" });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(scrolled).toHaveBeenCalledTimes(1);
    expect(scrolled.mock.contexts[0]).toBe(heading);
    // Usually every 28 days and last seen 92 days ago: expected 64 days ago.
    expect(winBackList()).toHaveTextContent("64 days late");

    const price = screen.getByLabelText("Price");
    price.focus();
    fireEvent.change(price, { target: { value: "" } });
    expect(price).toHaveFocus();
    expect(scrolled).toHaveBeenCalledTimes(1);
  } finally {
    Element.prototype.scrollIntoView = original;
  }
});

test("dates that could be read two ways are asked about above the totals, and the answer updates them", async () => {
  render(<LostRevenueScan />);
  // Day first: 5 January, 5 February and 5 March. Month first: May 1, 2 and 3, one visit.
  const lines = ["Client,Date,Price", "Ana,05/01/2025,80", "Ana,05/02/2025,80", "Ana,05/03/2025,80"];
  fireEvent.change(fileInput(), { target: { files: [csvFile(lines, "bookings.csv")] } });
  await screen.findByRole("heading", { name: "Your scan" });
  const order = screen.getByRole("combobox", { name: /^Dates like 03\/05 mean/ });
  expect(order).toHaveValue("mdy");
  expect(order).toHaveAccessibleDescription("The scan reads your dates month first.");
  expect(order).toBeVisible(); // not folded away with the columns
  const good = screen.getByText(/No regulars have slipped/);
  expect(order.compareDocumentPosition(good) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.change(order, { target: { value: "dmy" } });
  expect(order).toHaveAccessibleDescription("The scan reads your dates day first.");
  expect(winBackList()).toHaveTextContent("Ana");
  expect(screen.getAllByRole("combobox", { name: /^Dates like/ })).toHaveLength(1);
});

test("dates that can be read only one way are not asked about", async () => {
  render(<LostRevenueScan />);
  const lines = ["Client,Date,Price", "Ana,05/01/2025,80", "Ana,05/02/2025,80", "Ana,25/03/2025,80"];
  fireEvent.change(fileInput(), { target: { files: [csvFile(lines, "bookings.csv")] } });
  await screen.findByRole("heading", { name: "Your scan" });
  expect(winBackList()).toHaveTextContent("Ana");
  expect(screen.queryByText(/Dates like/)).not.toBeInTheDocument();
});

test("a file with a column missing takes the owner to the columns, already open", async () => {
  render(<LostRevenueScan />);
  fireEvent.change(fileInput(), { target: { files: [csvFile(["Who,When", `Ana,${daysAgo(90)}`], "export.csv")] } });
  const heading = await screen.findByRole("heading", { name: "Check the columns" });
  await waitFor(() => expect(heading).toHaveFocus());
  expect(screen.getByLabelText("Visit date")).toBeVisible();
  expect(screen.getByRole("button", { name: "Choose another file" })).toBeInTheDocument();
});

test("a file that cannot be read says why and returns to the button", async () => {
  render(<LostRevenueScan />);
  fireEvent.change(fileInput(), { target: { files: [new File(["x"], "photo.png")] } });
  expect(await screen.findByRole("alert")).toHaveTextContent("Choose a CSV file");
  await waitFor(() => expect(screen.getByRole("button", { name: "Choose a CSV file" })).toHaveFocus());
});

test("a file dropped anywhere on the page is scanned, and other drags are left alone", async () => {
  render(<LostRevenueScan />);
  const page = screen.getByRole("main");
  expect(fireEvent.dragOver(page, { dataTransfer: { types: ["text/uri-list"] } })).toBe(true);
  const dataTransfer = { types: ["Files"], files: [csvFile(["Client,Date", `Ana,${daysAgo(150)}`, `Ana,${daysAgo(120)}`], "dropped.csv")] };
  expect(fireEvent.dragOver(page, { dataTransfer })).toBe(false);
  expect(fireEvent.drop(page, { dataTransfer })).toBe(false);
  expect(screen.getByRole("status")).toHaveTextContent("Reading dropped.csv");
  const heading = await screen.findByRole("heading", { name: "Your scan" });
  await waitFor(() => expect(heading).toHaveFocus());
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
  expect(winBackList()).toHaveTextContent("Ana");
});

test("when nobody has lapsed the page says so, without a $0 headline or a list to import", async () => {
  render(<LostRevenueScan />);
  fireEvent.change(fileInput(), { target: { files: [csvFile(["Client,Date", `Ana,${daysAgo(40)}`, `Ana,${daysAgo(10)}`], "steady.csv")] } });
  expect(await screen.findByText("No regulars have slipped past their usual rhythm. Nice work.")).toBeVisible();
  expect(screen.getByText("1 client is on rhythm.")).toBeVisible();
  expect(screen.queryByRole("article")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Download/ })).not.toBeInTheDocument();
  expect(screen.queryByText(/Import your win-back list/)).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Start your 14-day trial" })).toHaveAttribute("href", "/signup");
});
