import { vi } from "vitest";
import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import Invoices from "./Invoices";
import pressBack from "./pressBack";

const user = { email: "owner@example.com", role: "owner", stripe_connected: true, canManageBilling: true };

function json(body, status = 200) {
  return { ok: status < 400, status, headers: { get: () => "application/json" }, text: async () => JSON.stringify(body) };
}

let posts;
beforeEach(() => {
  posts = [];
  let attempt = 0;
  global.fetch = vi.fn(async (url, options = {}) => {
    const value = String(url);
    if (value.includes("/api/stripe/invoice") && options.method === "POST" && !value.includes("/send")) {
      posts.push(JSON.parse(options.body));
      attempt += 1;
      return attempt === 1
        ? json({ error: "The invoice could not be created. Trying again is safe and will not send a duplicate." }, 500)
        : json({ success: true, invoices: [], amount_total: 80, currency: "cad" });
    }
    if (value.includes("/api/stripe/account")) return json({ default_currency: "cad", charges_enabled: true });
    if (value.includes("/api/stripe/dashboard-link")) return json({ url: "" });
    if (value.includes("/api/stripe/invoices")) return json({ invoices: [] });
    return json({});
  });
});
afterEach(() => { delete global.fetch; });

function fill() {
  const [name, email, item] = screen.getAllByRole("textbox");
  fireEvent.change(name, { target: { value: "Ana" } });
  fireEvent.change(email, { target: { value: "ana@example.com" } });
  fireEvent.change(item, { target: { value: "Cut" } });
  const [price] = screen.getAllByRole("spinbutton");
  fireEvent.change(price, { target: { value: "80" } });
}

test("retrying the same invoice form reuses its idempotency key; a new invoice gets a new one", async () => {
  render(<Invoices user={user} leads={[]} />);
  fireEvent.click(await screen.findByRole("button", { name: "New invoice" }));
  expect(screen.getByRole("dialog", { name: "New invoice" })).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Client email" })).toBeRequired();
  fill();
  fireEvent.click(screen.getByRole("button", { name: /send invoice/i }));
  expect(await screen.findByText(/Trying again is safe/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /send invoice/i }));
  await waitFor(() => expect(posts).toHaveLength(2));
  expect(posts[0].idempotency_key).toBeTruthy();
  expect(posts[1].idempotency_key).toBe(posts[0].idempotency_key);

  fireEvent.click(await screen.findByRole("button", { name: "New invoice" }));
  fill();
  fireEvent.click(screen.getByRole("button", { name: /send invoice/i }));
  await waitFor(() => expect(posts).toHaveLength(3));
  expect(posts[2].idempotency_key).not.toBe(posts[0].idempotency_key);
});

test("an invoice nobody confirmed keeps its key after another invoice and after leaving the page", async () => {
  global.fetch = vi.fn(async (url, options) => {
    if (options?.method !== "POST") return json({ invoices: [] });
    posts.push(JSON.parse(options.body));
    if (posts.length < 4) throw new TypeError("Failed to fetch");
    return json({ success: true, invoices: [], amount_total: 80, currency: "cad" });
  });
  const send = async (item) => {
    const sent = posts.length;
    fill();
    fireEvent.change(screen.getAllByRole("textbox")[2], { target: { value: item } });
    fireEvent.click(screen.getByRole("button", { name: /send invoice/i }));
    await waitFor(() => expect(posts).toHaveLength(sent + 1));
    await waitFor(() => expect(screen.queryByRole("button", { name: /sending/i })).toBeNull());
  };
  const { unmount } = render(<Invoices user={user} leads={[]} />);
  fireEvent.click(await screen.findByRole("button", { name: "New invoice" }));
  await send("Colour A");
  await send("Colour B");
  await send("Colour A");
  expect(posts[2].idempotency_key).toBe(posts[0].idempotency_key);
  expect(posts[1].idempotency_key).not.toBe(posts[0].idempotency_key);
  unmount();
  render(<Invoices user={user} leads={[]} />);
  fireEvent.click(await screen.findByRole("button", { name: "New invoice" }));
  await send("Colour A");
  expect(posts[3].idempotency_key).toBe(posts[0].idempotency_key);
  // It has gone out: the same details again are a new invoice.
  fireEvent.click(await screen.findByRole("button", { name: "New invoice" }));
  await send("Colour A");
  expect(posts[4].idempotency_key).not.toBe(posts[0].idempotency_key);
});

test("warns when earlier email to the invoiced client was returned", async () => {
  global.fetch = vi.fn(async (url, options) => json(options?.method === "POST"
    ? { success: true, invoices: [], amount_total: 80, currency: "cad", email_warning: true } : { invoices: [] }));
  render(<Invoices user={user} leads={[]} />);
  fireEvent.click(await screen.findByRole("button", { name: "New invoice" }));
  fill();
  fireEvent.click(screen.getByRole("button", { name: /send invoice/i }));
  expect(await screen.findByText(/Invoice sent for .*80\.00\..*Earlier email to this client was returned/)).toBeInTheDocument();
});

test("links to Stripe setup from the empty view", async () => {
  render(<Invoices user={{ ...user, stripe_connected: false }} leads={[]} />);
  expect(await screen.findByRole("link", { name: "Connect Stripe" })).toHaveAttribute("href", "/app?tab=integrations");
});

test("only collectible rows offer a reminder and a pending click cannot repeat", async () => {
  const invoices = ["paid", "void", "open", "open"].map((status, index) => ({
    status, id: String(index), amount_remaining: index === 3 ? 0 : 50, amount_due: 80,
  }));
  global.fetch = vi.fn(async (url, options) => {
    if (url.endsWith("/send")) {
      posts.push(JSON.parse(options.body));
      return new Promise(() => {});
    }
    return json({ invoices });
  });
  render(<Invoices user={user} leads={[]} />);
  const button = await screen.findByRole("button", { name: /Send reminder/ });
  expect(screen.getAllByRole("button", { name: /View invoice/ })).toHaveLength(4);
  fireEvent.click(button);
  expect(button).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(button);
  expect(posts).toHaveLength(1);
  expect(posts[0].idempotency_key).toBeTruthy();
});

test("Show older appends the next Stripe page without losing newer invoices", async () => {
  global.fetch = vi.fn(async url => {
    const older = url.includes("starting_after=in_1");
    return json({ invoices: [{ id: older ? "in_2" : "in_1", customer_name: older ? "Ben" : "Ana", amount_due: 80 }],
      next_cursor: older ? null : "in_1" });
  });
  render(<Invoices user={user} leads={[]} />);
  fireEvent.click(await screen.findByRole("button", { name: "Show older" }));
  expect(await screen.findByText("Ben")).toBeInTheDocument();
  expect(screen.getByText("Ana")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Show older" })).toBeNull();
});

test("choosing a client fills in the name and the email, and the keyboard can do it", async () => {
  render(<Invoices user={user} leads={[{ name: "Ana Lopes", email: "ana@example.test" }, { name: "Ben Okoro", email: "ben@example.test" }]} />);
  fireEvent.click(await screen.findByRole("button", { name: "New invoice" }));
  const name = await screen.findByRole("combobox", { name: "Client name" });
  fireEvent.change(name, { target: { value: "ben" } });
  expect(await screen.findByRole("option", { name: /Ben Okoro/ })).toBeInTheDocument();
  expect(screen.queryByRole("option", { name: /Ana Lopes/ })).toBeNull();
  fireEvent.keyDown(name, { key: "ArrowDown" });
  fireEvent.keyDown(name, { key: "Enter" });
  expect(name).toHaveValue("Ben Okoro");
  expect(screen.getByLabelText("Client email")).toHaveValue("ben@example.test");
  expect(posts).toHaveLength(0);
});

test("an amount in another currency names it", async () => {
  global.fetch = vi.fn(async (url) => {
    if (url.includes("/account")) return json({ account: { id: "acct_1", default_currency: "cad" } });
    if (url.includes("/dashboard-link")) return json({ url: "" });
    return json({ invoices: [
      { id: "in_1", status: "open", amount_due: 80, amount_remaining: 80, currency: "cad" },
      { id: "in_2", status: "open", amount_due: 45, amount_remaining: 45, currency: "usd" },
    ] });
  });
  render(<Invoices user={user} leads={[]} />);
  expect(await screen.findByText("$80.00 and $45.00 USD")).toBeInTheDocument();
  expect(screen.getByText("$45.00 USD")).toBeInTheDocument();
  expect(screen.getByText("$80.00")).toBeInTheDocument();
});

test("a reminder that could not be sent says so on its own row", async () => {
  global.fetch = vi.fn(async (url) => url.endsWith("/send")
    ? json({ error: "The reminder could not be sent." }, 502)
    : json({ invoices: [{ id: "in_1", number: "A-1", customer_name: "Ana", status: "open", amount_due: 80, amount_remaining: 80 }] }));
  render(<Invoices user={user} leads={[]} />);
  fireEvent.click(await screen.findByRole("button", { name: "Send reminder for invoice A-1" }));
  expect(await within(screen.getByRole("listitem")).findByRole("alert")).toHaveTextContent("The reminder could not be sent.");
  await waitFor(() => expect(screen.getByRole("button", { name: "Send reminder for invoice A-1" })).toBeEnabled());
});

test("a failed load is not shown as having no invoices", async () => {
  let fail = true;
  global.fetch = vi.fn(async (url) => url.includes("/invoices") && fail ? json({}, 502) : json({ invoices: [] }));
  render(<Invoices user={user} leads={[]} />);
  expect(await screen.findByText("Could not load invoices. Please try again.")).toBeInTheDocument();
  expect(screen.queryByText("No invoices yet")).toBeNull();
  fail = false;
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("No invoices yet")).toBeInTheDocument();
});

test("with older invoices still to load, only the listed ones are called settled", async () => {
  global.fetch = vi.fn(async (url) => json({ invoices: [{ id: "in_1", customer_name: "Ana", status: "paid", amount_due: 80 }],
    next_cursor: url.includes("starting_after") ? null : "in_1" }));
  render(<Invoices user={user} leads={[]} />);
  expect(await screen.findByText("None of the invoices listed here is waiting to be paid.")).toBeInTheDocument();
  expect(screen.queryByText(/The total above/)).toBeNull();
});

test("the account's currency is not guessed while the account is unknown", async () => {
  global.fetch = vi.fn(async (url) => url.includes("/account") ? json({}, 502) : json({ invoices: [] }));
  render(<Invoices user={user} leads={[]} />);
  fireEvent.click(await screen.findByRole("button", { name: "New invoice" }));
  fireEvent.change(screen.getByLabelText("Currency"), { target: { value: "cad" } });
  expect(screen.queryByText(/Your Stripe account uses/)).toBeNull();
});

test("an answer that is not from RetainAI never claims the invoice was not sent", async () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  const working = global.fetch;
  global.fetch = vi.fn((url, options = {}) => (options.method === "POST" && String(url).includes("/api/stripe/invoice")
    ? Promise.resolve({ ok: false, status: 502, headers: { get: () => "text/html" }, text: async () => "<html>Bad gateway</html>" })
    : working(url, options)));
  render(<Invoices user={user} leads={[]} />);
  fireEvent.click(await screen.findByRole("button", { name: "New invoice" }));
  fill();
  fireEvent.click(screen.getByRole("button", { name: /send invoice/i }));
  expect(await screen.findByText("We could not confirm that the invoice was sent. Trying again with the same details will not send a second one.")).toBeInTheDocument();
  quiet.mockRestore();
});

test("a client is found without typing the accent", async () => {
  render(<Invoices user={user} leads={[{ name: "Ana Lopes", email: "ana@example.test" }, { name: "Chlo\u00e9 B\u00e9langer", email: "chloe@example.test" }]} />);
  fireEvent.click(await screen.findByRole("button", { name: "New invoice" }));
  fireEvent.change(await screen.findByRole("combobox", { name: "Client name" }), { target: { value: "belanger" } });
  expect(await screen.findByRole("option", { name: /Chlo\u00e9 B\u00e9langer/ })).toBeInTheDocument();
  expect(screen.queryByRole("option", { name: /Ana Lopes/ })).toBeNull();
});

test("Back closes a new invoice without sending it", async () => {
  render(<Invoices user={user} leads={[]} />);
  fireEvent.click(await screen.findByRole("button", { name: "New invoice" }));
  fill();
  await pressBack();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(posts).toHaveLength(0);
});

test("what is due today goes by the workspace's day, not the browser's", async () => {
  // 15:00 UTC on December 22 is already December 23 in Auckland.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T15:00:00Z") });
  try {
    global.fetch = vi.fn(async () => json({ invoices: [
      { id: "in_1", customer_name: "Ana", status: "open", amount_due: 80, amount_remaining: 80, due_date: Date.parse("2026-12-23T02:00:00Z") / 1000 },
    ] }));
    render(<Invoices user={user} leads={[]} timeZone="Pacific/Auckland" />);
    expect(await screen.findByText("Due today")).toBeInTheDocument();
    expect(screen.getByText("Dec 23")).toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});

test("a currency without cents takes whole prices only", async () => {
  const posted = [];
  global.fetch = vi.fn(async (url, options = {}) => {
    if (options.method === "POST") posted.push(JSON.parse(options.body));
    if (String(url).includes("/api/stripe/account")) return json({ account: { default_currency: "jpy", charges_enabled: true } });
    return json(options.method === "POST" ? { success: true, amount_total: 2000, currency: "jpy" } : { invoices: [] });
  });
  render(<Invoices user={user} leads={[]} />);
  fireEvent.click(await screen.findByRole("button", { name: "New invoice" }));
  fill();
  const price = screen.getByLabelText("Price");
  await waitFor(() => expect(screen.getByLabelText("Currency")).toHaveValue("jpy"));
  expect(price).toHaveAttribute("step", "1");
  expect(price).toHaveAttribute("inputmode", "numeric");
  fireEvent.change(price, { target: { value: "1000.75" } });
  // No amount that nobody typed, and the reason is at the price.
  expect(screen.getByText("Total in JPY")).toBeInTheDocument();
  expect(screen.queryByText(/1,00\d/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Send invoice" }));
  expect(price.validationMessage).toBe("JPY has no cents. Enter a whole number for the price.");
  expect(posted).toHaveLength(0);
  fireEvent.submit(price.form);
  expect(await screen.findByRole("alert")).toHaveTextContent("JPY has no cents. Enter a whole number for the price.");
  expect(posted).toHaveLength(0);

  fireEvent.change(price, { target: { value: "1000" } });
  expect(price).toBeValid();
  fireEvent.change(screen.getByLabelText("Quantity"), { target: { value: "2" } });
  expect(screen.getByText(/2,000$/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Send invoice" }));
  await waitFor(() => expect(posted).toHaveLength(1));
  expect(posted[0]).toMatchObject({ currency: "jpy", unit_amount: 1000, quantity: 2 });

  fireEvent.click(await screen.findByRole("button", { name: "New invoice" }));
  fireEvent.change(screen.getByLabelText("Currency"), { target: { value: "usd" } });
  expect(screen.getByLabelText("Price")).toHaveAttribute("step", "0.01");
});
