// Carries the headline numbers of a free lost revenue scan into signup.
// Only two counts travel in the URL: never names, emails or phone numbers,
// so the scan's "your file never leaves this browser" promise still holds.

const MAX_LAPSED = 100000;
const MAX_VALUE = 100000000;

function wholeNumber(value, max) {
  const text = String(value ?? "").trim();
  if (!/^\d{1,9}$/.test(text)) return null;
  const number = Number(text);
  return number > 0 && number <= max ? number : null;
}

/** The signup link for a finished scan; plain /signup when nothing is at risk. */
export function signupHrefFromScan(result) {
  const lapsed = wholeNumber(result?.lapsedRegulars?.length, MAX_LAPSED);
  const value = wholeNumber(Math.round(Number(result?.yearlyAtRisk) || 0), MAX_VALUE);
  if (!lapsed || !value) return "/signup";
  return `/signup?from=scan&lapsed=${lapsed}&value=${value}`;
}

/** Reads the scan recap from a signup URL's query string, or null if absent or malformed. */
export function scanRecapFromSearch(search) {
  const params = new URLSearchParams(search || "");
  if (params.get("from") !== "scan") return null;
  const lapsed = wholeNumber(params.get("lapsed"), MAX_LAPSED);
  const value = wholeNumber(params.get("value"), MAX_VALUE);
  return lapsed && value ? { lapsed, value } : null;
}

export const cad = (value) => new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 }).format(value || 0);
