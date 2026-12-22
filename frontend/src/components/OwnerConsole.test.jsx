import { vi } from "vitest";
import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import OwnerConsole from "./OwnerConsole";
import { NoticeProvider } from "./Notices";
import pressBack from "./pressBack";

function response(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

test("accepts a strong tester password and rejects passwords missing a required character class", async () => {
  global.fetch = vi.fn().mockResolvedValue(response({ accounts: [], recorded_mrr: {}, integrations: {} }));
  render(<OwnerConsole />);
  fireEvent.click(await screen.findByRole("tab", { name: "Accounts" }));
  fireEvent.click(screen.getByRole("button", { name: "Add free account" }));
  const password = screen.getByLabelText("Temporary password");

  // Exercise the rendered input's browser validation, including JSX attribute escaping.
  fireEvent.change(password, { target: { value: "LaunchReview7!" } });
  expect(password.checkValidity()).toBe(true);
  for (const invalid of ["Short7!", "launchreview7!", "LAUNCHREVIEW7!", "LaunchReview!!", "LaunchReview77", "LaunchReview\\d!"]) {
    fireEvent.change(password, { target: { value: invalid } });
    expect(password.checkValidity()).toBe(false);
  }
});

test("keeps available owner-console data visible when one section fails", async () => {
  global.fetch = vi.fn().mockImplementation((url) => {
    const value = String(url);
    if (value.includes("owner/audit")) return Promise.resolve(response({ error: "unavailable" }, 503));
    if (value.includes("owner/overview")) {
      return Promise.resolve(response({
        accounts_total: 9,
        recent_signups: 1,
        active_accounts: 7,
        trials: 2,
        contacts_total: 24,
        onboarded_accounts: 5,
        average_onboarding: 75,
        at_risk_accounts: 1,
        recorded_mrr: {},
        past_due: 0,
        suspended: 0,
        integrations: {},
      }));
    }
    if (value.includes("owner/accounts")) return Promise.resolve(response({ accounts: [] }));
    if (value.includes("owner/support-queue")) return Promise.resolve(response({ queue: [] }));
    if (value.includes("owner/health")) return Promise.resolve(response({ checks: {} }));
    if (value.includes("owner/features")) return Promise.resolve(response({ features: {} }));
    if (value.includes("owner/backups")) return Promise.resolve(response({ backups: [] }));
    return Promise.resolve(response({}));
  });

  render(<OwnerConsole />);

  expect(await screen.findByText(/Some owner data is temporarily unavailable: audit log/i)).toBeInTheDocument();
  expect(screen.getByText("9")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("tab", { name: "Audit log" }));
  expect(screen.getByText("The audit log could not be loaded. Refresh to try again.")).toBeInTheDocument();
});

test("explains the MFA requirement and links to Security instead of reporting an outage", async () => {
  global.fetch = vi.fn().mockResolvedValue(response({
    error: "owner_mfa_required",
    message: "Enable and verify two-factor authentication before using the Owner Console.",
  }, 403));

  render(<OwnerConsole />);

  expect(await screen.findByText("Two-factor authentication required")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Open Security settings" })).toHaveAttribute("href", "/app?tab=security");
  expect(screen.queryByText(/temporarily unavailable/i)).not.toBeInTheDocument();
  expect(screen.queryByRole("tablist", { name: "Owner console" })).not.toBeInTheDocument();

  global.fetch.mockResolvedValue(response({}));
  fireEvent.click(screen.getByRole("button", { name: "Refresh data" }));
  expect(await screen.findByRole("tablist", { name: "Owner console" })).toBeInTheDocument();
  expect(screen.queryByText("Two-factor authentication required")).not.toBeInTheDocument();
});

test("hides owner data when one response requires MFA even if other requests succeeded", async () => {
  global.fetch = vi.fn().mockImplementation(url => Promise.resolve(
    String(url).includes("owner/overview")
      ? response({ accounts_total: 999, recorded_mrr: {}, integrations: {} })
      : response({ error: "owner_mfa_required" }, 403)
  ));

  render(<OwnerConsole />);

  expect(await screen.findByText("Two-factor authentication required")).toBeInTheDocument();
  expect(screen.queryByText("999")).not.toBeInTheDocument();
  expect(screen.queryByRole("tab", { name: "Accounts" })).not.toBeInTheDocument();
});

test("verifies a stored backup on request and says plainly that archives are not encrypted on the disk", async () => {
  const backup = { name: "retainai-backup-20261106T032000Z.zip", bytes: 1048576, created_at: "2026-11-06T03:20:03Z", sha256: "a".repeat(64) };
  global.fetch = vi.fn().mockImplementation((url, options = {}) => {
    const value = String(url);
    if (value.includes("/verify") && options.method === "POST") {
      return Promise.resolve(response({ ok: true, files: 15, checksum_file_matched: true, sqlite_integrity: "ok" }));
    }
    if (value.includes("owner/backups")) return Promise.resolve(response({ backups: [backup] }));
    if (value.includes("owner/overview")) return Promise.resolve(response({ recorded_mrr: {}, integrations: {} }));
    if (value.includes("owner/accounts")) return Promise.resolve(response({ accounts: [] }));
    if (value.includes("owner/support-queue")) return Promise.resolve(response({ queue: [] }));
    if (value.includes("owner/health")) return Promise.resolve(response({ checks: {} }));
    if (value.includes("owner/features")) return Promise.resolve(response({ features: {} }));
    return Promise.resolve(response({ audit: [] }));
  });

  render(<OwnerConsole />);
  fireEvent.click(await screen.findByRole("tab", { name: /Backups/ }));
  expect(screen.getByText(/Archives are not encrypted on the disk/)).toBeInTheDocument();
  fireEvent.click(await screen.findByRole("button", { name: "Verify" }));
  expect(await screen.findByText("Verified: 15 files match the manifest and stored checksum; database ok.")).toBeInTheDocument();
  const [url, options] = global.fetch.mock.calls.find(([, call]) => call?.method === "POST");
  expect(String(url)).toContain(`owner/backups/${backup.name}/verify`);
  expect(options.credentials).toBe("include");
});

test("checks, then updates, the customer email templates on the server", async () => {
  const calls = [];
  global.fetch = vi.fn().mockImplementation((url, options = {}) => {
    const value = String(url);
    if (value.includes("owner/email-templates")) {
      calls.push(options.method || "GET");
      const status = options.method === "POST" ? "fixed" : "missing";
      return Promise.resolve(response({ applied: options.method === "POST", templates: [{ label: "Birthday", template_id: "d-1", status, detail: "detail" }] }));
    }
    if (value.includes("owner/health")) return Promise.resolve(response({ diagnostics: [], activity: {} }));
    return Promise.resolve(response({ accounts: [], queue: [], features: {}, backups: [], recorded_mrr: {}, integrations: {} }));
  });

  render(<OwnerConsole />);
  fireEvent.click(await screen.findByRole("tab", { name: "System health" }));
  fireEvent.click(await screen.findByRole("button", { name: "Check templates" }));
  expect(await screen.findByText(/Needs the address footer/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Update templates" }));
  expect(await screen.findByText(/Updated/)).toBeInTheDocument();
  expect(calls).toEqual(["GET", "POST"]);
});

test("unused feature switches are neither requested nor shown", async () => {
  global.fetch = vi.fn().mockResolvedValue(response({ accounts: [], recorded_mrr: {}, integrations: {} }));
  render(<OwnerConsole />);
  await screen.findByRole("tab", { name: "Accounts" });
  expect(screen.queryByRole("tab", { name: "Feature Controls" })).toBeNull();
  expect(global.fetch.mock.calls.some(([url]) => url.includes("owner/features"))).toBe(false);
});

const shop = (over) => ({
  email: "shop@example.com", business: "Shop", name: "Sam", status: "active", plan: "Pro", billing_status: "active",
  lead_count: 12, team_count: 1, onboarding_score: 75, onboarding_checks: { profile: true, team: false }, integrations: { google: true },
  risk_reasons: [], created_at: "2026-10-01T12:00:00Z", last_login: "2026-12-01T12:00:00Z", email_verified: true, ...over,
});

/** Every read answered from `accounts`; what the console sends is kept in `sent`. */
function serve(accounts, sent = []) {
  global.fetch = vi.fn().mockImplementation((url, options = {}) => {
    if (options.method === "POST") {
      sent.push([decodeURIComponent(String(url)).split("owner/")[1], JSON.parse(options.body)]);
      return Promise.resolve(response({ ok: true }));
    }
    const queue = accounts.filter((item) => item.risk_reasons.length).map((item) => ({ ...item, reasons: item.risk_reasons }));
    return Promise.resolve(response({ accounts, queue, accounts_total: accounts.length, trials: 1, recorded_mrr: {}, integrations: {} }));
  });
  return sent;
}

test("a number on Overview opens the accounts it counts", async () => {
  serve([shop(), shop({ email: "new@example.com", business: "New place", status: "trial", trial_days_remaining: 9 })]);
  render(<OwnerConsole />);
  fireEvent.click(await screen.findByRole("button", { name: /On trial/ }));
  expect(screen.getByRole("tab", { name: "Accounts" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("button", { name: "New place" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Shop" })).not.toBeInTheDocument();
  expect(screen.getByText("9 days of trial left")).toBeInTheDocument();
});

test("a search with no match is said as well as shown", async () => {
  serve([shop()]);
  render(<OwnerConsole />);
  fireEvent.click(await screen.findByRole("tab", { name: "Accounts" }));
  const said = await screen.findByText(/^1 account with/);
  fireEvent.change(screen.getByRole("searchbox", { name: "Search accounts" }), { target: { value: "zz" } });
  expect(said).toHaveTextContent("No accounts match.");
});

test("the follow-up list says why and opens the account", async () => {
  serve([shop({ status: "past_due", risk_reasons: ["Payment is past due"] })]);
  render(<OwnerConsole />);
  expect(await screen.findByRole("heading", { name: "1 account to follow up" })).toBeInTheDocument();
  expect(screen.getByText("Payment is past due.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Shop" }));
  const panel = await screen.findByRole("dialog", { name: "Shop" });
  expect(within(panel).getByText("75%, still missing a teammate")).toBeInTheDocument();
});

test("suspending is confirmed in the account's panel", async () => {
  const sent = serve([shop()]);
  render(<OwnerConsole />);
  fireEvent.click(await screen.findByRole("tab", { name: "Accounts" }));
  fireEvent.click(await screen.findByRole("button", { name: "Shop" }));
  fireEvent.click(await screen.findByRole("button", { name: "Suspend" }));
  expect(await screen.findByText("Suspended. Everyone on this account is signed out.")).toHaveAttribute("role", "status");
  expect(sent).toEqual([["accounts/shop@example.com/action", { action: "suspend" }]]);
});

test("deleting an account needs its exact words typed first", async () => {
  const sent = serve([shop()]);
  render(<OwnerConsole />);
  fireEvent.click(await screen.findByRole("tab", { name: "Accounts" }));
  fireEvent.click(await screen.findByRole("button", { name: "Shop" }));
  fireEvent.click(await screen.findByRole("button", { name: "Delete now" }));
  const confirm = screen.getByRole("button", { name: "Delete for good" });
  const typed = screen.getByRole("textbox", { name: "Type DELETE shop@example.com to confirm" });
  fireEvent.change(typed, { target: { value: "DELETE" } });
  expect(confirm).toBeDisabled();
  fireEvent.change(typed, { target: { value: "DELETE shop@example.com" } });
  fireEvent.click(confirm);
  await waitFor(() => expect(sent).toEqual([["accounts/shop@example.com/action", { action: "delete_now", confirmation: "DELETE shop@example.com" }]]));
});

test("the platform owner's own account offers no way to lock itself out", async () => {
  serve([shop({ platform_owner: true })]);
  render(<OwnerConsole />);
  fireEvent.click(await screen.findByRole("tab", { name: "Accounts" }));
  fireEvent.click(await screen.findByRole("button", { name: "Shop" }));
  const panel = await screen.findByRole("dialog", { name: "Shop" });
  expect(within(panel).getByRole("button", { name: "Download" })).toBeInTheDocument();
  for (const name of ["Suspend", "Archive", "Delete now", "Schedule deletion"]) expect(within(panel).queryByRole("button", { name })).toBeNull();
});

test("a pressed button keeps the keyboard's place while it works, and a second press does nothing", async () => {
  const sent = serve([shop()]);
  render(<OwnerConsole />);
  fireEvent.click(await screen.findByRole("tab", { name: "Accounts" }));
  fireEvent.click(await screen.findByRole("button", { name: "Shop" }));
  const signOut = await screen.findByRole("button", { name: "Sign out" });
  signOut.focus();
  fireEvent.click(signOut);
  expect(signOut).toHaveAttribute("aria-disabled", "true");
  expect(signOut).toHaveAccessibleName("Signing out");
  fireEvent.click(signOut);
  await waitFor(() => expect(signOut).not.toHaveAttribute("aria-disabled"));
  expect(signOut).toHaveFocus();
  expect(sent).toHaveLength(1);
});

test("Escape takes back a typed confirmation and leaves the account open", async () => {
  serve([shop()]);
  render(<OwnerConsole />);
  fireEvent.click(await screen.findByRole("tab", { name: "Accounts" }));
  fireEvent.click(await screen.findByRole("button", { name: "Shop" }));
  fireEvent.click(await screen.findByRole("button", { name: "Schedule deletion" }));
  fireEvent.keyDown(screen.getByRole("textbox", { name: "Type shop@example.com to confirm" }), { key: "Escape" });
  expect(screen.getByRole("dialog", { name: "Shop" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Schedule deletion" })).toHaveFocus();
});

test("a closed account shows no trial days", async () => {
  serve([shop({ status: "canceled", plan: "Pro", trial_days_remaining: 10 })]);
  render(<OwnerConsole />);
  fireEvent.click(await screen.findByRole("tab", { name: "Accounts" }));
  const row = await screen.findByRole("row", { name: /Shop/ });
  expect(within(row).getByText("Cancelled")).toBeInTheDocument();
  expect(within(row).getByText("Pro")).toBeInTheDocument();
  expect(within(row).queryByText(/of trial left/)).toBeNull();
});

test("a failed template check is explained beside its button", async () => {
  global.fetch = vi.fn().mockImplementation((url) => Promise.resolve(String(url).includes("email-templates")
    ? response({ error: "SendGrid isn't configured on this server." }, 503)
    : response({ accounts: [], queue: [], backups: [], audit: [], checks: {}, recorded_mrr: {}, integrations: {} })));
  render(<OwnerConsole />);
  fireEvent.click(await screen.findByRole("tab", { name: "System health" }));
  const section = screen.getByRole("region", { name: "Customer email templates" });
  fireEvent.click(within(section).getByRole("button", { name: "Check templates" }));
  expect(await within(section).findByRole("alert")).toHaveTextContent("SendGrid isn't configured on this server.");
});

test("the audit log says what was done in plain words", async () => {
  global.fetch = vi.fn().mockImplementation((url) => Promise.resolve(response(String(url).includes("owner/audit")
    ? { audit: [{ id: "1", actor: "owner@example.com", action: "revoke_complimentary", target: "shop@example.com", timestamp: "2026-12-01T10:00:00Z", details: { access_revoked: true } }] }
    : { accounts: [], queue: [], backups: [], checks: {}, recorded_mrr: {}, integrations: {} })));
  render(<OwnerConsole />);
  fireEvent.click(await screen.findByRole("tab", { name: "Audit log" }));
  expect(await screen.findByText("Free access ended")).toBeInTheDocument();
  expect(screen.queryByText(/revoke/i)).toBeNull();
});

test("Back closes an account, and the form for a free one, before it leaves the console", async () => {
  serve([shop()]);
  render(<OwnerConsole />);
  fireEvent.click(await screen.findByRole("tab", { name: "Accounts" }));
  for (const opener of ["Shop", "Add free account"]) {
    fireEvent.click(await screen.findByRole("button", { name: opener }));
    await screen.findByRole("dialog");
    await pressBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  }
  expect(screen.getByRole("tab", { name: "Accounts" })).toHaveAttribute("aria-selected", "true");
});

test("an account with free access is not offered a trial", async () => {
  serve([shop({ status: "active", billing_status: "complimentary", complimentary: true, plan: "Complimentary" })]);
  render(<OwnerConsole />);
  fireEvent.click(await screen.findByRole("tab", { name: "Accounts" }));
  fireEvent.click(await screen.findByRole("button", { name: "Shop" }));
  const panel = await screen.findByRole("dialog", { name: "Shop" });
  expect(within(panel).getByRole("button", { name: "End free access" })).toBeInTheDocument();
  expect(within(panel).queryByRole("button", { name: "Give 7 days" })).toBeNull();
});

test("what happened to one account is never said in another's panel", async () => {
  const accounts = [shop(), shop({ email: "salon@example.com", business: "Salon" })];
  serve(accounts);
  const read = global.fetch;
  let finish;
  global.fetch = vi.fn((url, options = {}) => (options.method === "POST" ? new Promise((resolve) => { finish = resolve; }) : read(url, options)));
  render(<OwnerConsole />);
  fireEvent.click(await screen.findByRole("tab", { name: "Accounts" }));
  const open = async (name) => {
    fireEvent.click(await screen.findByRole("button", { name }));
    return screen.findByRole("dialog", { name });
  };
  const close = async (panel) => {
    fireEvent.click(within(panel).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  };
  const outcomes = [
    [{ ok: true }, 200, "Suspended. Everyone on this account is signed out."],
    [{ error: "account_not_found" }, 404, "Account not found."],
  ];
  for (const [body, status, words] of outcomes) {
    const shopPanel = await open("Shop");
    expect(within(shopPanel).queryByText(words)).toBeNull();
    fireEvent.click(within(shopPanel).getByRole("button", { name: "Suspend" }));
    await close(shopPanel);
    const salon = await open("Salon");
    finish(response(body, status));
    await waitFor(() => expect(within(salon).getByRole("button", { name: "Suspend" })).not.toHaveAttribute("aria-disabled"));
    expect(within(salon).queryByText(words)).toBeNull();
    await close(salon);
    // It waits for whoever opens the account it is about.
    const again = await open("Shop");
    expect(within(again).getByText(words)).toBeInTheDocument();
    await close(again);
  }
});

test("a failure that came after its account was closed is said when that account opens again, and only once", async () => {
  serve([shop()]);
  const read = global.fetch;
  let finish;
  global.fetch = vi.fn((url, options = {}) => (options.method === "POST" ? new Promise((resolve) => { finish = resolve; }) : read(url, options)));
  render(<OwnerConsole />);
  fireEvent.click(await screen.findByRole("tab", { name: "Accounts" }));
  const open = async () => {
    fireEvent.click(await screen.findByRole("button", { name: "Shop" }));
    return screen.findByRole("dialog", { name: "Shop" });
  };
  const close = async (panel) => {
    fireEvent.click(within(panel).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  };
  const panel = await open();
  fireEvent.click(within(panel).getByRole("button", { name: "Suspend" }));
  await close(panel);
  await act(async () => finish(response({ error: "account_not_found" }, 404)));
  const again = await open();
  expect(within(again).getByRole("alert")).toHaveTextContent("Account not found.");
  await close(again);
  expect(within(await open()).queryByRole("alert")).toBeNull();
});

test("a failure is said right away when its account is not the one on screen", async () => {
  serve([shop(), shop({ email: "salon@example.com", business: "Salon" })]);
  const read = global.fetch;
  let finish;
  global.fetch = vi.fn((url, options = {}) => (options.method === "POST" ? new Promise((resolve) => { finish = resolve; }) : read(url, options)));
  render(<NoticeProvider><OwnerConsole /></NoticeProvider>);
  fireEvent.click(await screen.findByRole("tab", { name: "Accounts" }));
  const open = async (name) => {
    fireEvent.click(await screen.findByRole("button", { name }));
    return screen.findByRole("dialog", { name });
  };
  const close = async (panel) => {
    fireEvent.click(within(panel).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  };
  const refuse = () => act(async () => finish(response({ error: "Suspending failed. Nothing was changed." }, 409)));
  const notice = "Shop: Suspending failed. Nothing was changed.";
  const panel = await open("Shop");
  fireEvent.click(within(panel).getByRole("button", { name: "Suspend" }));
  await refuse();
  // Its own panel says it, so nothing else has to.
  expect(within(panel).getByRole("alert")).toHaveTextContent("Suspending failed. Nothing was changed.");
  expect(screen.queryByText(notice)).toBeNull();
  fireEvent.click(within(panel).getByRole("button", { name: "Suspend" }));
  await close(panel);
  await open("Salon");
  await refuse();
  expect(screen.getByText(notice)).toBeInTheDocument();
});

test("a failure said in a notice gives way when the same account's next try works", async () => {
  serve([shop(), shop({ email: "salon@example.com", business: "Salon" })]);
  const read = global.fetch;
  let finish;
  global.fetch = vi.fn((url, options = {}) => (options.method === "POST" || url.includes("/export") ? new Promise((resolve) => { finish = resolve; }) : read(url, options)));
  global.URL.createObjectURL = vi.fn(() => "blob:account");
  global.URL.revokeObjectURL = vi.fn();
  const saved = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  render(<NoticeProvider><OwnerConsole /></NoticeProvider>);
  fireEvent.click(await screen.findByRole("tab", { name: "Accounts" }));
  const press = async (name, action) => {
    fireEvent.click(await screen.findByRole("button", { name }));
    const panel = await screen.findByRole("dialog", { name });
    fireEvent.click(within(panel).getByRole("button", { name: action }));
    return panel;
  };
  const close = async (panel) => {
    fireEvent.click(within(panel).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  };
  const answer = (...reply) => act(async () => finish(response(...reply)));
  const failed = "Shop: Stripe did not answer. Nothing was changed.";
  const failUnseen = async (action) => {
    await close(await press("Shop", action));
    await answer({ error: "Stripe did not answer. Nothing was changed." }, 409);
    expect(screen.getByText(failed)).toBeInTheDocument();
  };

  await failUnseen("Suspend");
  // What worked for another account says nothing about this one.
  const salon = await press("Salon", "Suspend");
  await answer({ ok: true });
  expect(await within(salon).findByText("Suspended. Everyone on this account is signed out.")).toBeInTheDocument();
  expect(screen.getByText(failed)).toBeInTheDocument();
  await close(salon);
  const again = await press("Shop", "Suspend");
  await answer({ ok: true });
  expect(await screen.findByText("Shop: Suspended. Everyone on this account is signed out.")).toBeInTheDocument();
  expect(screen.queryByText(failed)).toBeNull();
  await close(again);

  await failUnseen("Download");
  await press("Shop", "Download");
  await act(async () => finish({ ...response({}), blob: async () => new Blob(["{}"]) }));
  expect(await screen.findByText("Shop: The data was downloaded.")).toBeInTheDocument();
  expect(screen.queryByText(failed)).toBeNull();
  expect(saved).toHaveBeenCalledTimes(1);
  saved.mockRestore();
});

test("a failed payment shows as past due, though the account is still active", async () => {
  serve([shop({ billing_status: "past_due" }), shop({ email: "salon@example.com", business: "Salon" })]);
  render(<OwnerConsole />);
  // Neither the number nor the list of active accounts holds one that is labelled past due.
  fireEvent.click(await screen.findByRole("button", { name: /^Active/ }));
  expect(await screen.findByRole("button", { name: "Salon" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Shop" })).toBeNull();
  fireEvent.click(screen.getByRole("tab", { name: "Overview" }));
  fireEvent.click(await screen.findByRole("button", { name: /Payment past due/ }));
  const row = await screen.findByRole("row", { name: /Shop/ });
  expect(within(row).getByText("Payment past due")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Salon" })).toBeNull();
});

test("accounts sort by name when an old one has a number for a name", async () => {
  serve([shop(), shop({ email: "old@example.com", business: 1984 }), shop({ email: "bar@example.com", business: "Bar" })]);
  render(<OwnerConsole />);
  fireEvent.click(await screen.findByRole("tab", { name: "Accounts" }));
  await screen.findByRole("button", { name: "Shop" });
  fireEvent.click(within(screen.getByRole("table")).getByRole("button", { name: "Account" }));
  expect(screen.getAllByRole("row").slice(1).map((row) => within(row).getAllByRole("button")[0].textContent)).toEqual(["1984", "Bar", "Shop"]);
});
