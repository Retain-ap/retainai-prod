import { vi } from "vitest";
import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import Automations from "./Automations";
import api from "./AutomationsService";
import { NoticeProvider, useNotify } from "./Notices";

vi.mock("./AutomationsService", () => ({
  __esModule: true,
  default: Object.fromEntries([
    "getTemplates", "getProfile", "saveProfile", "getWATemplates", "getHealth", "listFlows",
    "getHistory", "getDashboard", "createFlow", "updateFlow", "enableFlow",
    "deleteFlow", "dryRun", "executeNow", "retryRun",
  ].map((name) => [name, vi.fn()])),
}));

vi.mock("./Notices", async (load) => {
  const real = await load();
  return { ...real, useNotify: vi.fn(real.useNotify) };
});

const user = { email: "owner@example.com" };
const copy = (value) => JSON.parse(JSON.stringify(value));
const savedFlow = (overrides = {}) => ({
  id: "flow-1", owner: user.email, name: "Follow up", enabled: false,
  trigger: { type: "no_reply", days: 3 },
  steps: [{ type: "send_email", subject: "Checking in", body: "Hello {{lead.first_name}}" }],
  caps: { per_lead_per_day: 2, respect_quiet_hours: true },
  auto_stop_on_reply: true, ...overrides,
});
let flows;

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  flows = [];
  api.getTemplates.mockResolvedValue({ templates: [] });
  api.getProfile.mockResolvedValue({ profile: {} });
  api.getWATemplates.mockResolvedValue({ templates: [] });
  api.getHealth.mockResolvedValue({ ok: true });
  api.getHistory.mockResolvedValue({ runs: [] });
  api.getDashboard.mockResolvedValue({});
  api.listFlows.mockImplementation(async () => ({ flows: copy(flows) }));
  api.createFlow.mockImplementation(async (_, flow) => {
    const saved = { ...copy(flow), id: `new-${flows.length + 1}` };
    flows.push(saved);
    return { flow: copy(saved) };
  });
  api.updateFlow.mockImplementation(async (_, id, flow) => {
    const saved = { ...copy(flow), id };
    flows = flows.map((item) => item.id === id ? saved : item);
    return { flow: copy(saved) };
  });
  api.enableFlow.mockImplementation(async (_, id, enabled) => {
    const saved = { ...flows.find((item) => item.id === id), enabled };
    flows = flows.map((item) => item.id === id ? saved : item);
    return { flow: copy(saved) };
  });
  api.deleteFlow.mockImplementation(async (_, id) => {
    flows = flows.filter((item) => item.id !== id);
    return { ok: true };
  });
  api.dryRun.mockResolvedValue({ would: [] });
  api.executeNow.mockResolvedValue({ did: [] });
});

afterEach(() => vi.restoreAllMocks());

// What a change says afterwards is a message in the workspace, not on the page.
const show = (as = user, more = {}) => render(<NoticeProvider><Automations user={as} {...more} /></NoticeProvider>);
const said = (text) => waitFor(() => expect(screen.getAllByRole("status").some((item) => item.textContent.includes(text))).toBe(true));
const dialog = () => screen.findByRole("dialog");

test.each([
  ["scheduler_status_unknown", "Scheduler status is unavailable."],
  ["scheduler_waiting", "Automatic scheduling is starting."],
  ["scheduler_offline", "Automatic scheduling needs attention."],
])("distinguishes enabled scheduler state %s from paused", async (status, message) => {
  api.getHealth.mockResolvedValue({ ok: false, scheduler_enabled: true, status });
  show();
  expect(await screen.findByText(message)).toBeInTheDocument();
  expect(screen.queryByText("Automatic sending is paused.")).not.toBeInTheDocument();
  expect(screen.queryByText("Automatic sending is on.")).not.toBeInTheDocument();
});

test("recognizes the scheduler owned by another worker", async () => {
  api.getHealth.mockResolvedValue({ ok: true, scheduler_enabled: true, status: "owned_by_another_worker" });
  show();
  expect(await screen.findByText("Automatic sending is on.")).toBeInTheDocument();
  expect(screen.queryByText("Automatic sending is paused.")).not.toBeInTheDocument();
});

async function openNew() {
  show();
  fireEvent.click(await screen.findByRole("button", { name: "New automation" }));
}

async function openSaved(flow = savedFlow()) {
  flows = [copy(flow)];
  show();
  fireEvent.click(await screen.findByRole("button", { name: `Edit ${flow.name}` }));
}

// jsdom versions differ on whitespace between the title and description.
// Match both complete strings so the migrated selector remains unambiguous.
const actionNames = {
  "Send email": /^Send email\s*Write a message for the client\.$/,
  "Send WhatsApp": /^Send WhatsApp\s*Send a message or an approved template\.$/,
  "Wait": /^Wait\s*Leave time before the next action\.$/,
  "Draft with AI": /^Draft with AI\s*Prepare a draft for a later message step\.$/,
  "Check for no reply": /^Check for no reply\s*Add actions that run if there is still no reply\.$/,
  "Check for no booking": /^Check for no booking\s*Add actions that run if nothing is booked\.$/,
  "Notify owner": /^Notify owner\s*Send the owner a reminder to follow up\.$/,
  "Add tag": /^Add tag\s*Mark the client's record so you can find it\.$/,
};

function addStep(label) {
  fireEvent.click(screen.getByRole("button", { name: "Add step" }));
  fireEvent.click(screen.getByRole("button", { name: actionNames[label] }));
}

test("saves an incomplete draft without publishing or executing it", async () => {
  await openNew();
  fireEvent.change(screen.getByLabelText("Automation name"), { target: { value: "Later" } });
  fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Choose a trigger. Add at least one step.");
  expect(api.createFlow).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(api.createFlow).toHaveBeenCalledTimes(1));
  expect(api.createFlow.mock.calls[0][1]).toMatchObject({ name: "Later", enabled: false, steps: [] });
  await said("Draft saved");
  expect(localStorage.getItem("retainai:onboarding-playbook")).toBeNull();
  expect(api.enableFlow).not.toHaveBeenCalled();
  expect(api.executeNow).not.toHaveBeenCalled();
});

test("an email without a message cannot be published", async () => {
  await openNew();
  fireEvent.click(screen.getByRole("radio", { name: "A new client is added" }));
  addStep("Send email");
  fireEvent.change(screen.getByLabelText("Email body"), { target: { value: " " } });
  fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Before turning this on: step 1: write the email message.");
  expect(api.createFlow).not.toHaveBeenCalled();
  expect(api.enableFlow).not.toHaveBeenCalled();
});

test("publishes a new workflow once and marks onboarding only after the write succeeds", async () => {
  await openNew();
  fireEvent.click(screen.getByRole("radio", { name: "A new client is added" }));
  addStep("Send email");
  fireEvent.change(screen.getByLabelText("Email subject"), { target: { value: "Welcome" } });
  fireEvent.change(screen.getByLabelText("Email body"), { target: { value: "Hello {{lead.first_name}}" } });
  let finish;
  api.createFlow.mockImplementationOnce((_, flow) => new Promise((resolve) => {
    finish = () => { flows = [{ ...copy(flow), id: "new-1" }]; resolve({ flow: flows[0] }); };
  }));
  fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
  expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
  expect(localStorage.getItem("retainai:onboarding-playbook")).toBeNull();
  finish();
  expect(await screen.findByRole("switch", { name: "Untitled Automation" })).toBeChecked();
  expect(api.createFlow).toHaveBeenCalledTimes(1);
  expect(api.createFlow.mock.calls[0][1]).toMatchObject({
    enabled: true, trigger: { type: "new_lead", within_hours: 24 },
    steps: [{ type: "send_email", subject: "Welcome", body: "Hello {{lead.first_name}}" }],
  });
  expect(localStorage.getItem("retainai:onboarding-playbook")).toBe("1");
  expect(api.executeNow).not.toHaveBeenCalled();
});

test.each([
  ["No reply", "A client goes quiet", "How many days with no reply?", "7", { type: "no_reply", days: 7 }],
  ["New customer", "A new client is added", "Treat as a new client for how many hours?", "48", { type: "new_lead", within_hours: 48 }],
  ["Appointment no-show", "A client misses a booking", null, null, { type: "appointment_no_show" }],
  ["Day before an appointment", "It is the day before a booking", null, null, { type: "appointment_reminder" }],
  ["Appointment completed", "A booking is completed", "Run for bookings completed within how many days?", "5", { type: "appointment_completed", within_days: 5 }],
])("preserves the %s trigger configuration when saving", async (_, label, field, value, trigger) => {
  await openNew();
  fireEvent.click(screen.getByRole("radio", { name: label }));
  if (field) fireEvent.change(screen.getByLabelText(field), { target: { value } });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(api.createFlow).toHaveBeenCalledTimes(1));
  expect(api.createFlow.mock.calls[0][1].trigger).toEqual(trigger);
});

test("offers every action and retains nested data while reordering and editing a saved workflow", async () => {
  const original = savedFlow({ steps: [
    { type: "wait", days: 1, hours: 2, minutes: 3 },
    { type: "if_no_reply", within_days: 4, then: [
      { type: "if_no_booking", within_days: 5, then: [{ type: "send_email", subject: "Nested", body: "Keep me" }] },
      { type: "send_whatsapp", text: "Hello", template: { name: "welcome", language: "en_US", params: ["{{lead.first_name}}"] } },
    ] },
    { type: "ai_draft", purpose: "follow_up" },
    { type: "push_owner", title: "Call", message: "Remember" },
    { type: "add_tag", tag: "Follow-up" },
  ] });
  await openSaved(original);
  fireEvent.click(screen.getByRole("button", { name: "Add step" }));
  for (const label of ["Send email", "Send WhatsApp", "Wait", "Draft with AI", "Check for no reply", "Check for no booking", "Notify owner", "Add tag"]) {
    expect(screen.getByRole("button", { name: actionNames[label] })).toBeInTheDocument();
  }
  fireEvent.click(screen.getByRole("button", { name: /^Edit step 2:/ }));
  fireEvent.click(screen.getByRole("button", { name: "Move up" }));
  fireEvent.click(screen.getByRole("button", { name: /^Edit step 1\.1:/ }));
  fireEvent.click(screen.getByRole("button", { name: /^Edit step 1\.1\.1:/ }));
  fireEvent.change(screen.getByLabelText("Email subject"), { target: { value: "Updated nested subject" } });
  fireEvent.click(screen.getByRole("switch", { name: "Stop if the client replies" }));
  fireEvent.change(screen.getByLabelText("Maximum sends per client each day"), { target: { value: "3" } });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(api.updateFlow).toHaveBeenCalledTimes(1));
  const submitted = api.updateFlow.mock.calls[0][2];
  const branch = copy(original.steps[1]);
  branch.then[0].then[0].subject = "Updated nested subject";
  expect(submitted.steps).toEqual([branch, original.steps[0], ...original.steps.slice(2)]);
  expect(submitted).toMatchObject({ id: original.id, enabled: false, auto_stop_on_reply: false, caps: { per_lead_per_day: 3, respect_quiet_hours: true } });
  expect(api.createFlow).not.toHaveBeenCalled();
});

test("removes the selected step without removing neighboring or nested actions", async () => {
  const branch = { type: "if_no_reply", within_days: 2, then: [{ type: "add_tag", tag: "Waiting" }] };
  await openSaved(savedFlow({ steps: [{ type: "wait", days: 1 }, branch] }));
  fireEvent.click(screen.getByRole("button", { name: /^Edit step 1:/ }));
  fireEvent.click(screen.getByRole("button", { name: "Remove", exact: true }));
  expect(screen.getByRole("button", { name: /^Edit step 1: If no reply/ })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(api.updateFlow).toHaveBeenCalledTimes(1));
  expect(api.updateFlow.mock.calls[0][2].steps).toEqual([branch]);
});

test("pauses the saved active workflow without publishing open edits, then saves those edits as a draft", async () => {
  await openSaved(savedFlow({ enabled: true }));
  fireEvent.change(screen.getByLabelText("Automation name"), { target: { value: "Unsaved revision" } });
  expect(screen.getByRole("button", { name: "Save", exact: true })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Save draft" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Save draft" })).toBeEnabled());
  expect(api.enableFlow).toHaveBeenCalledWith(user.email, "flow-1", false);
  expect(api.updateFlow).not.toHaveBeenCalled();
  expect(flows[0]).toMatchObject({ name: "Follow up", enabled: false });
  expect(screen.getByLabelText("Automation name")).toHaveValue("Unsaved revision");
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(api.updateFlow).toHaveBeenCalledTimes(1));
  expect(api.updateFlow.mock.calls[0][2]).toMatchObject({ name: "Unsaved revision", enabled: false });
});

test("save and publish updates the existing active workflow in one write", async () => {
  await openSaved(savedFlow({ enabled: true }));
  fireEvent.change(screen.getByLabelText("Automation name"), { target: { value: "Published revision" } });
  fireEvent.click(screen.getByRole("button", { name: "Save", exact: true }));
  expect(await screen.findByRole("switch", { name: "Published revision" })).toBeChecked();
  expect(api.updateFlow).toHaveBeenCalledWith(user.email, "flow-1", expect.objectContaining({ enabled: true, name: "Published revision" }));
  expect(api.enableFlow).not.toHaveBeenCalled();
  expect(api.createFlow).not.toHaveBeenCalled();
});

test("failed publication keeps edits and does not mark onboarding complete", async () => {
  await openSaved();
  api.updateFlow.mockRejectedValueOnce(new Error("Write unavailable"));
  fireEvent.change(screen.getByLabelText("Automation name"), { target: { value: "Keep my edit" } });
  fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Write unavailable");
  expect(screen.getByLabelText("Automation name")).toHaveValue("Keep my edit");
  expect(screen.getByRole("button", { name: "Save draft" })).toBeEnabled();
  expect(localStorage.getItem("retainai:onboarding-playbook")).toBeNull();
});

test("failed pause leaves the active state and unsaved edits intact", async () => {
  await openSaved(savedFlow({ enabled: true }));
  api.enableFlow.mockRejectedValueOnce(new Error("Pause unavailable"));
  fireEvent.change(screen.getByLabelText("Automation name"), { target: { value: "Keep my edit" } });
  fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Pause unavailable");
  expect(screen.getByLabelText("Automation name")).toHaveValue("Keep my edit");
  expect(screen.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  expect(localStorage.getItem("retainai:onboarding-playbook")).toBe("1");
  expect(api.updateFlow).not.toHaveBeenCalled();
});

test("a failed list refresh after creation retains the saved ID and avoids duplicate creation", async () => {
  await openNew();
  api.listFlows.mockRejectedValueOnce(new Error("Refresh unavailable"));
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await said("Automation saved. The list could not refresh");
  fireEvent.click(screen.getByRole("button", { name: "Edit Untitled Automation" }));
  fireEvent.change(screen.getByLabelText("Automation name"), { target: { value: "Updated draft" } });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(api.updateFlow).toHaveBeenCalledTimes(1));
  expect(api.createFlow).toHaveBeenCalledTimes(1);
  expect(api.updateFlow.mock.calls[0][1]).toBe("new-1");
});

test("nested WhatsApp template validation blocks publication but allows saving a draft", async () => {
  await openSaved(savedFlow({ steps: [{ type: "if_no_reply", within_days: 2, then: [{ type: "send_whatsapp", text: "Hello" }] }] }));
  fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("step 1.1: select an approved WhatsApp template fallback");
  expect(api.updateFlow).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(api.updateFlow).toHaveBeenCalledTimes(1));
  expect(api.updateFlow.mock.calls[0][2].enabled).toBe(false);
});

test("list publication and pausing use the saved status endpoint", async () => {
  flows = [savedFlow()];
  show();
  const power = await screen.findByRole("switch", { name: "Follow up" });
  expect(power).not.toBeChecked();
  fireEvent.click(power);
  await said("“Follow up” is on.");
  expect(power).toBeChecked();
  expect(power).toBeEnabled();
  fireEvent.click(power);
  await said("“Follow up” is off.");
  expect(power).not.toBeChecked();
  expect(api.enableFlow.mock.calls).toEqual([[user.email, "flow-1", true], [user.email, "flow-1", false]]);
  expect(api.updateFlow).not.toHaveBeenCalled();
});

test("preview remains non-sending and live testing still requires confirmation", async () => {
  await openSaved();
  fireEvent.change(screen.getByLabelText("Client's email"), { target: { value: "customer@example.test" } });
  fireEvent.click(screen.getByRole("button", { name: "Preview", exact: true }));
  await screen.findByText("No actions would run.");
  expect(api.dryRun).toHaveBeenCalledWith(user.email, expect.objectContaining({ id: "flow-1" }), { lead_email: "customer@example.test" });
  expect(api.executeNow).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Send live test" }));
  expect(await dialog()).toHaveTextContent("customer@example.test");
  fireEvent.click(within(await dialog()).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(api.executeNow).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Send live test" }));
  fireEvent.click(within(await dialog()).getByRole("button", { name: "Send it now" }));
  await screen.findByText("Nothing ran.");
  expect(api.executeNow).toHaveBeenCalledWith(user.email, expect.objectContaining({ id: "flow-1" }), {
    lead_email: "customer@example.test", ignore_waits: true, ignore_quiet_hours: true, bypass_rate_limits: true,
  });
  expect(api.updateFlow).not.toHaveBeenCalled();
});

test("shows the original email with links and keeps only the edited copy on save and preview", async () => {
  await openSaved(savedFlow({ steps: [{ type: "send_email", subject: "Hi", html: "<p>Book <a href='{{booking_link}}'>here</a></p>" }] }));
  fireEvent.click(screen.getByRole("button", { name: /^Edit step 1:/ }));
  expect(screen.getByLabelText("Email body").value).toContain("[booking link]");
  fireEvent.change(screen.getByLabelText("Email body"), { target: { value: "New wording" } });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  fireEvent.click(await screen.findByRole("button", { name: "Edit Follow up" }));
  expect(flows[0].steps[0]).toEqual({ type: "send_email", subject: "Hi", body: "New wording" });
  api.dryRun.mockResolvedValue({ would: [{ type: "send_email", info: { html: "New wording" } }] });
  fireEvent.change(screen.getByLabelText("Client's email"), { target: { value: "client@example.test" } });
  fireEvent.click(screen.getByRole("button", { name: "Preview" }));
  expect(await screen.findByText(/New wording/, { selector: "span" })).toBeInTheDocument();
});

test("run history separates message outcomes", async () => {
  api.getHistory.mockResolvedValue({ history: [{ id: "run", status: "completed", messages_sent: 1,
    messages_skipped: 2, messages_failed: 3, messages_held: 0 }] });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "History" }));
  for (const label of ["1 sent", "2 skipped", "3 failed"]) {
    expect(await screen.findByText(label)).toBeInTheDocument();
  }
  expect(screen.queryByText("0 held")).not.toBeInTheDocument();
});

test("a held delivery explains the next step and never offers retry", async () => {
  api.getHistory.mockResolvedValue({ history: [{ id: "r", status: "failed", delivery_held: true,
    attempted_at: "2026-11-18T17:00:00Z", provider_id: "wamid.test", failure_reason: "Contact support." }] });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "History" }));
  expect(await screen.findByText(/Attempted/)).toHaveTextContent("wamid.test");
  expect(screen.getByText(/Contact support/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Retry run" })).not.toBeInTheDocument();
});

test("members can read automations and history without changing them", async () => {
  flows = [savedFlow()];
  api.getHistory.mockResolvedValue({ history: [{ id: "r", status: "failed" }] });
  show({ ...user, role: "member" });
  expect(await screen.findByText("Follow up")).toBeInTheDocument();
  for (const name of ["New automation", "Edit Follow up", "Settings"]) {
    expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
  }
  expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "History" }));
  await screen.findByText("Failed");
  expect(screen.queryByRole("button", { name: "Retry run" })).not.toBeInTheDocument();
});

test.each(["appointment-reminder", "cold-recovery-7d", "salon-lapsed", "home-review", "salon-review"])(
  "opens the exact %s playbook as a draft", async (id) => {
    localStorage.setItem("retainai:selected-playbook", id);
    api.getTemplates.mockResolvedValue({ templates: [
      savedFlow({ id: "wrong", name: "Appointment reminder review follow up inactive" }),
      savedFlow({ id, name: "Selected playbook" }),
    ] });
    show();
    expect(await screen.findByDisplayValue("Selected playbook")).toBeInTheDocument();
    expect(api.createFlow).not.toHaveBeenCalled();
  }
);

test("history and summary do not race for the same run lock", async () => {
  let release;
  api.getHistory.mockImplementation(() => new Promise((resolve) => { release = resolve; }));
  show();
  fireEvent.click(await screen.findByRole("button", { name: "History" }));
  await waitFor(() => expect(api.getHistory).toHaveBeenCalled());
  expect(api.getDashboard).not.toHaveBeenCalled();
  release({ history: [] });
  await waitFor(() => expect(api.getDashboard).toHaveBeenCalled());
});

test("leaving with unsaved changes asks first, and discarding keeps the saved automation", async () => {
  await openSaved();
  fireEvent.change(screen.getByLabelText("Automation name"), { target: { value: "Half an idea" } });
  fireEvent.click(screen.getByRole("button", { name: "All automations" }));
  expect(await dialog()).toHaveTextContent("Leave without saving?");
  fireEvent.click(within(await dialog()).getByRole("button", { name: "Keep editing" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(screen.getByLabelText("Automation name")).toHaveValue("Half an idea");
  fireEvent.click(screen.getByRole("button", { name: "All automations" }));
  fireEvent.click(within(await dialog()).getByRole("button", { name: "Discard changes" }));
  expect(await screen.findByRole("button", { name: "Edit Follow up" })).toBeInTheDocument();
  expect(api.updateFlow).not.toHaveBeenCalled();
});

test("leaving without changes does not ask", async () => {
  await openSaved();
  fireEvent.click(screen.getByRole("button", { name: "All automations" }));
  expect(await screen.findByRole("button", { name: "Edit Follow up" })).toHaveFocus();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("deleting asks first, and a failed delete puts the automation back with the reason", async () => {
  await openSaved();
  api.deleteFlow.mockRejectedValueOnce(new Error("Write unavailable"));
  fireEvent.click(screen.getByRole("button", { name: "Delete this automation" }));
  expect(api.deleteFlow).not.toHaveBeenCalled();
  fireEvent.click(within(await dialog()).getByRole("button", { name: "Delete" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Write unavailable");
  fireEvent.click(screen.getByRole("button", { name: "Edit Follow up" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete this automation" }));
  fireEvent.click(within(await dialog()).getByRole("button", { name: "Delete" }));
  expect(await screen.findByText("No automations yet")).toBeInTheDocument();
  expect(api.deleteFlow).toHaveBeenLastCalledWith(user.email, "flow-1");
});

test("a removed step can be put back where it was", async () => {
  const steps = [{ type: "wait", days: 1 }, { type: "add_tag", tag: "Waiting" }];
  await openSaved(savedFlow({ steps }));
  fireEvent.click(screen.getByRole("button", { name: /^Edit step 1:/ }));
  fireEvent.click(screen.getByRole("button", { name: "Remove", exact: true }));
  expect(screen.queryByRole("button", { name: /^Edit step 2:/ })).not.toBeInTheDocument();
  const undo = await screen.findByRole("button", { name: "Undo" });
  undo.focus();
  fireEvent.click(undo);
  expect(await screen.findByRole("button", { name: /^Edit step 2:/ })).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole("button", { name: /^Edit step 1:/ })).toHaveFocus());
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(api.updateFlow).toHaveBeenCalledTimes(1));
  expect(api.updateFlow.mock.calls[0][2].steps).toEqual(steps);
});

test("a list that could not load offers another try instead of looking empty", async () => {
  flows = [savedFlow()];
  api.listFlows.mockRejectedValueOnce(new Error("Service unavailable"));
  show();
  expect(await screen.findByRole("alert")).toHaveTextContent("Service unavailable");
  expect(screen.queryByText("No automations yet")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("Follow up")).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("a failed status check is not reported as paused", async () => {
  api.getHealth.mockRejectedValue(new Error("Offline"));
  show();
  expect(await screen.findByText("Scheduler status is unavailable.")).toBeInTheDocument();
  expect(screen.queryByText("Automatic sending is paused.")).not.toBeInTheDocument();
});

test("messages are written in words and saved with the codes the server fills in", async () => {
  await openSaved();
  fireEvent.click(screen.getByRole("button", { name: /^Edit step 1:/ }));
  const body = screen.getByLabelText("Email body");
  expect(body).toHaveValue("Hello [first name]");
  fireEvent.change(body, { target: { value: "Hello [First name], book at [booking link] [soon]" } });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(api.updateFlow).toHaveBeenCalledTimes(1));
  expect(api.updateFlow.mock.calls[0][2].steps[0].body).toBe("Hello {{lead.first_name}}, book at {{booking_link}} [soon]");
});

test("a removed step inside a check can be put back too", async () => {
  const steps = [{ type: "if_no_reply", within_days: 2, then: [{ type: "add_tag", tag: "Quiet" }, { type: "wait", days: 1 }] }];
  await openSaved(savedFlow({ steps }));
  fireEvent.click(screen.getByRole("button", { name: /^Edit step 1:/ }));
  fireEvent.click(screen.getByRole("button", { name: /^Edit step 1\.1:/ }));
  fireEvent.click(screen.getAllByRole("button", { name: "Remove", exact: true })[0]);
  expect(screen.queryByRole("button", { name: /^Edit step 1\.2:/ })).not.toBeInTheDocument();
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  expect(await screen.findByRole("button", { name: /^Edit step 1\.2:/ })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(api.updateFlow).toHaveBeenCalledTimes(1));
  expect(api.updateFlow.mock.calls[0][2].steps).toEqual(steps);
});

const twoChecks = (...first) => [
  { type: "if_no_reply", within_days: 2, then: first },
  { type: "if_no_booking", within_days: 5, then: [{ type: "wait", days: 1 }] },
];
async function removeInsideFirstCheck() {
  fireEvent.click(screen.getByRole("button", { name: /^Edit step 1:/ }));
  fireEvent.click(screen.getByRole("button", { name: /^Edit step 1\.1:/ }));
  fireEvent.click(screen.getAllByRole("button", { name: "Remove", exact: true })[0]);
}

test("a removed step goes back inside its own check after that check has moved and changed", async () => {
  const [first, second] = twoChecks({ type: "add_tag", tag: "Quiet" });
  await openSaved(savedFlow({ steps: [first, second] }));
  await removeInsideFirstCheck();
  fireEvent.click(screen.getByRole("button", { name: "Move down" }));
  fireEvent.change(screen.getByLabelText("Look back how many days?"), { target: { value: "4" } });
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  expect(await screen.findByRole("button", { name: /^Edit step 2\.1:/ })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(api.updateFlow).toHaveBeenCalledTimes(1));
  expect(api.updateFlow.mock.calls[0][2].steps).toEqual([second, { ...first, within_days: 4 }]);
});

test("a step inside a check inside another one goes back to the same place", async () => {
  const inner = { type: "if_no_booking", within_days: 5, then: [{ type: "add_tag", tag: "Quiet" }] };
  const steps = [{ type: "if_no_reply", within_days: 2, then: [inner] }, { type: "wait", days: 1 }];
  await openSaved(savedFlow({ steps }));
  fireEvent.click(screen.getByRole("button", { name: /^Edit step 1:/ }));
  fireEvent.click(screen.getByRole("button", { name: /^Edit step 1\.1:/ }));
  fireEvent.click(screen.getByRole("button", { name: /^Edit step 1\.1\.1:/ }));
  fireEvent.click(screen.getAllByRole("button", { name: "Remove", exact: true })[0]);
  fireEvent.click(screen.getByRole("button", { name: "Move down" }));
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  expect(await screen.findByRole("button", { name: /^Edit step 2\.1\.1:/ })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(api.updateFlow).toHaveBeenCalledTimes(1));
  expect(api.updateFlow.mock.calls[0][2].steps).toEqual([steps[1], steps[0]]);
});

test("a removed step whose check is gone is not put into another one", async () => {
  const notify = vi.fn();
  useNotify.mockReturnValue(notify);
  await openSaved(savedFlow({ steps: twoChecks({ type: "add_tag", tag: "Quiet" }) }));
  await removeInsideFirstCheck();
  const { undo } = notify.mock.calls[0][1];
  fireEvent.click(screen.getByRole("button", { name: "Remove", exact: true }));
  await expect(undo()).rejects.toThrow("Step 1.1 could not be put back. The check it was in has been removed.");
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(api.updateFlow).toHaveBeenCalledTimes(1));
  expect(api.updateFlow.mock.calls[0][2].steps).toEqual(twoChecks().slice(1));
});

test("a step being edited inside a check stays open when the one before it is put back", async () => {
  await openSaved(savedFlow({ steps: [{ type: "if_no_reply", within_days: 2, then: [{ type: "wait", hours: 5 }, { type: "wait", hours: 9 }] }] }));
  await removeInsideFirstCheck();
  fireEvent.click(screen.getByRole("button", { name: /^Edit step 1\.1: Wait 9 hours/ }));
  fireEvent.change(screen.getByLabelText("Hours"), { target: { value: "10" } });
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  expect(await screen.findByRole("button", { name: /^Edit step 1\.2: Wait 10 hours/ })).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("button", { name: /^Edit step 1\.1: Wait 5 hours/ })).toHaveAttribute("aria-expanded", "false");
  expect(screen.getByLabelText("Hours")).toHaveValue(10);
});

test("a wait can be part of a day, an hour or a minute, and a count stays whole", async () => {
  await openSaved(savedFlow({ steps: [{ type: "wait", hours: 24 }, { type: "if_no_reply", within_days: 2, then: [] }] }));
  fireEvent.click(screen.getByRole("button", { name: /^Edit step 1:/ }));
  fireEvent.change(screen.getByLabelText("Days"), { target: { value: "0.5" } });
  fireEvent.change(screen.getByLabelText("Hours"), { target: { value: "1.5" } });
  fireEvent.click(screen.getByRole("button", { name: /^Edit step 2:/ }));
  expect(screen.getByRole("button", { name: /^Edit step 1:/ })).toHaveTextContent("Wait 0.5 days and 1.5 hours");
  fireEvent.change(screen.getByLabelText("Look back how many days?"), { target: { value: "3.5" } });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(api.updateFlow).toHaveBeenCalledTimes(1));
  expect(api.updateFlow.mock.calls[0][2].steps).toEqual([{ type: "wait", days: 0.5, hours: 1.5 }, { type: "if_no_reply", within_days: 3, then: [] }]);
});

test.each([["created", null], ["updated", savedFlow()]])("an automation that was %s is not kept as unsaved when the page is left before the list reloads", async (_, before) => {
  flows = before ? [copy(before)] : [];
  const view = show();
  fireEvent.click(await screen.findByRole("button", { name: before ? "Edit Follow up" : "New automation" }));
  fireEvent.change(screen.getByLabelText("Automation name"), { target: { value: "Check in" } });
  api.listFlows.mockImplementationOnce(() => new Promise(() => {}));
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(api.listFlows).toHaveBeenCalledTimes(2));
  view.unmount();
  show();
  expect(await screen.findByRole("button", { name: "Edit Check in" })).toBeInTheDocument();
  expect(screen.queryByLabelText("Automation name")).not.toBeInTheDocument();
});

const waitsForItsSave = async () => {
  await waitFor(() => expect(api.getProfile).toHaveBeenCalledTimes(2));
  expect(screen.getByText("Loading automations…")).toBeInTheDocument();
  expect(screen.queryByLabelText("Automation name")).not.toBeInTheDocument();
};

test.each([["a new", null], ["a saved", savedFlow()]])("%s automation left while it is being saved comes back saved, once", async (_, before) => {
  flows = before ? [copy(before)] : [];
  const write = api[before ? "updateFlow" : "createFlow"];
  const real = write.getMockImplementation();
  let answer;
  write.mockImplementationOnce((...sent) => new Promise((resolve) => { answer = () => resolve(real(...sent)); }));
  let view = show();
  fireEvent.click(await screen.findByRole("button", { name: before ? "Edit Follow up" : "New automation" }));
  fireEvent.change(screen.getByLabelText("Automation name"), { target: { value: "Check in" } });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
  view.unmount();
  view = show();
  await waitsForItsSave();
  answer();
  fireEvent.click(await screen.findByRole("button", { name: "Edit Check in" }));
  expect(flows).toHaveLength(1);
  expect(screen.getByText("Everything is saved.")).toBeInTheDocument();
  // Once for each page: two at the same time are refused.
  expect(api.listFlows).toHaveBeenCalledTimes(2);
});

test("an answer that comes very late does not clear what was written since, and the next save is the same automation", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout"] });
  try {
    let answer;
    api.createFlow.mockImplementationOnce(() => new Promise((resolve) => { answer = () => resolve({ flow: copy(api.createFlow.mock.calls[0][1]) }); }));
    let view = show();
    fireEvent.click(await screen.findByRole("button", { name: "New automation" }));
    fireEvent.change(screen.getByLabelText("Automation name"), { target: { value: "Check in" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(api.createFlow).toHaveBeenCalledTimes(1));
    view.unmount();
    view = show();
    await waitsForItsSave();
    await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
    fireEvent.change(await screen.findByLabelText("Automation name"), { target: { value: "Check in, softer" } });
    await act(async () => { answer(); });
    view.unmount();
    show();
    expect(await screen.findByLabelText("Automation name")).toHaveValue("Check in, softer");
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(api.createFlow).toHaveBeenCalledTimes(2));
    expect(api.createFlow.mock.calls[1][1].id).toBe(api.createFlow.mock.calls[0][1].id);
  } finally {
    vi.useRealTimers();
  }
});

test("a new automation left while it is being saved comes back as a draft when the save is refused", async () => {
  let refuse;
  api.createFlow.mockImplementationOnce(() => new Promise((_, reject) => { refuse = () => reject(new Error("Write unavailable")); }));
  const view = show();
  fireEvent.click(await screen.findByRole("button", { name: "New automation" }));
  fireEvent.change(screen.getByLabelText("Automation name"), { target: { value: "Check in" } });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(api.createFlow).toHaveBeenCalledTimes(1));
  view.unmount();
  show();
  await waitsForItsSave();
  refuse();
  expect(await screen.findByLabelText("Automation name")).toHaveValue("Check in");
  expect(screen.getByText("Not saved yet.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await said("Draft saved");
  const [first, second] = api.createFlow.mock.calls.map(([, flow]) => flow.id);
  expect(first).toBeTruthy();
  expect(second).toBe(first);
});

test("a new automation whose saved answer was lost is updated, not made again, after a reload", async () => {
  api.createFlow.mockImplementationOnce(async (_, flow) => {
    flows.push(copy(flow));
    throw new Error("Failed to fetch");
  });
  const view = show();
  fireEvent.click(await screen.findByRole("button", { name: "New automation" }));
  fireEvent.change(screen.getByLabelText("Automation name"), { target: { value: "Check in" } });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("RetainAI could not be reached. Check your connection and try again.");
  view.unmount();
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(api.updateFlow).toHaveBeenCalledWith(user.email, flows[0].id, expect.objectContaining({ name: "Check in" })));
  expect(api.createFlow).toHaveBeenCalledTimes(1);
});

test("a step put back while the rest is being saved is not lost", async () => {
  let answer;
  await openSaved(savedFlow({ steps: [{ type: "wait", days: 1 }, { type: "add_tag", tag: "Quiet" }] }));
  fireEvent.click(screen.getByRole("button", { name: /^Edit step 2:/ }));
  fireEvent.click(screen.getByRole("button", { name: "Remove", exact: true }));
  const real = api.updateFlow.getMockImplementation();
  api.updateFlow.mockImplementationOnce((...sent) => new Promise((resolve) => { answer = () => resolve(real(...sent)); }));
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(api.updateFlow).toHaveBeenCalledTimes(1));
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  await screen.findByRole("button", { name: /^Edit step 2:/ });
  answer();
  // A phone has no room for the line beside the buttons, so the notice says it too.
  await said("Draft saved. It will not run until you turn it on. The step you put back is not saved yet.");
  expect(await screen.findByText("You have unsaved changes.")).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole("button", { name: "Save draft" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(flows[0].steps).toHaveLength(2));
  await waitFor(() => expect(screen.queryByLabelText("Automation name")).toBeNull());
  await said("Draft saved. It will not run until you turn it on.");
  expect(screen.queryByText(/The step you put back/)).toBeNull();
});

describe("once Automations is left", () => {
  const App = ({ here }) => <NoticeProvider>{here ? <Automations user={user} /> : <h1>Today</h1>}</NoticeProvider>;
  const later = (write) => {
    let answer;
    write.mockImplementationOnce(() => new Promise((resolve, reject) => { answer = { resolve, reject }; }));
    return () => answer;
  };
  const refused = () => Object.assign(new Error("Write unavailable"), { status: 500 });

  test.each([
    ["refused", () => refused(), "“Follow up” is still on. Write unavailable."],
    ["lost", () => new TypeError("Failed to fetch"), "“Follow up” may still be on. RetainAI could not be reached. Check your connection and try again."],
  ])("a turn-off that is %s says so on the page that is open", async (_how, error, words) => {
    flows = [savedFlow({ enabled: true })];
    const answer = later(api.enableFlow);
    const view = render(<App here />);
    fireEvent.click(await screen.findByRole("switch", { name: /Follow up/ }));
    await waitFor(() => expect(api.enableFlow).toHaveBeenCalledTimes(1));
    view.rerender(<App />);
    await act(async () => answer().reject(error()));
    expect(screen.getByText(words)).toBeInTheDocument();
  });

  test("a save that is refused says so and that the changes are kept", async () => {
    flows = [savedFlow()];
    const answer = later(api.updateFlow);
    const view = render(<App here />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Follow up" }));
    fireEvent.change(screen.getByLabelText("Automation name"), { target: { value: "Check in" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(api.updateFlow).toHaveBeenCalledTimes(1));
    view.rerender(<App />);
    await act(async () => answer().reject(refused()));
    expect(screen.getByText("“Check in” was not saved. Write unavailable. Your changes are still in Automations.")).toBeInTheDocument();
    view.rerender(<App here />);
    expect(await screen.findByLabelText("Automation name")).toHaveValue("Check in");
  });

  test("a step put back during the save is there on return, not saved yet", async () => {
    flows = [savedFlow({ steps: [{ type: "wait", days: 1 }, { type: "add_tag", tag: "Quiet" }] })];
    const real = api.updateFlow.getMockImplementation();
    const answer = later(api.updateFlow);
    const view = render(<App here />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Follow up" }));
    fireEvent.click(screen.getByRole("button", { name: /^Edit step 2:/ }));
    fireEvent.click(screen.getByRole("button", { name: "Remove", exact: true }));
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(api.updateFlow).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await screen.findByRole("button", { name: /^Edit step 2:/ });
    view.rerender(<App />);
    await act(async () => answer().resolve(real(...api.updateFlow.mock.calls[0])));
    expect(flows[0].steps).toHaveLength(1);
    view.rerender(<App here />);
    expect(await screen.findByRole("button", { name: /^Edit step 2:/ })).toBeInTheDocument();
    expect(screen.getByText("You have unsaved changes.")).toBeInTheDocument();
  });
});

test("edits are still there after a trip to another section, until they are discarded", async () => {
  flows = [savedFlow()];
  let view = show();
  fireEvent.click(await screen.findByRole("button", { name: "Edit Follow up" }));
  fireEvent.change(screen.getByLabelText("Automation name"), { target: { value: "Half an idea" } });
  view.unmount();
  view = show();
  expect(await screen.findByLabelText("Automation name")).toHaveValue("Half an idea");
  await said("Your unsaved changes to “Half an idea” are still here.");
  fireEvent.click(screen.getByRole("button", { name: "All automations" }));
  fireEvent.click(within(await dialog()).getByRole("button", { name: "Discard changes" }));
  expect(await screen.findByRole("button", { name: "Edit Follow up" })).toBeInTheDocument();
  view.unmount();
  show();
  expect(await screen.findByRole("button", { name: "Edit Follow up" })).toBeInTheDocument();
  expect(api.updateFlow).not.toHaveBeenCalled();
});

test("one account's unsaved edits are not shown to another", async () => {
  sessionStorage.setItem("retainai:automation-draft", JSON.stringify({ userEmail: "other@example.com", flow: savedFlow({ name: "Private" }), opened: "" }));
  show();
  expect(await screen.findByText("No automations yet")).toBeInTheDocument();
  expect(screen.queryByDisplayValue("Private")).not.toBeInTheDocument();
});

test("an automation that is on has nothing to save until something changes", async () => {
  await openSaved(savedFlow({ enabled: true }));
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Automation name"), { target: { value: "Follow up soon" } });
  expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
});

test("an unknown client email is explained in plain words", async () => {
  api.dryRun.mockRejectedValue(new Error("Lead not found for this user"));
  await openSaved();
  fireEvent.change(screen.getByLabelText("Client's email"), { target: { value: "nobody@example.test" } });
  fireEvent.click(screen.getByRole("button", { name: "Preview" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("No client has that email address.");
});

test("what happened names each action and gives the reason a message was not sent", async () => {
  const at = "2026-11-18T17:00:00Z";
  api.getHistory.mockResolvedValue({ history: [{ id: "r", status: "completed", events: [
    { type: "started", label: "Automation started", at },
    { type: "completed", action: "ai_draft", label: "Ai Draft completed", at },
    { type: "skipped", action: "send_email", label: "Send Email skipped. Customer has no email address.", at },
    { type: "completed", label: "Automation completed", at },
  ] }] });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "History" }));
  fireEvent.click(await screen.findByRole("button", { name: /^What happened/ }));
  expect(screen.getByText("AI draft written")).toBeInTheDocument();
  expect(screen.getByText(/^Email skipped\. .*no email address/)).not.toHaveTextContent("Customer");
  expect(screen.getAllByText("Finished")).toHaveLength(1);
});

test("a failed run can be queued again, and the keyboard stays with it", async () => {
  let status = "failed";
  api.getHistory.mockImplementation(async () => ({ history: [{ id: "r", flow_id: "flow-1", run_key: "key", status }] }));
  api.retryRun.mockImplementation(async () => { status = "running"; return { ok: true }; });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "History" }));
  const retry = await screen.findByRole("button", { name: "Retry run" });
  await waitFor(() => expect(screen.getByRole("button", { name: "Refresh" })).not.toHaveAttribute("aria-disabled"));
  retry.focus();
  fireEvent.click(retry);
  await said("Set to try again.");
  expect(api.retryRun).toHaveBeenCalledWith(user.email, "flow-1", "key");
  await waitFor(() => expect(screen.getByRole("button", { name: /^What happened/ })).toHaveFocus());
});

test("WhatsApp templates that could not load are asked for again before turning on", async () => {
  api.getWATemplates.mockRejectedValueOnce(new Error("Meta is unavailable")).mockResolvedValue({ templates: [
    { name: "check_in", language: "en_US", status: "APPROVED", body_text: "Hello", body_param_count: 0 },
  ] });
  await openSaved(savedFlow({ steps: [{ type: "send_whatsapp", text: "Hello", template: { name: "check_in", language: "en_US", params: [] } }] }));
  fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
  await said("“Follow up” is on.");
  expect(api.getWATemplates).toHaveBeenCalledTimes(2);
  expect(api.updateFlow.mock.calls[0][2].enabled).toBe(true);
});

test("an automation without WhatsApp turns on without waiting for its templates", async () => {
  api.getWATemplates.mockReturnValue(new Promise(() => {}));
  await openSaved();
  fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
  await said("“Follow up” is on.");
});

test("Escape closes the list of steps to add and goes back to its button", async () => {
  await openSaved();
  fireEvent.click(screen.getByRole("button", { name: "Add step" }));
  fireEvent.keyDown(screen.getByRole("heading", { name: "Add a step" }), { key: "Escape" });
  expect(screen.getByRole("button", { name: "Add step" })).toHaveFocus();
});

test("a new WhatsApp step uses the AI draft only when there is one", async () => {
  await openSaved(savedFlow({ steps: [] }));
  addStep("Send WhatsApp");
  expect(screen.getByLabelText("WhatsApp message").value).toMatch(/^Hi \[first name\]/);
  expect(screen.queryByText(/is empty here/)).not.toBeInTheDocument();
  addStep("Draft with AI");
  addStep("Send WhatsApp");
  expect(screen.getByLabelText("WhatsApp message")).toHaveValue("[AI draft]");
});

const linked = "Book here: {{booking_link}}";
const settingsField = () => screen.findByLabelText("Booking link");
const refusal = (validation_errors) => Object.assign(new Error("This automation cannot be turned on yet."), { status: 422, data: { validation_errors } });

test("a message with no booking link behind it cannot be turned on, and the way to add one keeps the edits", async () => {
  api.saveProfile.mockImplementation(async (_, profile) => ({ profile }));
  await openNew();
  fireEvent.change(screen.getByLabelText("Automation name"), { target: { value: "Check in" } });
  fireEvent.click(screen.getByRole("radio", { name: "A client goes quiet" }));
  addStep("Send email");
  expect(screen.getByText(/^This message needs your booking link/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("Before turning this on: add your booking link in Automations, under Settings. Step 1 cannot be sent without it.");
  expect(api.createFlow).not.toHaveBeenCalled();

  fireEvent.click(within(alert).getByRole("button", { name: "Add booking link" }));
  const field = await settingsField();
  expect(field).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: "Back to “Check in”" }));
  expect(screen.getByLabelText("Automation name")).toHaveValue("Check in");
  expect(screen.getByLabelText("Email body")).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Add booking link" }));
  fireEvent.change(await settingsField(), { target: { value: "https://example.com/book" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await said("Settings saved.");
  expect(screen.getByLabelText("Automation name")).toHaveValue("Check in");
  expect(screen.queryByText(/needs your booking link/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
  await said("“Check in” is on.");
  expect(api.createFlow.mock.calls[0][1]).toMatchObject({ enabled: true, trigger: { type: "no_reply" } });
});

test("the workspace's own name is shown as what is used, and saving another setting does not store it", async () => {
  api.getProfile.mockResolvedValue({ profile: { business_name: "", workspace_business_name: "Maple Hair" } });
  api.saveProfile.mockImplementation(async (_, { business_name, booking_link }) => ({ profile: { business_name, booking_link } }));
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
  const name = screen.getByLabelText("Business name");
  expect(name).toHaveValue("");
  expect(name).toHaveAccessibleDescription("Leave this empty to use “Maple Hair”, your business name in Settings, under Profile.");
  fireEvent.change(await settingsField(), { target: { value: "https://example.com/book" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByRole("button", { name: "Saved" });
  expect(api.saveProfile.mock.calls[0][1]).toMatchObject({ business_name: "", booking_link: "https://example.com/book" });
  expect(name).toHaveAccessibleDescription(/“Maple Hair”/);
});

test("a saved time zone is asked for again by every other page", async () => {
  api.saveProfile.mockImplementation(async (_, form) => ({ profile: form }));
  const changed = vi.fn();
  window.addEventListener("appointments:changed", changed);
  try {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
    fireEvent.change(screen.getByLabelText("Time zone"), { target: { value: "America/Vancouver" } });
    expect(changed).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("button", { name: "Saved" });
    expect(api.saveProfile.mock.calls[0][1].timezone).toBe("America/Vancouver");
    expect(changed).toHaveBeenCalledTimes(1);
  } finally {
    window.removeEventListener("appointments:changed", changed);
  }
});

test("the list says which steps wait for the booking link and opens its field", async () => {
  flows = [
    savedFlow({ id: "off", name: "Off one", steps: [{ type: "add_tag" }, { type: "if_no_reply", then: [{ type: "send_email", body: linked }] }] }),
    savedFlow({ id: "on", name: "On one", enabled: true, steps: [{ type: "send_email", body: linked }, { type: "send_whatsapp", text: "Hello", template: { name: "check_in", params: ["{{booking_link}}"] } }] }),
  ];
  show();
  await screen.findByRole("heading", { name: "Off one" });
  const row = (name) => screen.getAllByRole("listitem").find((item) => within(item).queryByRole("heading", { name }));
  expect(row("Off one")).toHaveTextContent("Not ready to turn on. Add your booking link in Automations, under Settings. Step 2.1 cannot be sent without it.");
  expect(row("On one")).toHaveTextContent("Steps 1 and 2 are not sent until you add your booking link.");
  fireEvent.click(screen.getByRole("switch", { name: "Off one" }));
  const alert = await screen.findByRole("alert");
  expect(api.enableFlow).not.toHaveBeenCalled();
  fireEvent.click(within(alert).getByRole("button", { name: "Add booking link" }));
  expect(await settingsField()).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: "Automations" }));
  expect(row("On one")).toBeInTheDocument();
});

test("without a mailing address no email automation looks ready, and one that is on says it sends nothing", async () => {
  flows = [
    savedFlow({ id: "off", name: "Off one", steps: [{ type: "send_email", body: "Hello" }] }),
    savedFlow({ id: "on", name: "On one", enabled: true, steps: [{ type: "send_email", body: "Hello" }] }),
    savedFlow({ id: "owner", name: "Owner one", steps: [{ type: "push_owner", title: "Look", message: "Now" }] }),
  ];
  const openAddress = vi.fn();
  const { unmount } = show({ ...user, mailingAddress: "" }, { onOpenBusinessSettings: openAddress });
  await screen.findByRole("heading", { name: "Off one" });
  const row = (name) => screen.getAllByRole("listitem").find((item) => within(item).queryByRole("heading", { name }));
  expect(row("Off one")).toHaveTextContent("Not ready to turn on. Add your business mailing address in Settings, under Profile. Step 1 cannot be sent without it.");
  expect(row("On one")).toHaveTextContent("Step 1 is not sent until you add your business mailing address.");
  expect(row("Owner one")).toHaveTextContent("Ready to turn on.");
  fireEvent.click(screen.getByRole("switch", { name: "Off one" }));
  fireEvent.click(within(await screen.findByRole("alert")).getByRole("button", { name: "Add mailing address" }));
  expect(api.enableFlow).not.toHaveBeenCalled();
  expect(openAddress).toHaveBeenCalledTimes(1);
  unmount();

  // Not known is not the same as missing.
  show(user);
  await screen.findByRole("heading", { name: "Off one" });
  expect(row("Off one")).toHaveTextContent("Ready to turn on.");
});

test("an AI draft needs the booking link only after the triggers that put it in", async () => {
  await openSaved(savedFlow({ steps: [{ type: "ai_draft" }, { type: "send_email", subject: "Hello", body: "{{last_ai_text}}" }] }));
  fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("add your booking link in Automations, under Settings. Step 2 cannot be sent without it.");
  expect(api.updateFlow).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /^Edit when it starts/ }));
  fireEvent.click(screen.getByRole("radio", { name: "A new client is added" }));
  fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
  await said("“Follow up” is on.");
});

test("what the server will not turn on is said in this page's words", async () => {
  api.getProfile.mockResolvedValue({ profile: { booking_link: "https://example.com/book" } });
  api.updateFlow.mockRejectedValueOnce(refusal([
    "step 2 -> step 1: add your booking link in Automations, under Settings.",
    "WhatsApp templates could not be verified with Meta. Try again before activating the flow.",
  ]));
  await openSaved();
  fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /^Before turning this on: step 2\.1: add your booking link in Automations, under Settings\. Your WhatsApp templates could not be checked\. Try again shortly\.$/
  );
});

test("a preview names the missing booking link instead of printing a code", async () => {
  api.dryRun.mockResolvedValue({ would: [{ type: "send_email", status: "would_send", info: {
    subject: "Hello", html: "Book here: [missing] add your booking link in Automations &gt; Settings",
  } }] });
  await openSaved();
  fireEvent.change(screen.getByLabelText("Client's email"), { target: { value: "customer@example.test" } });
  fireEvent.click(screen.getByRole("button", { name: "Preview" }));
  expect(await screen.findByText("Book here: [booking link]")).toBeInTheDocument();
  expect(screen.getByText("Not sent until you add your booking link in Automations, under Settings.")).toBeInTheDocument();
});

test("pressing the answer twice sends one live test", async () => {
  api.executeNow.mockReturnValue(new Promise(() => {}));
  await openSaved();
  fireEvent.change(screen.getByLabelText("Client's email"), { target: { value: "customer@example.test" } });
  fireEvent.click(screen.getByRole("button", { name: "Send live test" }));
  const yes = within(await dialog()).getByRole("button", { name: "Send it now" });
  fireEvent.click(yes);
  fireEvent.click(yes);
  expect(api.executeNow).toHaveBeenCalledTimes(1);
});

test("a refused save gives the keyboard its place back without moving the page", async () => {
  let refuse;
  api.updateFlow.mockReturnValue(new Promise((_, reject) => { refuse = reject; }));
  await openSaved();
  const button = screen.getByRole("button", { name: "Turn on" });
  button.focus();
  fireEvent.click(button);
  await waitFor(() => expect(api.updateFlow).toHaveBeenCalled());
  button.blur();
  const focus = vi.spyOn(button, "focus");
  refuse(new Error("Not now"));
  await screen.findByRole("alert");
  await waitFor(() => expect(focus).toHaveBeenCalledWith({ preventScroll: true }));
});

describe("a second automation that would send the same client the same kind of message", () => {
  const reminder = (id, name, more = {}) => savedFlow({
    id, name, trigger: { type: "appointment_reminder", within_hours: 24 },
    steps: [{ type: "send_email", subject: "Tomorrow", body: "See you tomorrow" }], ...more,
  });

  test("the switch in the list asks first and names the one that is on", async () => {
    flows = [reminder("mine", "Riley's reminder", { enabled: true }), reminder("second", "Reminder the day before")];
    show();
    const power = await screen.findByRole("switch", { name: "Reminder the day before" });
    fireEvent.click(power);
    const asked = await dialog();
    expect(asked).toHaveTextContent("Turn this on too?");
    expect(asked).toHaveTextContent("“Riley's reminder” is already on. The day before a booking, the same client can get an email from each.");
    fireEvent.click(within(asked).getByRole("button", { name: "Keep it off" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(power).not.toBeChecked();
    expect(api.enableFlow).not.toHaveBeenCalled();

    fireEvent.click(power);
    fireEvent.click(within(await dialog()).getByRole("button", { name: "Turn on anyway" }));
    await said("“Reminder the day before” is on.");
    expect(api.enableFlow.mock.calls).toEqual([[user.email, "second", true]]);
  });

  test("turning on a new one from the builder asks before anything is saved", async () => {
    flows = [reminder("mine", "Riley's reminder", { enabled: true })];
    localStorage.setItem("retainai:selected-playbook", "appointment-reminder");
    api.getTemplates.mockResolvedValue({ templates: [reminder("appointment-reminder", "Reminder the day before")] });
    show();
    await screen.findByDisplayValue("Reminder the day before");
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    expect(await dialog()).toHaveTextContent("“Riley's reminder” is already on.");
    expect(api.createFlow).not.toHaveBeenCalled();
    fireEvent.click(within(await dialog()).getByRole("button", { name: "Turn on anyway" }));
    await waitFor(() => expect(api.createFlow).toHaveBeenCalledTimes(1));
    expect(api.createFlow.mock.calls[0][1]).toMatchObject({ name: "Reminder the day before", enabled: true });
  });

  test("saving one that is on asks only when the edit makes it a second one", async () => {
    flows = [reminder("mine", "Riley's reminder", { enabled: true }), savedFlow({ enabled: true })];
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Edit Follow up" }));
    fireEvent.click(screen.getByRole("button", { name: /^Edit when it starts/ }));
    fireEvent.click(screen.getByRole("radio", { name: "It is the day before a booking" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await dialog()).toHaveTextContent("Keep both on?");
    fireEvent.click(within(await dialog()).getByRole("button", { name: "Save anyway" }));
    await waitFor(() => expect(api.updateFlow).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    // Both are on now, so the next edit is not asked about again.
    fireEvent.click(await screen.findByRole("button", { name: "Edit Follow up" }));
    fireEvent.change(screen.getByLabelText("Automation name"), { target: { value: "Second reminder" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.updateFlow).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  test.each([
    ["is off", reminder("mine", "Mine")],
    ["starts at another moment", savedFlow({ id: "mine", name: "Mine", enabled: true })],
    ["only tells the owner", reminder("mine", "Mine", { enabled: true, steps: [{ type: "push_owner", title: "Tomorrow", message: "A booking" }] })],
  ])("nothing is asked when the other one %s", async (_, other) => {
    flows = [other, reminder("second", "Reminder the day before")];
    show();
    fireEvent.click(await screen.findByRole("switch", { name: "Reminder the day before" }));
    await said("“Reminder the day before” is on.");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  test("a message that waits behind a condition counts too", async () => {
    const later = [{ type: "if_no_reply", within_days: 2, then: [{ type: "send_email", subject: "Hi", body: "Still there?" }] }];
    flows = [reminder("mine", "Riley's reminder", { enabled: true, steps: later }), reminder("second", "Reminder the day before")];
    show();
    fireEvent.click(await screen.findByRole("switch", { name: "Reminder the day before" }));
    expect(await dialog()).toHaveTextContent("“Riley's reminder” is already on.");
  });

  test("clients who have been quiet for a different number of days are not the same moment", async () => {
    flows = [savedFlow({ id: "week", name: "After a week", enabled: true, trigger: { type: "no_reply", days: 7 } }), savedFlow()];
    show();
    fireEvent.click(await screen.findByRole("switch", { name: "Follow up" }));
    await said("“Follow up” is on.");
  });
});

test("a link to a saved automation opens that one, not a new copy", async () => {
  flows = [savedFlow({ id: "other", name: "Another" }), savedFlow({ enabled: true })];
  localStorage.setItem("retainai:selected-playbook", "flow-1");
  show();
  expect(await screen.findByDisplayValue("Follow up")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Turn off" })).toBeInTheDocument();
  expect(localStorage.getItem("retainai:selected-playbook")).toBeNull();
  expect(api.createFlow).not.toHaveBeenCalled();
});

test("a link to an automation with unsaved changes opens it with them, and leaves out another one's", async () => {
  flows = [savedFlow({ id: "other", name: "Another" }), savedFlow({ enabled: true })];
  let view = show();
  fireEvent.click(await screen.findByRole("button", { name: "Edit Follow up" }));
  fireEvent.change(screen.getByLabelText("Automation name"), { target: { value: "Follow up, softer" } });
  view.unmount();

  const draft = sessionStorage.getItem("retainai:automation-draft");
  localStorage.setItem("retainai:selected-playbook", "flow-1");
  view = show();
  expect(await screen.findByDisplayValue("Follow up, softer")).toBeInTheDocument();
  view.unmount();

  sessionStorage.setItem("retainai:automation-draft", draft);
  localStorage.setItem("retainai:selected-playbook", "other");
  show();
  expect(await screen.findByDisplayValue("Another")).toBeInTheDocument();
});

test("a save repeated after someone else changed the automation keeps theirs, until it is pressed again", async () => {
  const theirs = (flow) => ({ ...copy(flow), name: "Check in, by Nia", made_as: "x" });
  api.createFlow.mockImplementationOnce(async (_, flow) => {
    flows = [theirs(flow)];
    throw Object.assign(new Error("This automation was changed after it was first saved, so your version was not saved."), { data: { code: "automation_changed", flow: flows[0] } });
  });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "New automation" }));
  fireEvent.change(screen.getByLabelText("Automation name"), { target: { value: "Check in" } });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("so your version was not saved. Save again to replace the other version, or close this to keep it.");
  expect(screen.getByLabelText("Automation name")).toHaveValue("Check in");
  expect(api.updateFlow).not.toHaveBeenCalled();
  expect(screen.getByText("You have unsaved changes.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(api.updateFlow).toHaveBeenCalledWith(user.email, flows[0].id, expect.objectContaining({ name: "Check in" })));
  expect(api.createFlow).toHaveBeenCalledTimes(1);
});
