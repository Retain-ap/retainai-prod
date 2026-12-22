import { vi } from "vitest";
import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import QuickAddForm from "./QuickAddForm";
import pressBack from "./pressBack";

const leads = [
  { id: "mara", name: "Mara Sharma", email: "mara@example.com" },
  { id: "ana", name: "Ana Fictional", email: "ana@example.com" },
  { id: "ben", name: "Ben Fictional" },
];
const open = (props = {}) => {
  const onSave = vi.fn(async () => {});
  const onCancel = vi.fn();
  render(<QuickAddForm open day={new Date(2099, 0, 15, 12)} leads={leads} timeZone="America/Toronto" onSave={onSave} onCancel={onCancel} {...props} />);
  return { onSave, onCancel };
};
const pick = (typed, name) => {
  fireEvent.change(screen.getByRole("combobox", { name: "Client" }), { target: { value: typed } });
  fireEvent.click(screen.getByRole("option", { name }));
};

test("books the chosen day, and shows no field that would not be saved", async () => {
  const { onSave } = open();
  expect(screen.getByRole("dialog", { name: "Add booking" })).toBeInTheDocument();
  expect(screen.getByText("Thursday, January 15")).toBeInTheDocument();
  expect(screen.queryByLabelText("Day")).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Length")).not.toBeInTheDocument();
  pick("ben", /Ben Fictional/);
  expect(screen.getByText("Ben has no email address, so no confirmation is sent.")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Service"), { target: { value: "Cut" } });
  fireEvent.change(screen.getByLabelText("Time"), { target: { value: "14:15" } });
  fireEvent.click(screen.getByRole("button", { name: "Add booking" }));
  await waitFor(() => expect(onSave).toHaveBeenCalledWith({ leadId: "ben", title: "Cut", time: "14:15" }));
});

test("with day and length stored by the caller, both can be changed and are passed on", async () => {
  const { onSave } = open({ full: true });
  expect(screen.getByLabelText("Day")).toHaveValue("2099-01-15");
  pick("ana@", /Ana Fictional/);
  fireEvent.change(screen.getByLabelText("Service"), { target: { value: "Colour" } });
  fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2099-01-16" } });
  fireEvent.change(screen.getByLabelText("Time"), { target: { value: "09:00" } });
  fireEvent.change(screen.getByLabelText("Length"), { target: { value: "90" } });
  fireEvent.click(screen.getByRole("button", { name: "Add booking" }));
  await waitFor(() => expect(onSave).toHaveBeenCalledWith({ leadId: "ana", title: "Colour", time: "09:00", date: "2099-01-16", duration: 90 }));
});

test("a client whose name or phone was saved as a number can be chosen", () => {
  open({ leads: [...leads, { id: "p", phone: 4165550117 }, { id: "n", name: 1001 }] });
  pick("5550117", "4165550117");
  expect(screen.getByRole("combobox", { name: "Client" })).toHaveValue("4165550117");
});

test("the client list works from the keyboard and Escape closes it before the dialog", () => {
  const { onCancel } = open();
  const client = screen.getByRole("combobox", { name: "Client" });
  act(() => client.focus());
  fireEvent.change(client, { target: { value: "a" } });
  expect(client).toHaveAttribute("aria-expanded", "true");
  // Names that start with the letter come before names that only contain it.
  expect(screen.getAllByRole("option")[0]).toHaveTextContent("Ana Fictional");
  fireEvent.keyDown(client, { key: "Escape" });
  expect(client).toHaveAttribute("aria-expanded", "false");
  expect(onCancel).not.toHaveBeenCalled();
  // The list is in alphabetical order, whatever order the clients were added in.
  expect(screen.queryAllByRole("option")).toHaveLength(0);
  fireEvent.keyDown(client, { key: "ArrowDown" });
  fireEvent.keyDown(client, { key: "ArrowDown" });
  fireEvent.keyDown(client, { key: "Enter" });
  expect(client).toHaveValue("Ben Fictional");
  expect(client).toHaveAttribute("aria-expanded", "false");
});

test("says what is missing and why a save failed, and keeps what was written", async () => {
  const { onSave } = open({ onSave: vi.fn(async () => { throw new Error("That time is not valid."); }) });
  fireEvent.click(screen.getByRole("button", { name: "Add booking" }));
  expect(screen.getByText("Choose a client from the list.")).toBeInTheDocument();
  expect(screen.getByText("Write what the visit is for.")).toBeInTheDocument();
  expect(onSave).not.toHaveBeenCalled();
  pick("ana", /Ana Fictional/);
  expect(screen.queryByText("Choose a client from the list.")).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Service"), { target: { value: "Cut" } });
  fireEvent.click(screen.getByRole("button", { name: "Add booking" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("That time is not valid.");
  expect(screen.getByLabelText("Service")).toHaveValue("Cut");
  expect(screen.getByRole("button", { name: "Add booking" })).toBeEnabled();
});

test("Escape while it saves neither closes it nor takes the keyboard from the button", async () => {
  let refuse;
  const { onCancel } = open({ onSave: vi.fn(() => new Promise((_resolve, reject) => { refuse = () => reject(new Error("That time is not valid.")); })) });
  pick("ana", /Ana Fictional/);
  fireEvent.change(screen.getByLabelText("Service"), { target: { value: "Cut" } });
  const save = screen.getByRole("button", { name: "Add booking" });
  save.focus();
  fireEvent.click(save);
  fireEvent.keyDown(save, { key: "Escape" });
  expect(save).toHaveFocus();
  await act(async () => refuse());
  expect(await screen.findByRole("alert")).toHaveTextContent("That time is not valid.");
  expect(onCancel).not.toHaveBeenCalled();
  fireEvent.keyDown(save, { key: "Escape" });
  expect(onCancel).toHaveBeenCalledTimes(1);
});

test("Back closes it and nothing is booked", async () => {
  const { onSave, onCancel } = open();
  await pressBack();
  expect(onCancel).toHaveBeenCalled();
  expect(onSave).not.toHaveBeenCalled();
});
