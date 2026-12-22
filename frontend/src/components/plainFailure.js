// What to tell the owner when a request fails. Sentences the server wrote for
// people pass through; error codes and browser messages become plain words.
const UNREACHABLE = "RetainAI could not be reached. Check your connection and try again.";

const CODES = new Map([
  ["authentication_required", "You have been signed out. Log in again to carry on."],
  ["forbidden", "Only the workspace owner can do this."],
  ["invoice_customer_email_missing", "This invoice has no client email address, so there is nobody to remind."],
  ["SendGrid not configured", "RetainAI cannot send email right now, so nothing was sent."],
]);

const NETWORK = /failed to fetch|load failed|networkerror|network request failed/i;
// write_failed, OPENROUTER_API_KEY, "HTTP 502", "Unexpected response type: text/html"
const TECHNICAL = /^\S+$|\b[A-Z]+_[A-Z_]+\b|\bHTTP \d|\(\d{3}\)|unexpected (response|token)|not valid json/i;

export default function plainFailure(error, fallback) {
  const text = String((typeof error === "string" ? error : error?.message || error?.error) || "").trim();
  if (CODES.has(text)) return CODES.get(text);
  if (NETWORK.test(text)) return UNREACHABLE;
  return !text || TECHNICAL.test(text) ? fallback : text;
}
