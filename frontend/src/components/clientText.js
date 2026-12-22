const MARKS = /\p{M}/gu;

/** What was typed and what is saved, in one form: "belanger" finds Bélanger. */
export const fold = (value) => String(value ?? "").normalize("NFD").replace(MARKS, "").toLowerCase();

/**
 * A number saved as one run of digits, written the way it is read here. One
 * that was typed with its own spaces, or is from elsewhere, is left alone.
 */
export function formatPhone(value) {
  const [, area, exchange, line] = /^(?:\+?1)?([2-9]\d{2})(\d{3})(\d{4})$/.exec(String(value || "").trim()) || [];
  return area ? `(${area}) ${exchange}-${line}` : value;
}

const mailbox = (value) => String(value ?? "").replace(/\s/g, "").toLowerCase();
/** A phone number as its digits, without a 1 before it. Fewer than seven are no one's number. */
const dialled = (value) => {
  const digits = String(value ?? "").replace(/\D/g, "").replace(/^1/, "");
  return digits.length < 7 ? "" : digits;
};

/** The client who already has the email address or phone number that was typed, and which of the two it is. */
export function sameContact(clients, typed) {
  const email = mailbox(typed.email);
  const phone = dialled(typed.phone);
  const byEmail = email && clients.find((client) => [client.email].concat(client.emails || []).some((item) => mailbox(item) === email));
  if (byEmail) return { client: byEmail, has: "email address" };
  const byPhone = phone && clients.find((client) => [client.phone, client.whatsapp].concat(client.phones || []).some((item) => dialled(item) === phone));
  return byPhone ? { client: byPhone, has: "phone number" } : null;
}
