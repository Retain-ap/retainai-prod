import { vi } from "vitest";
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import LeadModal from "./LeadModal";
import pressBack from "./pressBack";

const client = { id: "c1", name: "Kim Example", email: "kim@example.test", phone: "", tags: ["VIP"], updates: [{ id: "n1", type: "note", text: "Likes mornings", date: "2026-11-01T12:00:00Z" }] };

afterEach(() => vi.restoreAllMocks());

test("a new client is saved with the note and tags that were entered", () => {
  const save = vi.fn();
  render(<LeadModal tags={["VIP", "New"]} onSave={save} onClose={vi.fn()} />);
  expect(screen.getByRole("dialog", { name: "Add client" })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Kim Example" } });
  fireEvent.change(screen.getByLabelText("Phone number"), { target: { value: "416 555 0100" } });
  fireEvent.change(screen.getByLabelText("Add a note (optional)"), { target: { value: " Met at the market " } });
  fireEvent.click(screen.getByRole("button", { name: "VIP" }));
  fireEvent.click(screen.getByRole("button", { name: "Add client" }));
  expect(save).toHaveBeenCalledWith(expect.objectContaining({
    name: "Kim Example", phone: "416 555 0100", tags: ["VIP"], createdAt: expect.any(String),
    updates: [expect.objectContaining({ type: "note", text: "Met at the market" })],
  }));
});

test("saving an edit without a note keeps the earlier notes as they were", () => {
  const save = vi.fn();
  render(<LeadModal lead={client} tags={[]} onSave={save} onClose={vi.fn()} />);
  expect(screen.getByRole("dialog", { name: "Edit client" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ id: "c1", tags: ["VIP"], updates: client.updates }));
  expect(save.mock.calls[0][0]).not.toHaveProperty("createdAt");
});

test("Escape asks before throwing away what was typed, and closes at once when nothing was", () => {
  const close = vi.fn();
  const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
  render(<LeadModal lead={client} tags={[]} onSave={vi.fn()} onClose={close} />);
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "other@example.test" } });
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(ask).toHaveBeenCalledWith("Close without saving your changes?");
  expect(close).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Email")).toHaveValue("other@example.test");
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: client.email } });
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(ask).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
});

test("told to stay after Escape, the form gives the keyboard back to the field in use", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(false);
  render(<LeadModal lead={client} tags={[]} onSave={vi.fn()} onClose={vi.fn()} />);
  await waitFor(() => expect(screen.getByLabelText("Name")).toHaveFocus());
  const email = screen.getByLabelText("Email");
  email.focus();
  fireEvent.change(email, { target: { value: "other@example.test" } });
  fireEvent.keyDown(email, { key: "Escape" });
  await waitFor(() => expect(email).toHaveFocus());
});

test("the cross asks too, and Cancel means it", () => {
  const close = vi.fn();
  const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
  render(<LeadModal lead={client} tags={[]} onSave={vi.fn()} onClose={close} />);
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Kim E." } });
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(ask).toHaveBeenCalledTimes(1);
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(ask).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
});

test("Enter pressed twice saves once", () => {
  const save = vi.fn();
  const form = (open) => <LeadModal open={open} lead={client} tags={[]} onSave={save} onClose={vi.fn()} />;
  const { rerender } = render(form(true));
  const button = screen.getByRole("button", { name: "Save changes" });
  fireEvent.click(button);
  rerender(form(false));
  // Still here: the form is on its way out.
  expect(button).toBeInTheDocument();
  fireEvent.click(button);
  expect(save).toHaveBeenCalledTimes(1);
});

test("Back asks before throwing away what was typed, and leaves the form as it was when told to stay", async () => {
  const close = vi.fn();
  const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
  render(<LeadModal lead={client} tags={[]} onSave={vi.fn()} onClose={close} />);
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "other@example.test" } });
  await pressBack();
  expect(ask).toHaveBeenCalledWith("Close without saving your changes?");
  expect(close).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Email")).toHaveValue("other@example.test");
  ask.mockReturnValue(true);
  await pressBack();
  expect(close).toHaveBeenCalled();
});
