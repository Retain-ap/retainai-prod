/* eslint-disable testing-library/no-node-access, testing-library/no-container --
   the marks are decoration without a role, and where they sit is what is tested */
import { vi } from "vitest";
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import VisitLine, { VisitAxis, VisitRow, VisitRuler, firstVisit } from "./VisitLine";

const TODAY = "2026-12-22";
const late = {
  visitDates: ["2026-08-09", "2026-09-20", "2026-11-01"], completedVisits: 3, intervalDays: 42, basis: "personal",
  dueDate: "2026-12-13", daysUntilDue: -9, bookedFor: "", contactedRecently: false, contactedOn: "",
};
const at = (node) => Number(node.style.getPropertyValue("--n"));

test("every visit and the late stretch sit at their true distance from today", () => {
  const { container } = render(<VisitLine item={late} today={TODAY} />);
  expect([...container.querySelectorAll(".vl-visit")].map(at)).toEqual([-135, -93, -51]);
  const bar = container.querySelector(".vl-bar");
  expect(at(bar)).toBe(-9);
  expect(bar.style.getPropertyValue("--w")).toBe("9");
  expect(container.querySelector(".vl-ring.is-late")).not.toBeNull();
  expect(screen.getByText("9 days late")).toBeVisible();
});

test("the drawing is hidden from screen readers and said in a sentence instead", () => {
  const { container } = render(<VisitLine item={late} today={TODAY} />);
  expect(container.querySelector(".vl-marks")).toHaveAttribute("aria-hidden", "true");
  expect(screen.getByText("3 completed visits, most recently Aug 9, Sep 20, Nov 1. Expected Dec 13.")).toBeInTheDocument();
});

test("a booking replaces the late stretch, a completed one is ticked", () => {
  const { container, rerender } = render(<VisitLine item={{ ...late, bookedFor: "2026-12-29" }} today={TODAY} />);
  expect(container.querySelector(".vl-bar")).toBeNull();
  expect(at(container.querySelector(".vl-booked"))).toBe(7);
  expect(screen.getByText("Booked Dec 29")).toBeInTheDocument();
  rerender(<VisitLine state="done" today={TODAY} item={{ ...late, visitDates: [...late.visitDates, TODAY], dueDate: "2027-02-02", daysUntilDue: 42 }} />);
  expect(at(container.querySelector(".vl-tick"))).toBe(0);
  expect(container.querySelector(".vl-bar")).toBeNull();
});

test("a date too far ahead to draw is said in words", () => {
  const { container } = render(<VisitLine item={{ ...late, dueDate: "2027-02-02", daysUntilDue: 42 }} today={TODAY} />);
  expect(container.querySelector(".vl")).toHaveClass("is-far");
  expect(screen.getByText("Due Feb 2")).toBeInTheDocument();
});

test("dates close together are not written over each other", () => {
  const { container } = render(<VisitLine dates="always" item={{ ...late, visitDates: ["2026-10-25", "2026-11-01", "2026-11-08"] }} today={TODAY} />);
  expect([...container.querySelectorAll(".vl-date")].map((node) => node.textContent)).toEqual(["Dec 13", "Nov 8"]);
});

test("a client without visits gets words, not an empty drawing", () => {
  const { container, rerender } = render(<VisitLine item={null} today={TODAY} />);
  expect(container.querySelector(".vl-marks")).toBeNull();
  expect(screen.getByText("No visits recorded")).toBeInTheDocument();
  rerender(<VisitLine item={firstVisit(TODAY)} today={TODAY} />);
  expect(screen.getByText("Booked today")).toBeInTheDocument();
  expect(container.querySelector(".ui-sr")).toHaveTextContent("No completed visits yet. Booked for Dec 22.");
});

test("a row opens the client from its name and keeps its own buttons separate", () => {
  const open = vi.fn();
  const send = vi.fn();
  render(<VisitAxis today={TODAY}><ul><VisitRow id="c-1" name="Maya" detail="usually every 42 days" item={late} today={TODAY} onOpen={open} actions={<button type="button" onClick={send}>Draft follow-up</button>} /></ul></VisitAxis>);
  fireEvent.click(screen.getByRole("button", { name: "Draft follow-up" }));
  expect(send).toHaveBeenCalledTimes(1);
  expect(open).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Maya" }));
  expect(open).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("listitem")).toHaveAttribute("data-state", "late");
});

test("the row to start with has its dates written out; the others wait for a hover", () => {
  const { container } = render(<ul><VisitRow id="a" name="Lily" item={late} today={TODAY} lead /><VisitRow id="b" name="Theo" item={late} today={TODAY} /></ul>);
  const [first, second] = container.querySelectorAll(".va-row");
  expect(first).toHaveClass("is-lead");
  expect(first.querySelector(".vl")).toHaveClass("has-dates");
  expect(second).not.toHaveClass("is-lead");
  expect(second.querySelector(".vl")).not.toHaveClass("has-dates");
});

test("the ruler puts each month at its first day, across the new year", () => {
  const { container } = render(<VisitRuler today={TODAY} />);
  const months = Object.fromEntries([...container.querySelectorAll(".va-month")].map((node) => [node.textContent, at(node)]));
  expect(months).toMatchObject({ Dec: -21, Jan: 10, Feb: 41, Jun: -204 });
  expect(container.querySelector(".va-ruler")).toHaveAttribute("aria-hidden", "true");
  expect(render(<VisitRuler today="" />).container.querySelectorAll(".va-month")).toHaveLength(0);
});
