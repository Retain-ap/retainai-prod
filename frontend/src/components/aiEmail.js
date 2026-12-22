import { apiUrl } from "../apiBase";
import { consumeHeldDraft, heldDraftPart, heldDraftScope, heldDraftsUnder, holdDraft, isBusinessProfileRequired, peekHeldDraft } from "../businessProfile";

const UNCONFIRMED = "We could not confirm that this email was sent. Check Notifications before you send it again.";
const UNSETTLED_MAX = 20;

const newKey = () => (typeof crypto !== "undefined" && crypto.randomUUID
  ? crypto.randomUUID()
  : `ai-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

const address = (value) => String(value || "").trim().toLowerCase();
export const sameAddress = (one, other) => address(one) === address(other);

/*
 * One send is one client, the address on screen and the words. While nobody
 * knows what became of it, it keeps its key in this tab, whatever is sent in
 * between: the same send again carries the same key, so the server finishes it
 * or says how it ended instead of emailing the client twice. Another address or
 * other words are another send, with a key of its own. A key is dropped once
 * the server says the email was sent, or that it was not (`sent: false`, or a
 * first try refused); after 12 hours; or when UNSETTLED_MAX newer ones are waiting.
 */
const sendsOf = (user) => heldDraftScope("ai-studio-send", user);
const unsettled = (user, { leadId, leadEmail, message }) => heldDraftsUnder(sendsOf(user)).find((send) =>
  String(send.leadId ?? "") === String(leadId ?? "") && sameAddress(send.leadEmail, leadEmail) && send.message === message);

/** Whether this very send went out before and its outcome is still unknown. */
export const isUnsettled = (user, send) => Boolean(unsettled(user, send));

/**
 * Emails one client what was written in AI Studio. An error marked
 * `unconfirmed` means nobody knows yet whether the email went out: there was no
 * answer, or none that says.
 */
export default async function sendAiEmail(user, message) {
  const earlier = unsettled(user, message);
  const body = { ...message, idempotency_key: earlier?.idempotency_key || newKey() };
  const scope = heldDraftPart(sendsOf(user), body.idempotency_key);
  const held = holdDraft(scope, body);
  const thisTry = peekHeldDraft(scope);
  heldDraftsUnder(sendsOf(user)).slice(UNSETTLED_MAX).forEach((send) => consumeHeldDraft(send.scope, send));

  let response = null;
  let data = null;
  try {
    response = await fetch(apiUrl("send-ai-message"), {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
    });
    data = await response.json();
  } catch {}
  if (!response?.ok && (!data?.error || data.delivery_held)) {
    throw Object.assign(new Error(data?.error || (held ? `${UNCONFIRMED} The same words will not go out twice.` : UNCONFIRMED)), { unconfirmed: true });
  }
  // A refusal before the send, such as being signed out, ends a first try but says nothing about an earlier one.
  if (response.ok || data.sent === false || (!earlier && response.status < 500)) consumeHeldDraft(scope, thisTry);
  if (data?.code === "client_email_changed") window.dispatchEvent(new Event("leads:changed"));
  if (!response.ok || data?.ok === false || isBusinessProfileRequired(data)) {
    throw Object.assign(new Error(data.error || "Message could not be sent."), { code: data.code });
  }
}
