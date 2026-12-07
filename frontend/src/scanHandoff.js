// Carries the headline numbers of a free lost revenue scan into signup.
// The two counts stay in this tab's sessionStorage: the signup URL carries only
// `from=scan`, so business totals never reach the address bar, browser history,
// server or CDN access logs, or a Referer header. Names, emails and phone
// numbers are never stored, so the scan's "your file never leaves this
// browser" promise still holds.

const STORAGE_KEY = "retainai.scanRecap";
const MAX_LAPSED = 100000;
const MAX_VALUE = 100000000;

function wholeNumber(value, max) {
  const text = String(value ?? "").trim();
  if (!/^\d{1,9}$/.test(text)) return null;
  const number = Number(text);
  return number > 0 && number <= max ? number : null;
}

function headline(result) {
  const lapsed = wholeNumber(result?.lapsedRegulars?.length, MAX_LAPSED);
  const value = wholeNumber(Math.round(Number(result?.yearlyAtRisk) || 0), MAX_VALUE);
  return lapsed && value ? { lapsed, value } : null;
}

function tabStorage() {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null; // Storage can be blocked (privacy mode, sandboxed frames).
  }
}

/** The signup link for a finished scan; plain /signup when nothing is at risk. */
export function signupHrefFromScan(result) {
  return headline(result) ? "/signup?from=scan" : "/signup";
}

/** Keeps a finished scan's two headline counts for this tab's signup page. Returns whether it saved. */
export function rememberScanForSignup(result, storage = tabStorage()) {
  const recap = headline(result);
  if (!storage) return false;
  try {
    if (recap) storage.setItem(STORAGE_KEY, JSON.stringify(recap));
    else storage.removeItem(STORAGE_KEY);
    return Boolean(recap);
  } catch {
    return false;
  }
}

/**
 * What signup shows for a visit from the scan:
 * - null when the visit did not come from the scan;
 * - { sample: true } for the fictional salon, regardless of a prior tab recap;
 * - { lapsed, value } when this tab still holds a valid recap;
 * - { lapsed: null, value: null } when it came from the scan but the numbers
 *   are unavailable (new tab, storage blocked, tampered data), so signup can
 *   still show a recap without figures.
 * Totals in the query string (links made before Dec 2026) are ignored.
 */
export function scanRecapFromSearch(search, storage = tabStorage()) {
  const params = new URLSearchParams(search || "");
  if (params.get("from") === "sample") return { sample: true };
  if (params.get("from") !== "scan") return null;
  const fallback = { lapsed: null, value: null };
  if (!storage) return fallback;
  try {
    const saved = JSON.parse(storage.getItem(STORAGE_KEY) || "null");
    const lapsed = wholeNumber(saved?.lapsed, MAX_LAPSED);
    const value = wholeNumber(saved?.value, MAX_VALUE);
    return lapsed && value ? { lapsed, value } : fallback;
  } catch {
    return fallback;
  }
}

/** The signup path without any legacy totals, for history.replaceState; null when nothing needs removing. */
export function signupPathWithoutTotals(pathname, search) {
  const params = new URLSearchParams(search || "");
  if (!params.has("lapsed") && !params.has("value")) return null;
  params.delete("lapsed");
  params.delete("value");
  const rest = params.toString();
  return `${pathname}${rest ? `?${rest}` : ""}`;
}

export function forgetScanRecap(storage = tabStorage()) {
  try {
    storage?.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to clean up if storage is unavailable.
  }
}

export const cad = (value) => new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 }).format(value || 0);
