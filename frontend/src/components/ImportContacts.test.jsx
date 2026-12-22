import { vi } from "vitest";
import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ImportContacts from "./ImportContacts";

const user = { email: "owner@example.com" };

const preview = {
  format: "vcard",
  preset: { key: "vcard", label: "vCard (Apple, iCloud, Outlook, Android, WhatsApp)" },
  headers: ["Full name", "Email", "Phone"],
  mapping: { name: "Full name", email: "Email", phone: "Phone" },
  rows: [
    { raw: { "Full name": "Jordan Rivera", Email: "jordan@example.com", Phone: "(416) 555-0101" }, selected: true },
    { raw: { "Full name": "No Contact", Email: "", Phone: "" }, selected: true },
  ],
  outcomes: [
    { index: 0, status: "imported", reason: "", contact: { name: "Jordan Rivera", email: "jordan@example.com", phone: "+14165550101" } },
    { index: 1, status: "invalid", reason: "missing_email_or_phone" },
  ],
  summary: { imported: 1, updated: 0, merged: 0, skipped: 0, invalid: 1, warnings: 0 },
  total_rows: 2, truncated: false, max_rows: 5000,
  reasons: { missing_email_or_phone: "No valid email or phone" },
};

function json(body, status = 200) {
  return Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });
}

let calls;
function mockApi(overrides = {}) {
  calls = [];
  global.fetch = vi.fn((url, options = {}) => {
    const path = String(url).replace(/^.*\/api\//, "");
    calls.push({ path, options, body: typeof options.body === "string" ? JSON.parse(options.body) : options.body });
    if (overrides[path]) return overrides[path](options);
    if (path.startsWith("import/history")) return json({ imports: [] });
    if (path.startsWith("google/status")) return json({ google_connected: false, leads_count: 3 });
    if (path === "import/file/preview") return json(preview);
    if (path === "import/file/commit") {
      const body = JSON.parse(options.body);
      const selected = body.rows.filter((row) => row.selected !== false).length;
      return json({ ok: true, dry_run: Boolean(body.dry_run), summary: { imported: selected ? 1 : 0, updated: 0, merged: 0, skipped: 0, invalid: 1, warnings: 0 }, outcomes: preview.outcomes, import: body.dry_run ? undefined : { id: "imp1" } });
    }
    return json({});
  });
}

async function upload(name = "Contacts.vcf") {
  render(<ImportContacts user={user} />);
  const input = screen.getByTestId("import-file");
  fireEvent.change(input, { target: { files: [new File(["BEGIN:VCARD"], name, { type: "text/vcard" })] } });
  return screen.findByRole("region", { name: "Review import" });
}

afterEach(() => { delete global.fetch; vi.useRealTimers(); });

test("accepts vCard and CSV files and explains WhatsApp honestly", async () => {
  mockApi();
  render(<ImportContacts user={user} />);
  expect(screen.getByTestId("import-file")).toHaveAttribute("accept", expect.stringContaining(".vcf"));
  expect(screen.getByTestId("import-file")).toHaveAttribute("accept", expect.stringContaining(".csv"));
  fireEvent.click(screen.getByRole("button", { name: "WhatsApp contacts" }));
  expect(screen.getByText(/has no contact export of its own/)).toBeInTheDocument();
  expect(screen.getByText(/Chats and messages are never imported/)).toBeInTheDocument();
  for (const label of ["HubSpot", "Salesforce", "Pipedrive", "Zoho CRM", "Outlook / Microsoft People", "Apple Contacts", "Google Sheets", "Microsoft Excel"]) {
    expect(screen.getByRole("button", { name: label })).toBeInTheDocument();
  }
  expect(await screen.findByRole("button", { name: "Connect Google" })).toBeInTheDocument();
});

test("the chosen source opens its guide and updates when navigation changes", async () => {
  mockApi();
  const { rerender } = render(<ImportContacts user={user} initialSource="sheets" />);
  expect(screen.getByRole("button", { name: "Google Sheets" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText(/Comma-separated values/)).toBeInTheDocument();
  rerender(<ImportContacts user={user} initialSource="whatsapp" />);
  expect(screen.getByRole("button", { name: "WhatsApp contacts" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText(/Chats and messages are never imported/)).toBeInTheDocument();
  rerender(<ImportContacts user={user} initialSource="unknown-service" />);
  expect(screen.getByRole("button", { name: "Apple Contacts" })).toHaveAttribute("aria-pressed", "true");
  await screen.findByRole("button", { name: "Connect Google" });
  expect(calls.some(call => /authorize|import-now|commit/.test(call.path))).toBe(false);
});

test("previews a file with detected source, per-row outcomes and a consent notice", async () => {
  mockApi();
  const review = await upload();
  expect(within(review).getByText(/vCard \(Apple, iCloud/)).toBeInTheDocument();
  expect(within(review).getByText("+14165550101")).toBeInTheDocument();
  expect(within(review).getByText("No valid email or phone")).toBeInTheDocument();
  expect(within(review).getByText(/not marked as agreeing to email/)).toBeInTheDocument();
  expect(within(review).getByRole("button", { name: "Import 1 contact" })).toBeEnabled();
  fireEvent.click(within(review).getByRole("button", { name: "Needs fixing" }));
  expect(within(review).queryByText("Jordan Rivera")).not.toBeInTheDocument();
  expect(within(review).getByText("No Contact")).toBeInTheDocument();
});

test("requires an email or phone column and recounts after mapping changes", async () => {
  mockApi();
  const review = await upload();
  fireEvent.change(within(review).getByLabelText("Email"), { target: { value: "" } });
  fireEvent.change(within(review).getByLabelText("Phone / WhatsApp"), { target: { value: "" } });
  expect(within(review).getByText(/Match an Email or Phone column/)).toBeInTheDocument();
  expect(within(review).getByRole("button", { name: /Import 0 contacts/ })).toBeDisabled();
  fireEvent.change(within(review).getByLabelText("Email"), { target: { value: "Email" } });
  await waitFor(() => expect(calls.some((call) => call.path === "import/file/commit" && call.body.dry_run === true)).toBe(true));
  const dry = calls.filter((call) => call.path === "import/file/commit").pop().body;
  expect(dry.mapping.email).toBe("Email");
  expect(dry.mapping.phone).toBe("");
  expect(calls.some((call) => call.path === "import/file/commit" && !call.body.dry_run)).toBe(false);
});

test("commits the reviewed rows with the chosen options and reports skipped rows", async () => {
  mockApi();
  const review = await upload();
  fireEvent.change(within(review).getByLabelText("If a contact already exists"), { target: { value: "merge" } });
  await waitFor(() => expect(within(review).getByRole("button", { name: "Import 1 contact" })).toBeEnabled());
  fireEvent.click(within(review).getByRole("button", { name: "Import 1 contact" }));
  expect(await screen.findByText(/Import finished/)).toBeInTheDocument();
  expect(screen.getByText(/Nothing was sent to these contacts/)).toBeInTheDocument();
  const commit = calls.filter((call) => call.path === "import/file/commit" && !call.body.dry_run).pop().body;
  expect(commit).toMatchObject({ duplicate_mode: "merge", source: "vcard", file_name: "Contacts.vcf", tag: "Imported" });
  expect(commit.rows).toHaveLength(2);
  expect(screen.getByText(/Contact 2, No Contact: No valid email or phone/)).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Review import" })).not.toBeInTheDocument();
});

test("shows the server's reason when a file is rejected", async () => {
  mockApi({ "import/file/preview": () => json({ error: "Choose a CSV (.csv) or vCard (.vcf) contact file." }, 400) });
  render(<ImportContacts user={user} />);
  fireEvent.change(screen.getByTestId("import-file"), { target: { files: [new File(["x"], "contacts.xlsx")] } });
  expect(await screen.findByRole("alert")).toHaveTextContent("Choose a CSV (.csv) or vCard (.vcf) contact file.");
  expect(screen.queryByRole("region", { name: "Review import" })).not.toBeInTheDocument();
});

test("explains consent before importing and that existing contacts keep theirs", async () => {
  mockApi();
  const review = await upload();
  const notice = within(review).getByTestId("import-consent");
  expect(notice).toHaveTextContent(/not marked as agreeing to email/);
  expect(notice).toHaveTextContent(/no automated emails .* until you confirm consent/);
  expect(notice).toHaveTextContent(/Existing contacts this import updates keep their current consent/);
});

test("reports contacts kept by undo and hides undo for older imports", async () => {
  const history = [
    { id: "new1", label: "Contacts.vcf", created_at: 1793950000, summary: { imported: 2 }, undo_available: true },
    { id: "old1", label: "old.csv", created_at: 1793900000, summary: { imported: 5 }, undo_available: false },
  ];
  mockApi({
    "import/history": () => json({ imports: history }),
    "import/new1/undo": () => json({ ok: true, removed_contacts: 1, restored_contacts: 0, kept_contacts: 1, conflicts: [{ id: "x", name: "Pat Edited", reason: "edited_since_import" }] }),
  });
  window.confirm = vi.fn(() => true);
  render(<ImportContacts user={user} />);
  expect(await screen.findByText(/Undo isn't available for imports made before safe undo/)).toBeInTheDocument();
  const undoButtons = screen.getAllByRole("button", { name: /Undo/ });
  expect(undoButtons).toHaveLength(1);
  fireEvent.click(undoButtons[0]);
  expect(await screen.findByText(/Import undone\./)).toBeInTheDocument();
  expect(screen.getByText(/1 contact was changed after the import and kept as it is/)).toBeInTheDocument();
  expect(screen.getByText("Pat Edited")).toBeInTheDocument();
  expect(calls.some((call) => call.path === "import/old1/undo")).toBe(false);
});

test("the review takes the keyboard when a file is read, and its result does when it is imported", async () => {
  mockApi();
  const review = await upload();
  await waitFor(() => expect(review).toHaveFocus());
  within(review).getByRole("button", { name: "Import 1 contact" }).focus();
  fireEvent.click(within(review).getByRole("button", { name: "Import 1 contact" }));
  const finished = await screen.findByText(/Import finished/);
  await waitFor(() => expect(document.body).not.toHaveFocus());
  expect(finished).toBeInTheDocument();
});

test("a filtered list keeps its rows while a recount runs, and importing waits for it", async () => {
  mockApi();
  const review = await upload();
  fireEvent.click(within(review).getByRole("button", { name: "Will import" }));
  fireEvent.change(within(review).getByLabelText("If a contact already exists"), { target: { value: "merge" } });
  expect(within(review).getByRole("table")).toHaveAttribute("aria-busy", "true");
  expect(within(review).getByText("Jordan Rivera")).toBeInTheDocument();
  expect(within(review).getByRole("button", { name: "Import 0 contacts" })).toBeDisabled();
  await waitFor(() => expect(within(review).getByRole("table")).toHaveAttribute("aria-busy", "false"));
  expect(within(review).getByRole("button", { name: "Import 1 contact" })).toBeEnabled();
});

test("names the columns that are left out, and how a last visit gets in", async () => {
  const extra = ["Last visit", "Empty", "Loyalty", "Colour", "Shade", "Size", "Shop", "Desk"];
  const filled = Object.fromEntries(extra.map((header) => [header, header === "Empty" ? "" : "x"]));
  mockApi({ "import/file/preview": () => json({ ...preview, headers: [...preview.headers, ...extra], rows: preview.rows.map((row) => ({ ...row, raw: { ...row.raw, ...filled } })) }) });
  const review = await upload("clients.csv");
  const said = () => within(review).getByText((_, node) => node.tagName === "P" && node.textContent.startsWith("Not imported:"));
  expect(said()).toHaveTextContent(/^Not imported: Last visit, Loyalty, Colour, Shade, Size, Shop and 1 more\. RetainAI works out who is past due from completed visits\. After importing, add each client's last visit in Calendar/);
  fireEvent.change(within(review).getByLabelText("Phone / WhatsApp"), { target: { value: "" } });
  expect(said()).toHaveTextContent(/^Not imported: Phone, Last visit, Loyalty/);
});

test("says nothing about columns when all of them are imported", async () => {
  mockApi();
  const review = await upload();
  expect(within(review).queryByText("Not imported:")).toBeNull();
  expect(screen.getByText("3 clients in RetainAI")).toBeInTheDocument();
});
