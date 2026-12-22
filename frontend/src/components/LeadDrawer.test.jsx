import { vi } from "vitest";
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ClientDrawer from "./ClientDrawer";
import LeadDrawer from "./LeadDrawer";
import LeadModal from "./LeadModal";
import { NoticeProvider } from "./Notices";
import pressBack from "./pressBack";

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
  fireEvent.change(screen.getByRole("textbox", { name: "Add a note (optional)" }), { target: { value: "A new note" } });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  expect(onSave.mock.calls[0][0].updates).toEqual([...lead.updates, expect.objectContaining({
    id: expect.any(String), type: "note", text: "A new note",
  })]);
  unmount();
  render(<LeadDrawer lead={lead} />);
  expect(screen.queryByText(/demo/i)).not.toBeInTheDocument();
  expect(screen.getByText("Please call after lunch")).toBeInTheDocument();
});

test.each(["", "people_123@google.local"])("phone-only client with email %s can be edited", email => {
  const onSave = vi.fn();
  render(<LeadModal lead={{ id: "p", phone: "4165551111", email }} tags={[]} onSave={onSave} />);
  expect(screen.getByLabelText("Email")).toHaveValue("");
  fireEvent.change(screen.getByLabelText("Phone number"), { target: { value: "4165552222" } });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ id: "p", email: "", phone: "4165552222" }));
});

test.each([[[]], [[{ type: "note", text: "Existing", date: "2025-01-01" }]]])(
  "a phone edit preserves legacy visit details alongside updates %#",
  (updates) => {
    const lead = { id: "1", name: "Jamie", email: "j@example.com", notes: "Visit details", updates };
    const onSave = vi.fn();
    const { unmount } = render(<LeadModal lead={lead} tags={[]} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText("Phone number"), { target: { value: "4165552222" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(onSave.mock.calls[0][0]).toMatchObject({ phone: "4165552222", notes: lead.notes, updates });
    unmount();
    render(<LeadDrawer lead={onSave.mock.calls[0][0]} />);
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

  fireEvent.change(screen.getByPlaceholderText(/Add a reminder/i), {
    target: { value: "Call tomorrow" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));

  await waitFor(() => expect(onUpdateLead).toHaveBeenCalledTimes(1));
  expect(await screen.findByText("Could not save reminders")).toBeInTheDocument();
  expect(screen.queryByText("Reminders saved")).not.toBeInTheDocument();
  warn.mockRestore();
});

test("does not say reminders were saved when someone else's were kept, and gives the text back", async () => {
  const lead = { id: "lead-1", name: "Jamie", email: "jamie@example.com", reminders: [] };
  const theirs = { id: "rem-theirs", text: "Bring the colour chart", date: "2026-11-01T12:00:00Z", done: false };
  const onUpdateLead = vi.fn().mockResolvedValue({ ...lead, reminders: [theirs] });
  render(<LeadDrawer lead={lead} onClose={vi.fn()} onEdit={vi.fn()} onDelete={vi.fn()} onUpdateLead={onUpdateLead} />);

  const field = screen.getByPlaceholderText(/Add a reminder/i);
  fireEvent.change(field, { target: { value: "Call tomorrow" } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));

  expect(await screen.findByText("Bring the colour chart")).toBeInTheDocument();
  await waitFor(() => expect(field).toHaveValue("Call tomorrow"));
  expect(screen.queryByText("Reminders saved")).not.toBeInTheDocument();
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
  expect(confirm).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Save permission" }));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(fetchMock).not.toHaveBeenCalled();
  expect(select).toHaveValue("withdrawn");

  confirm.mockReturnValue(true);
  fireEvent.change(select, { target: { value: "confirmed" } });
  fireEvent.click(screen.getByRole("button", { name: "Save permission" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Save permission" })).toBeNull());
  expect(select).toHaveValue("confirmed");
  expect(select).toHaveFocus();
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

describe("what can be done for one client", () => {
  const today = "2026-12-22";
  const late = {
    intervalDays: 28, basis: "personal", completedVisits: 3, visitDates: ["2026-09-06", "2026-10-04", "2026-11-01"],
    lastVisit: "2026-11-01", dueDate: "2026-11-29", daysUntilDue: -23, bookedFor: "", contactedOn: "", contactedRecently: false,
  };
  const lily = { id: "l", name: "Lily", email: "lily@example.test", phone: "+1 (416) 555-0100", email_consent_status: "confirmed" };

  test("a late client's dates, gap and next step are in the first view", () => {
    const draft = vi.fn();
    const close = vi.fn();
    render(<LeadDrawer lead={lily} visits={late} today={today} onClose={close} onDraftFollowUp={draft} onOpenAppointments={vi.fn()} onContacted={vi.fn()} />);
    const dialog = screen.getByRole("dialog", { name: "Lily" });
    expect(within(dialog).getByText("23 days late")).toBeInTheDocument();
    expect(within(dialog).getByText("28 days")).toBeInTheDocument();
    expect(within(dialog).getByText("Was expected")).toBeInTheDocument();
    expect(within(dialog).getAllByRole("definition").map((fact) => fact.textContent)).toContainEqual(expect.stringContaining("Nov 29"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Draft follow-up" }));
    expect(draft).toHaveBeenCalledWith(expect.objectContaining({ id: "l" }), expect.stringContaining("Due to rebook"));
    expect(close).toHaveBeenCalled();
  });

  test("Call and Text are real links where there is no mouse", () => {
    render(<LeadDrawer lead={lily} visits={late} today={today} />);
    expect(screen.getByRole("link", { name: "Call" })).toHaveAttribute("href", "tel:+1 (416) 555-0100");
    expect(screen.getByRole("link", { name: "Text" })).toHaveAttribute("href", "sms:+14165550100");
  });

  test("with a mouse, Call shows a code to scan with a phone", async () => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.stubGlobal("matchMedia", (query) => ({ matches: query.includes("pointer: fine"), addEventListener() {}, removeEventListener() {} }));
    try {
      render(<LeadDrawer lead={lily} visits={late} today={today} />);
      expect(screen.queryByRole("link", { name: "Call" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Call" }));
      expect(await screen.findByText(/Scan to call/)).toHaveTextContent("+1 (416) 555-0100");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test.each([
    ["unsubscribed by the client", { email_opt_out: true, email_consent_source: "customer_unsubscribe_link" }],
    ["marked as no follow-up emails", { email_consent_status: "withdrawn" }],
    ["at an address that bounces", { email_delivery: { reason: "Returned." } }],
  ])("a client %s is never offered a draft or an email", (_case, extra) => {
    render(<LeadDrawer lead={{ ...lily, ...extra }} visits={late} today={today} onDraftFollowUp={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Draft follow-up" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Email" })).toBeNull();
    expect(screen.getByRole("link", { name: "Call" })).toBeInTheDocument();
  });

  test("a gap that is not their own is not blamed on a single visit they did not have", () => {
    const { rerender } = render(<LeadDrawer lead={lily} visits={{ ...late, basis: "default", completedVisits: 1 }} today={today} />);
    expect(screen.getByText("Only 1 completed visit so far, so this gap is assumed until there are more.")).toBeInTheDocument();
    rerender(<LeadDrawer lead={lily} visits={{ ...late, basis: "default", completedVisits: 2 }} today={today} />);
    expect(screen.getByText("Their completed visits show no usual gap yet, so this gap is assumed until there are more.")).toBeInTheDocument();
  });

  test("the one gap there is to go by is told with the number of visits there were", () => {
    const { rerender } = render(<LeadDrawer lead={lily} visits={{ ...late, basis: "personal_single", completedVisits: 2 }} today={today} />);
    expect(screen.getByText("From the one gap between 2 completed visits. More visits make it more reliable.")).toBeInTheDocument();
    rerender(<LeadDrawer lead={lily} visits={{ ...late, basis: "personal_single" }} today={today} />);
    expect(screen.getByText("From the one gap between 2 of 3 completed visits. More visits make it more reliable.")).toBeInTheDocument();
  });

  test("a contact recorded as a day is shown as that day, without a time", () => {
    vi.stubEnv("TZ", "America/Toronto");
    try {
      render(<LeadDrawer lead={{ ...lily, last_contacted: "2026-10-01" }} />);
      expect(screen.getAllByRole("definition").map((fact) => fact.textContent)).toContain("Oct 1, 2026");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  test("a client with no completed visits is told apart from one who is late", () => {
    render(<LeadDrawer lead={lily} visits={null} today={today} />);
    // One plain sentence, and not a row of facts nobody knows.
    expect(screen.getByText(/No completed visits yet/)).toBeInTheDocument();
    expect(screen.queryByText("Usual gap")).toBeNull();
    expect(screen.queryByText(/late/)).toBeNull();
    // With a first visit booked there is something to say.
    cleanup();
    render(<LeadDrawer lead={lily} visits={{ visitDates: [], completedVisits: 0, bookedFor: "2026-12-29", dueDate: "2026-12-29", daysUntilDue: 7 }} today="2026-12-22" />);
    expect(screen.getByText("None yet")).toBeInTheDocument();
    expect(screen.getAllByText("Dec 29")).not.toHaveLength(0);
  });

  test("closing asks first while a note or reminder is still being written", () => {
    const close = vi.fn();
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<LeadDrawer lead={lily} visits={late} today={today} onClose={close} onEdit={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Write a note" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Note" }), { target: { value: "Allergic to" } });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(ask).toHaveBeenCalledWith("Close without saving what you wrote?");
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "Note" })).toHaveValue("Allergic to");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(ask).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    ask.mockRestore();
  });

  test("Back asks the same as the cross, and again each time the answer is to stay", async () => {
    const close = vi.fn();
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    const { rerender } = render(<LeadDrawer lead={lily} visits={late} today={today} onClose={close} onEdit={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Write a note" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Note" }), { target: { value: "Allergic to" } });
    await pressBack();
    await pressBack();
    expect(ask.mock.calls).toEqual([["Close without saving what you wrote?"], ["Close without saving what you wrote?"]]);
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "Note" })).toHaveValue("Allergic to");
    ask.mockReturnValue(true);
    close.mockImplementation(() => rerender(<LeadDrawer lead={null} onClose={close} />));
    await pressBack();
    expect(close).toHaveBeenCalledTimes(1);
    ask.mockRestore();
  });

  test("a number saved as bare digits is easy to read, and is dialled as it was saved", () => {
    render(<LeadDrawer lead={{ ...lily, phone: "+14165550117" }} visits={late} today={today} />);
    expect(screen.getByText("(416) 555-0117")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Call" })).toHaveAttribute("href", "tel:+14165550117");
    cleanup();
    render(<LeadDrawer lead={{ ...lily, phone: "+442079460123" }} visits={late} today={today} />);
    expect(screen.getByText("+442079460123")).toBeInTheDocument();
  });

  test("while the bookings are missing, nothing is said about visits", () => {
    render(<LeadDrawer lead={lily} visits={null} visitsKnown={false} today={today} />);
    expect(screen.getByText(/shown once your bookings have loaded/)).toBeInTheDocument();
    expect(screen.queryByText(/No completed visits/)).toBeNull();
  });

  test("a deleted reminder can be put back where it was", async () => {
    const save = vi.fn().mockResolvedValue({});
    const reminders = ["First", "Second", "Third"].map((text) => ({ id: text, text, date: "2026-12-01T12:00:00Z", done: false }));
    render(<LeadDrawer lead={{ ...lily, reminders }} visits={late} today={today} onUpdateLead={save} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete reminder: Second" }));
    expect(screen.queryByRole("checkbox", { name: /Second/ })).toBeNull();
    expect(save.mock.calls[0][1].reminders.map((item) => item.text)).toEqual(["First", "Third"]);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1][1].reminders).toEqual(reminders);
    expect(screen.getAllByRole("checkbox")).toHaveLength(3);
  });

  describe("a reminder's delete or Undo that is not stored", () => {
    const [first, second] = ["First", "Second"].map((text) => ({ id: text, text, date: "2026-12-01T12:00:00Z", done: false }));
    const theirs = { ...second, id: "Theirs", text: "Theirs" };
    let answer;
    // As the dashboard does it: shown at once, and put back a moment after the refusal is told.
    function Live({ reminders = [first, second] }) {
      const [client, setClient] = React.useState({ ...lily, reminders });
      return <LeadDrawer lead={client} visits={late} today={today} onUpdateLead={async (_whole, patch) => {
        setClient((now) => ({ ...now, ...patch }));
        const stored = await new Promise((resolve) => { answer = resolve; });
        if (stored === "saved") return { ...client, ...patch };
        setTimeout(() => setClient(stored || client));
        if (stored) return stored;
        throw new Error("offline");
      }} />;
    }
    const press = (name) => { const button = screen.getByRole("button", { name }); button.focus(); fireEvent.click(button); };
    beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => {}); });
    afterEach(() => { console.warn.mockRestore(); });

    test.each([["fails", null], ["meets a change from another device", { ...lily, reminders: [first, theirs] }]])("Undo that %s can be pressed again", async (_case, stored) => {
      render(<Live />);
      press("Delete reminder: Second");
      expect(screen.getByRole("button", { name: "Undo" })).toHaveFocus();
      await act(async () => answer("saved"));
      press("Undo");
      expect(screen.getByRole("checkbox", { name: /Second/ })).toHaveFocus();
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
      await act(async () => answer(stored));
      expect(await screen.findByText("Deleted “Second”.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Undo" })).toHaveFocus();
      press("Undo");
      await act(async () => answer("saved"));
      expect(screen.getByRole("checkbox", { name: /Second/ })).toHaveFocus();
      expect(screen.queryByText("Deleted “Second”.")).toBeNull();
    });

    test.each([["fails", null], ["meets a change from another device", { ...lily, reminders: [theirs, first, second] }]])("a delete that %s gives the keyboard to the reminder that came back", async (_case, stored) => {
      render(<Live />);
      press("Delete reminder: Second");
      await act(async () => answer(stored));
      expect(await screen.findByRole("checkbox", { name: /Second/ })).toHaveFocus();
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    });

    test.each([["with its date", [{ text: "First", date: first.date }, { text: "Second", date: second.date }]], ["as plain text", ["First", "Second"]]])("an older reminder, stored without an id %s, comes back once from a refused delete", async (_case, reminders) => {
      render(<Live reminders={reminders} />);
      press("Delete reminder: First");
      expect(screen.getByRole("button", { name: "Undo" })).toHaveFocus();
      await act(async () => answer(null));
      expect(await screen.findByRole("checkbox", { name: /First/ })).toHaveFocus();
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
      expect(screen.getAllByRole("checkbox")).toHaveLength(2);
      press("Delete reminder: First");
      await act(async () => answer("saved"));
      press("Undo");
      await act(async () => answer("saved"));
      expect(screen.getByRole("checkbox", { name: /First/ })).toHaveFocus();
      expect(screen.getAllByRole("checkbox")).toHaveLength(2);
    });

    test("the keyboard is left where it is when it has moved on", async () => {
      render(<Live />);
      press("Delete reminder: Second");
      screen.getByRole("textbox", { name: "New reminder" }).focus();
      await act(async () => answer(null));
      expect(await screen.findByRole("checkbox", { name: /Second/ })).toBeInTheDocument();
      expect(screen.getByRole("textbox", { name: "New reminder" })).toHaveFocus();
    });
  });

  test("a note is added after the ones already saved, and comes back if it isn't", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const save = vi.fn().mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("offline"));
    const old = { id: "1", type: "note", text: "Prefers mornings", date: "2026-10-01T12:00:00Z" };
    render(<LeadDrawer lead={{ ...lily, updates: [old] }} visits={late} today={today} onUpdateLead={save} />);
    const write = (text) => {
      fireEvent.click(screen.getByRole("button", { name: "Write a note" }));
      fireEvent.change(screen.getByRole("textbox", { name: "Note" }), { target: { value: text } });
      fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    };
    write("Likes the window seat");
    expect(await screen.findByText("Note saved")).toBeInTheDocument();
    expect(save.mock.calls[0][1].updates).toEqual([old, expect.objectContaining({ type: "note", text: "Likes the window seat" })]);
    write("Second one");
    expect(await screen.findByText("Could not save the note")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Note" })).toHaveValue("Second one");
    warn.mockRestore();
  });

  describe("when the answer to a save is lost", () => {
    const words = "RetainAI could not be reached. This may already be saved, so check before trying again.";
    const lost = () => Object.assign(new Error("RetainAI could not be reached."), { lost: true });
    let warn;
    beforeEach(() => { warn = vi.spyOn(console, "warn").mockImplementation(() => {}); });
    afterEach(() => warn.mockRestore());
    // The server keeps the first save. `reread` is the list read again since.
    const again = async (id, field, write, reread) => {
      let stored = { ...lily, id };
      const save = vi.fn(async (_lead, patch) => {
        stored = { ...stored, ...patch };
        if (save.mock.calls.length === 1) throw lost();
        return stored;
      });
      const asked = vi.fn();
      window.addEventListener("leads:changed", asked, { once: true });
      const drawer = (lead) => <LeadDrawer lead={lead} visits={late} today={today} onUpdateLead={save} />;
      const { rerender } = render(drawer({ ...lily, id }));
      write();
      expect(await screen.findByText(words)).toBeInTheDocument();
      expect(asked).toHaveBeenCalledTimes(1);
      const [first] = stored[field];
      if (reread) rerender(drawer(stored));
      return { save, first, stored: () => stored[field] };
    };

    test.each([["before", false], ["after", true]])("a note saved again %s the list is read again is still one note", async (when, reread) => {
      const { first, stored } = await again(`note-${when}`, "updates", () => {
        fireEvent.click(screen.getByRole("button", { name: "Write a note" }));
        fireEvent.change(screen.getByRole("textbox", { name: "Note" }), { target: { value: "Allergic to latex" } });
        fireEvent.click(screen.getByRole("button", { name: "Save note" }));
      }, reread);
      expect(screen.getByRole("textbox", { name: "Note" })).toHaveValue("Allergic to latex");
      fireEvent.click(screen.getByRole("button", { name: "Save note" }));
      expect(await screen.findByText("Note saved")).toBeInTheDocument();
      expect(stored()).toEqual([first]);
      expect(screen.getAllByText("Allergic to latex")).toHaveLength(1);
    });

    test.each([
      ["lost", async () => { throw new TypeError("Failed to fetch"); }, words, 1],
      ["refused", async () => ({ ok: false, status: 500, json: async () => ({ error: "Try again in a moment." }) }), "Try again in a moment.", 0],
    ])("an email permission whose answer is %s says so", async (how, answer, said, reread) => {
      const asked = vi.fn();
      window.addEventListener("leads:changed", asked);
      vi.stubGlobal("fetch", vi.fn(answer));
      try {
        render(<LeadDrawer lead={{ ...lily, id: `permission-${how}`, email: "lily@example.test" }} visits={late} today={today} />);
        fireEvent.change(screen.getByLabelText("Follow-up email status"), { target: { value: "withdrawn" } });
        fireEvent.click(screen.getByRole("button", { name: "Save permission" }));
        expect(await screen.findByText(said)).toBeInTheDocument();
        expect(asked).toHaveBeenCalledTimes(reread);
      } finally {
        window.removeEventListener("leads:changed", asked);
        vi.unstubAllGlobals();
      }
    });

    test("other words are another note", async () => {
      const { first, stored } = await again("note-other", "updates", () => {
        fireEvent.click(screen.getByRole("button", { name: "Write a note" }));
        fireEvent.change(screen.getByRole("textbox", { name: "Note" }), { target: { value: "Allergic to latex" } });
        fireEvent.click(screen.getByRole("button", { name: "Save note" }));
      }, true);
      fireEvent.change(screen.getByRole("textbox", { name: "Note" }), { target: { value: "Prefers mornings" } });
      fireEvent.click(screen.getByRole("button", { name: "Save note" }));
      expect(await screen.findByText("Note saved")).toBeInTheDocument();
      expect(stored()).toEqual([first, expect.objectContaining({ text: "Prefers mornings" })]);
    });

    test.each([["before", false], ["after", true]])("a reminder added again %s the list is read again is still one reminder", async (when, reread) => {
      const add = () => fireEvent.submit(screen.getByRole("textbox", { name: "New reminder" }));
      const { first, stored } = await again(`reminder-${when}`, "reminders", () => {
        fireEvent.change(screen.getByRole("textbox", { name: "New reminder" }), { target: { value: "Order dye" } });
        add();
      }, reread);
      await waitFor(() => expect(screen.getByRole("textbox", { name: "New reminder" })).toHaveValue("Order dye"));
      add();
      expect(await screen.findByText("Reminders saved")).toBeInTheDocument();
      expect(stored()).toEqual([first]);
      expect(screen.getAllByRole("checkbox")).toHaveLength(1);
      expect(screen.getByRole("textbox", { name: "New reminder" })).toHaveValue("");
    });
  });

  test("a note that fails after its client was closed is announced, and is in the box when they are opened again", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let fail;
    const save = vi.fn(() => new Promise((_done, reject) => { fail = reject; }));
    const drawer = (open) => <NoticeProvider><LeadDrawer open={open} lead={{ ...lily, id: "late-note" }} visits={late} today={today} onUpdateLead={save} /></NoticeProvider>;
    const { rerender } = render(drawer(true));
    fireEvent.click(screen.getByRole("button", { name: "Write a note" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Note" }), { target: { value: "Allergic to lanolin" } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    rerender(drawer(false));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await act(async () => fail(new Error("offline")));
    expect(screen.getByText("The note for Lily was not saved. Open their details again to save it.")).toBeInTheDocument();
    rerender(drawer(true));
    expect(await screen.findByRole("textbox", { name: "Note" })).toHaveValue("Allergic to lanolin");
    expect(screen.getByText("This note was not saved")).toBeInTheDocument();
    warn.mockRestore();
  });

  test("a note or reminder the dashboard kept is not offered here as well", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let fail;
    const save = vi.fn(() => new Promise((_done, reject) => { fail = () => reject(Object.assign(new Error("offline"), { kept: true })); }));
    const drawer = (open) => <NoticeProvider><LeadDrawer open={open} lead={{ ...lily, id: "kept-note" }} visits={late} today={today} onUpdateLead={save} /></NoticeProvider>;
    const { rerender } = render(drawer(true));
    fireEvent.click(screen.getByRole("button", { name: "Write a note" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Note" }), { target: { value: "Allergic to lanolin" } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    rerender(drawer(false));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await act(async () => fail());
    expect(screen.queryByText(/was not saved/)).toBeNull();
    rerender(drawer(true));
    expect(await screen.findByRole("button", { name: "Write a note" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Note" })).toBeNull();
    warn.mockRestore();
  });

  test("a failed note or reminder joins what was typed since, and never replaces it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fails = [];
    const save = vi.fn(() => new Promise((_done, reject) => { fails.push(reject); }));
    render(<LeadDrawer lead={lily} visits={late} today={today} onUpdateLead={save} />);
    fireEvent.click(screen.getByRole("button", { name: "Write a note" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Note" }), { target: { value: "First" } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    fireEvent.click(screen.getByRole("button", { name: "Write a note" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Note" }), { target: { value: "Second, half" } });
    await act(async () => fails[0](new Error("offline")));
    expect(screen.getByRole("textbox", { name: "Note" })).toHaveValue("First\nSecond, half");
    const box = screen.getByRole("textbox", { name: "New reminder" });
    fireEvent.change(box, { target: { value: "Call Monday" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.change(box, { target: { value: "Order" } });
    await act(async () => fails[1](new Error("offline")));
    expect(box).toHaveValue("Call Monday Order");
    warn.mockRestore();
  });

  test("walking through the email permissions saves none of them until Save is pressed", async () => {
    const answers = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ permission: { email_consent_status: "withdrawn", email_opt_out: true } }) });
    vi.stubGlobal("fetch", answers);
    const close = vi.fn();
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<LeadDrawer lead={{ ...lily, email_consent_status: "unknown" }} visits={late} today={today} onClose={close} />);
    const select = screen.getByLabelText("Follow-up email status");
    fireEvent.change(select, { target: { value: "confirmed" } });
    fireEvent.change(select, { target: { value: "withdrawn" } });
    expect(answers).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(ask).toHaveBeenCalledWith("Close without saving the email permission?");
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save permission" }));
    expect(select).toHaveFocus();
    expect(select).toBeEnabled();
    expect(await screen.findByText("Email permission saved")).toBeInTheDocument();
    expect(answers).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(close).toHaveBeenCalledTimes(1);
    ask.mockRestore();
    vi.unstubAllGlobals();
  });

  test.each([
    ["address changes", { email: "new@example.test", email_consent_status: "unknown" }],
    ["permission changes", { email_consent_status: "unknown", email_consent_updated_at: "2026-12-22T10:00:00Z" }],
  ])("a permission chosen but not saved is dropped when the client's %s elsewhere", (_what, change) => {
    const answers = vi.fn();
    vi.stubGlobal("fetch", answers);
    const client = { ...lily, email_consent_status: "unknown" };
    const { rerender } = render(<LeadDrawer lead={client} visits={late} today={today} />);
    const select = screen.getByLabelText("Follow-up email status");
    fireEvent.change(select, { target: { value: "confirmed" } });
    // Read again with nothing new for them: the choice stays.
    rerender(<LeadDrawer lead={{ ...client, last_contacted: "2026-12-21T10:00:00Z" }} visits={late} today={today} />);
    expect(screen.getByRole("button", { name: "Save permission" })).toBeInTheDocument();
    rerender(<LeadDrawer lead={{ ...client, ...change }} visits={late} today={today} />);
    expect(select).toHaveValue("unknown");
    expect(screen.queryByRole("button", { name: "Save permission" })).toBeNull();
    expect(answers).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  test("a phone saved as a number can be read, called and edited, and so can a name or email", () => {
    const client = { id: "n", name: "Nia", phone: 4165550117 };
    const { unmount } = render(<LeadDrawer lead={client} visits={late} today={today} />);
    expect(screen.getByText("(416) 555-0117")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Text" })).toHaveAttribute("href", "sms:4165550117");
    unmount();
    render(<LeadModal lead={{ ...client, name: 1001, email: 77 }} tags={[]} onSave={vi.fn()} />);
    expect(["Name", "Email", "Phone number"].map((label) => screen.getByLabelText(label).value)).toEqual(["1001", "77", "4165550117"]);
  });

  test("Book opens a booking for this client, or the list where there is no form", () => {
    const add = vi.fn();
    const list = vi.fn();
    const { unmount } = render(<LeadDrawer lead={lily} visits={late} today={today} onAddBooking={add} onOpenAppointments={list} />);
    fireEvent.click(screen.getByRole("button", { name: "Book" }));
    expect(add.mock.calls).toEqual([["l"]]);
    expect(list).not.toHaveBeenCalled();
    unmount();
    render(<LeadDrawer lead={lily} visits={late} today={today} onOpenAppointments={list} />);
    fireEvent.click(screen.getByRole("button", { name: "Book" }));
    expect(list).toHaveBeenCalledTimes(1);
  });

  test("while a delete is on its way the client keeps their visits, and the button says so", async () => {
    let finish;
    const remove = vi.fn();
    const visit = (day) => ({ lead_id: "l", date: day, time: "10:00", status: "completed" });
    function Live() {
      const [leads, setLeads] = React.useState([lily]);
      const [open, setOpen] = React.useState(lily);
      return (
        <ClientDrawer
          lead={open} setLead={setOpen} leads={leads} timeZone="UTC"
          appointments={["2026-09-06", "2026-10-04", "2026-11-01"].map(visit)}
          onDeleteLead={(id) => { remove(id); setLeads([]); return new Promise((resolve) => { finish = () => { setLeads([lily]); resolve(false); }; }); }}
        />
      );
    }
    render(<Live />);
    expect(screen.getByText("28 days")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete client" }));
    expect(screen.getByText("28 days")).toBeInTheDocument();
    expect(screen.queryByText(/No completed visits yet/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Deleting" }));
    expect(remove).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    expect(screen.getByRole("button", { name: "Delete client" })).toBeInTheDocument();
    expect(screen.getByText("28 days")).toBeInTheDocument();
  });

  test("a slow delete closes the panel of its own client only", async () => {
    const finish = {};
    const theo = { id: "t", name: "Theo" };
    const opened = {};
    function Live() {
      const [open, setOpen] = React.useState(lily);
      Object.assign(opened, { set: setOpen, client: open });
      return (
        <ClientDrawer
          lead={open} setLead={setOpen} leads={[lily, theo]} timeZone="UTC" appointments={[]}
          onDeleteLead={(id) => new Promise((resolve) => { finish[id] = resolve; })}
        />
      );
    }
    render(<Live />);
    fireEvent.click(screen.getByRole("button", { name: "Delete client" }));
    act(() => opened.set(theo));
    fireEvent.click(screen.getByRole("button", { name: "Write a note" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Note" }), { target: { value: "Allergic to" } });
    await act(async () => finish.l(true));
    expect(opened.client).toBe(theo);
    expect(screen.getByRole("textbox", { name: "Note" })).toHaveValue("Allergic to");
    fireEvent.click(screen.getByRole("button", { name: "Delete client" }));
    await act(async () => finish.t(true));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  test("a birthday stays on its own day", () => {
    render(<LeadDrawer lead={{ ...lily, birthday: "1990-05-01" }} visits={late} today={today} />);
    expect(screen.getByText("May 1, 1990")).toBeInTheDocument();
  });
});

test("tags are switches, and a new one can be written while editing", () => {
  const save = vi.fn();
  render(<LeadModal lead={{ id: "t", name: "Tia", email: "tia@example.test", tags: ["VIP"] }} tags={["VIP", "Repeat"]} onSave={save} />);
  expect(screen.getByRole("button", { name: "VIP" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: "VIP" }));
  fireEvent.click(screen.getByRole("button", { name: "Repeat" }));
  fireEvent.click(screen.getByRole("button", { name: "New tag" }));
  fireEvent.change(screen.getByRole("textbox", { name: "New tag" }), { target: { value: "  Colour " } });
  fireEvent.keyDown(screen.getByRole("textbox", { name: "New tag" }), { key: "Enter" });
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  expect(save.mock.calls[0][0].tags).toEqual(["Repeat", "Colour"]);
});
