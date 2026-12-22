import { vi } from "vitest";
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import WhatsAppHealthCard from "./WhatsAppHealthCard";

function response(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

function installWhatsAppResponses({ graphOk, graphError = "Invalid OAuth access token" }) {
  global.fetch = vi.fn().mockImplementation((url) => {
    const value = String(url);
    if (value.includes("whatsapp/inbound-health")) {
      return Promise.resolve(response({ webhook_last_seen_at: "2026-09-03T12:00:00Z", unmatched_count: 0 }));
    }
    if (value.includes("integrations/whatsapp")) {
      return Promise.resolve(response({ phone_id: "phone", waba_id: "waba", source: "workspace" }));
    }
    if (value.includes("whatsapp/templates")) {
      return Promise.resolve(response({ templates: [{ name: "follow_up", status: "APPROVED" }] }));
    }
    return Promise.resolve(response({
      has_token: true,
      has_phone_id: true,
      has_waba_id: true,
      graph_ok: graphOk,
      graph_error: graphOk ? "" : graphError,
      webhook_last_seen_at: "2026-09-03T12:00:00Z",
    }));
  });
}

test("does not report WhatsApp connected when Meta rejects the stored credentials", async () => {
  installWhatsAppResponses({ graphOk: false });
  render(<WhatsAppHealthCard user={{ email: "owner@example.com", role: "owner" }} />);

  expect(await screen.findByText("Check setup")).toBeInTheDocument();
  expect(screen.queryByText("Connected")).not.toBeInTheDocument();
  expect(await screen.findByText(/Meta could not validate this connection/i)).toHaveTextContent(
    "Invalid OAuth access token"
  );
});

test("reports connected only when credentials, templates, and webhook are ready", async () => {
  installWhatsAppResponses({ graphOk: true });
  render(<WhatsAppHealthCard user={{ email: "owner@example.com", role: "owner" }} />);

  expect(await screen.findByText("Connected")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Manage WhatsApp" }));
  expect(screen.getByText(/Meta API credentials validated/i)).toHaveClass("ready");
});

test("a workspace without WhatsApp says so and opens the form when asked", async () => {
  global.fetch = vi.fn((url) => Promise.resolve(String(url).includes("templates")
    ? response({ error: "Missing token or phone id" }, 400)
    : response({ has_token: false, has_phone_id: false, has_waba_id: false, graph_ok: false, credential_source: "disconnected" })));
  render(<WhatsAppHealthCard user={{ email: "owner@example.com", role: "owner" }} />);

  expect(await screen.findByText("Not connected")).toBeInTheDocument();
  expect(screen.queryByLabelText("Phone number ID")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Connect WhatsApp" }));
  expect(screen.getByLabelText("Phone number ID")).toBeInTheDocument();
});

test("disconnecting WhatsApp asks first", async () => {
  installWhatsAppResponses({ graphOk: true });
  render(<WhatsAppHealthCard user={{ email: "owner@example.com", role: "owner" }} />);
  fireEvent.click(await screen.findByRole("button", { name: "Manage WhatsApp" }));
  fireEvent.click(screen.getByRole("button", { name: "Disconnect WhatsApp" }));
  const deletes = () => global.fetch.mock.calls.filter(([, options]) => options?.method === "DELETE");
  expect(await screen.findByRole("dialog", { name: "Disconnect WhatsApp?" })).toBeInTheDocument();
  expect(deletes()).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
  expect(deletes()).toHaveLength(1);
  expect(await screen.findByText("Connected")).toBeInTheDocument();
});

test("changing the details takes the keyboard to the form and back, and says when they are saved", async () => {
  installWhatsAppResponses({ graphOk: true });
  render(<WhatsAppHealthCard user={{ email: "owner@example.com", role: "owner" }} />);
  fireEvent.click(await screen.findByRole("button", { name: "Manage WhatsApp" }));
  fireEvent.click(screen.getByRole("button", { name: "Change details" }));
  expect(screen.getByLabelText("Meta access token")).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByRole("button", { name: "Change details" })).toHaveFocus();

  fireEvent.click(screen.getByRole("button", { name: "Change details" }));
  fireEvent.change(screen.getByLabelText("Phone number ID"), { target: { value: "phone-2" } });
  fireEvent.click(screen.getByRole("button", { name: "Check and save" }));
  expect(await screen.findByText("Your WhatsApp details are saved.")).toHaveAttribute("role", "status");
  await waitFor(() => expect(screen.getByRole("button", { name: "Change details" })).toHaveFocus());
  const [, options] = global.fetch.mock.calls.find(([, call]) => call?.method === "POST");
  expect(JSON.parse(options.body)).toMatchObject({ phone_id: "phone-2", waba_id: "waba" });
});

test("a check that failed can be tried again without losing the keyboard's place", async () => {
  global.fetch = vi.fn().mockRejectedValue(new Error("WhatsApp could not be reached."));
  render(<WhatsAppHealthCard user={{ email: "owner@example.com", role: "owner" }} />);
  expect(await screen.findByRole("alert")).toHaveTextContent("could not be reached");
  installWhatsAppResponses({ graphOk: true });
  const retry = screen.getByRole("button", { name: "Try again with WhatsApp" });
  retry.focus();
  fireEvent.click(retry);
  expect(retry).toHaveFocus();
  expect(await screen.findByText("Connected")).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole("button", { name: "Manage WhatsApp" })).toHaveFocus());
});
