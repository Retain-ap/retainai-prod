import { apiUrl } from "../apiBase";
import { consumeHeldDraft, heldDraftScope, holdDraft, isBusinessProfileRequired, peekHeldDraft } from "../businessProfile";

const UNCONFIRMED = "We could not confirm that this email was sent. Check Notifications before you send it again.";

const newKey = () => (typeof crypto !== "undefined" && crypto.randomUUID
  ? crypto.randomUUID()
  : `ai-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

/**
 * Emails one client what was written in AI Studio. An error marked
 * `unconfirmed` means nobody knows yet whether the email went out: there was no
 * answer, or none that says. The message then keeps its key in this tab, so the
 * same words sent again finish that send instead of reaching the client twice.
 */
export default async function sendAiEmail(user, message) {
  const scope = heldDraftScope("ai-studio-send", user, message.leadEmail);
  const last = peekHeldDraft(scope);
  const same = last && Object.keys(message).every((field) => last[field] === message[field]);
  const body = { ...message, idempotency_key: same ? last.idempotency_key : newKey() };
  const held = holdDraft(scope, body) ? peekHeldDraft(scope) : null;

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
  // A refusal before the send, such as being signed out, says nothing about an earlier try.
  if (response.ok || data.sent === false) consumeHeldDraft(scope, held);
  if (!response.ok || data?.ok === false || isBusinessProfileRequired(data)) {
    throw Object.assign(new Error(data.error || "Message could not be sent."), { code: data.code });
  }
}
