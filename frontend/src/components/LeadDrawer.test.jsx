import { vi } from "vitest";
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import LeadDrawer from "./LeadDrawer";
import LeadModal from "./LeadModal";

test("retired recordings keep real text in the editor and drawer without demo transcripts", () => {
  const lead = { id: "1", name: "Jamie", phone: "4165551111", updates: [
    { type: "voice", audioUrl: "blob:old", transcript: "Voice note transcribed (demo)." },
    { type: "voice", transcript: "Please call after lunch" },
  ] };
  const onSave = vi.fn();
  const { unmount } = render(<LeadModal lead={lead} tags={[]} onSave={onSave} />);
  expect(screen.queryByRole("button", { name: /voice|record/i })).not.toBeInTheDocument();
  expect(screen.queryByText(/demo/i)).not.toBeInTheDocument();
  expect(screen.getByText("Please call after lunch")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Add Update/ }));
  fireEvent.change(screen.getByRole("textbox", { name: "Update" }), { target: { value: "A new note" } });
  fireEvent.click(screen.getByRole("button", { name: "Save Update" }));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(onSave.mock.calls[0][0].updates).toEqual([...lead.updates, expect.objectContaining({
    id: expect.any(String), type: "note", text: "A new note",
  })]);
  unmount();
  render(<LeadDrawer lead={lead} />);
  fireEvent.click(screen.getByRole("tab", { name: "Notes" }));
  expect(screen.queryByText(/demo/i)).not.toBeInTheDocument();
  expect(screen.getByText("Please call after lunch")).toBeInTheDocument();
});

test.each(["", "people_123@google.local"])("phone-only client with email %s can be edited", email => {
  const onSave = vi.fn();
  render(<LeadModal lead={{ id: "p", phone: "4165551111", email }} tags={[]} onSave={onSave} />);
  expect(screen.getByPlaceholderText("Email")).toHaveValue("");
  fireEvent.change(screen.getByPlaceholderText("Phone Number"), { target: { value: "4165552222" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ id: "p", email: "", phone: "4165552222" }));
});

test.each([[[]], [[{ type: "note", text: "Existing", date: "2025-01-01" }]]])(
  "a phone edit preserves legacy visit details alongside updates %#",
  (updates) => {
    const lead = { id: "1", name: "Jamie", email: "j@example.com", notes: "Visit details", updates };
    const onSave = vi.fn();
    const { unmount } = render(<LeadModal lead={lead} tags={[]} onSave={onSave} />);
    fireEvent.change(screen.getByPlaceholderText("Phone Number"), { target: { value: "4165552222" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave.mock.calls[0][0]).toMatchObject({ phone: "4165552222", notes: lead.notes, updates });
    unmount();
    render(<LeadDrawer lead={onSave.mock.calls[0][0]} />);
    fireEvent.click(screen.getByRole("tab", { name: "Notes" }));
    expect(screen.getByText("Visit details")).toBeInTheDocument();
    expect(screen.queryAllByText("Existing")).toHaveLength(updates.length);
  }
);

test("does not claim a reminder was saved when the parent persistence rejects", async () => {
  const onUpdateLead = vi.fn().mockRejectedValue(new Error("storage unavailable"));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

  render(
    <LeadDrawer
      lead={{ id: "lead-1", name: "Jamie", email: "jamie@example.com", reminders: [] }}
      onClose={vi.fn()}
      onEdit={vi.fn()}
      onDelete={vi.fn()}
      onUpdateLead={onUpdateLead}
    />
  );

  fireEvent.click(screen.getByRole("tab", { name: "Reminders" }));
  fireEvent.change(screen.getByPlaceholderText(/Add a reminder/i), {
    target: { value: "Call tomorrow" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));

  await waitFor(() => expect(onUpdateLead).toHaveBeenCalledTimes(1));
  expect(await screen.findByText("Could not save reminders")).toBeInTheDocument();
  expect(screen.queryByText("Reminders saved")).not.toBeInTheDocument();
  warn.mockRestore();
});

test("asks before overriding a customer's own unsubscribe", async () => {
  const onUpdateLead = vi.fn();
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({
    permission: { email_consent_status: "confirmed", email_consent_updated_at: "2026-11-01T12:00:00Z" },
  }) });
  vi.stubGlobal("fetch", fetchMock);
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const lead = {
    id: "lead-1",
    name: "Jamie",
    email: "jamie@example.com",
    email_opt_out: true,
    email_consent_status: "withdrawn",
    email_consent_source: "customer_unsubscribe_link",
    email_consent_updated_at: "2026-10-01T12:00:00+00:00",
  };

  render(
    <LeadDrawer
      lead={lead}
      onClose={vi.fn()}
      onEdit={vi.fn()}
      onDelete={vi.fn()}
      onUpdateLead={onUpdateLead}
    />
  );

  expect(screen.getByText(/unsubscribed using the email link/i)).toBeInTheDocument();
  const select = screen.getByLabelText("Follow-up email status");
  fireEvent.change(select, { target: { value: "confirmed" } });
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(fetchMock).not.toHaveBeenCalled();
  expect(select).toHaveValue("withdrawn");

  confirm.mockReturnValue(true);
  fireEvent.change(select, { target: { value: "confirmed" } });
  await waitFor(() => expect(select).toHaveValue("confirmed"));
  expect(fetchMock.mock.calls[0][0]).toMatch(/leads\/email-permission$/);
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
    status: "confirmed", email: lead.email, lead_id: lead.id,
    previous: ["withdrawn", lead.email_consent_updated_at],
  });
  expect(onUpdateLead).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  confirm.mockRestore();
});

describe("without a dashboard save handler", () => {
  const drawerLead = { id: "lead-1", name: "Jamie", email: "jamie@example.com", owner: "owner@example.com", reminders: [] };
  const otherContact = { id: "imported", name: "Imported Cara", email: "cara@example.com", imported_at: "2026-11-06T00:00:00Z" };

  function mockLeadsServer(storedLeads, { failPost = false } = {}) {
    const calls = [];
    global.fetch = vi.fn(async (url, options = {}) => {
      const body = options.body ? JSON.parse(options.body) : null;
      calls.push({ url: String(url), method: options.method || "GET", body });
      if ((options.method || "GET") === "GET") {
        return { ok: true, status: 200, json: async () => ({ ok: true, leads: storedLeads, revision: "rev-1" }) };
      }
      if (failPost) return { ok: false, status: 428, json: async () => ({ ok: false, code: "revision_required" }) };
      return { ok: true, status: 200, json: async () => ({ ok: true, count: body.leads.length, revision: "rev-2", leads: body.leads }) };
    });
    return calls;
  }

  afterEach(() => {
    delete global.fetch;
  });

  function addReminder(text) {
    fireEvent.click(screen.getByRole("tab", { name: "Reminders" }));
    fireEvent.change(screen.getByPlaceholderText(/Add a reminder/i), { target: { value: text } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
  }

  test("saves only the edited field onto the latest list with its revision", async () => {
    // The server already has a newer name for this contact and an imported contact.
    const calls = mockLeadsServer([{ ...drawerLead, name: "Jamie Renamed Elsewhere" }, otherContact]);
    render(<LeadDrawer lead={drawerLead} onClose={vi.fn()} onEdit={vi.fn()} onDelete={vi.fn()} />);
    addReminder("Call tomorrow");

    expect(await screen.findByText("Reminders saved")).toBeInTheDocument();
    expect(calls.map((call) => call.method)).toEqual(["GET", "POST"]);
    const posted = calls[1].body;
    expect(posted.base_revision).toBe("rev-1");
    expect(posted.leads).toHaveLength(2);
    expect(posted.leads[0].name).toBe("Jamie Renamed Elsewhere");
    expect(posted.leads[0].reminders).toEqual([expect.objectContaining({ text: "Call tomorrow" })]);
    expect(posted.leads[1]).toEqual(otherContact);
  });

  test("never recreates a contact deleted elsewhere and never saves unversioned", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const calls = mockLeadsServer([otherContact]);
    render(<LeadDrawer lead={drawerLead} onClose={vi.fn()} onEdit={vi.fn()} onDelete={vi.fn()} />);
    addReminder("Call tomorrow");

    expect(await screen.findByText("Could not save reminders")).toBeInTheDocument();
    const posts = calls.filter((call) => call.method === "POST");
    posts.forEach((post) => expect(post.body.base_revision).toBe("rev-1"));
    posts.forEach((post) => expect(post.body.leads).toEqual([otherContact]));
    warn.mockRestore();
  });
});

test("a failed address offers the workspace owner the client editor", () => {
  const edit = vi.fn();
  render(<LeadDrawer user={{ role: "owner" }} lead={{
    id: "c", email: "old@example.test", name: "Avery", email_consent_status: "confirmed",
    email_delivery: { reason: "The email was returned." },
  }} onEdit={edit} />);
  expect(screen.getByText("Email isn't reaching this client")).toBeVisible();
  expect(screen.getByText("The email was returned.")).toBeVisible();
  expect(screen.queryByRole("link", { name: "Email" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Correct email address" }));
  expect(edit).toHaveBeenCalled();
});

test("a birthday shows the day that was entered in every time zone", () => {
  const before = process.env.TZ;
  try {
    for (const zone of ["America/Toronto", "UTC", "Pacific/Auckland"]) {
      process.env.TZ = zone;
      const { unmount } = render(<LeadDrawer lead={{ id: "1", name: "Ava", birthday: "1990-05-04" }} onClose={vi.fn()} />);
      expect(screen.getByText(new Date(1990, 4, 4).toLocaleDateString())).toBeInTheDocument();
      unmount();
    }
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
});

test("an imported birthday without a year shows only the month and day", () => {
  render(<LeadDrawer lead={{ id: "1", name: "Ava", birthday: "0000-02-29" }} onClose={vi.fn()} />);
  expect(screen.getByText(new Date(2000, 1, 29).toLocaleDateString(undefined, { month: "long", day: "numeric" }))).toBeInTheDocument();
});

describe("editing a client", () => {
  const lead = { id: "1", name: "Ava", email: "ava@example.com", tags: [], updates: [] };

  test("tapping outside the note box closes only the note box", () => {
    const onClose = vi.fn();
    render(<LeadModal lead={lead} tags={[]} onSave={vi.fn()} onClose={onClose} />);
    fireEvent.change(screen.getByLabelText("Full Name"), { target: { value: "Ava Edited" } });
    fireEvent.click(screen.getByRole("button", { name: /Add Update/ }));
    fireEvent.click(screen.getByRole("presentation"));
    expect(screen.queryByRole("dialog", { name: "Add Update" })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Full Name")).toHaveValue("Ava Edited");
  });

  test("Escape closes the note box first, then the form", () => {
    const onClose = vi.fn();
    render(<LeadModal lead={lead} tags={[]} onSave={vi.fn()} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: /Add Update/ }));
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Update" }), { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "Update" })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Edit client" }), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
