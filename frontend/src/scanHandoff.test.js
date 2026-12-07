import { beforeEach, describe, expect, it } from "vitest";
import { rememberScanForSignup, scanRecapFromSearch, signupHrefFromScan, signupPathWithoutTotals } from "./scanHandoff";

const scan = { lapsedRegulars: [{ name: "Ava", email: "ava@example.com" }, { name: "Liam" }], yearlyAtRisk: 11440.4 };

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
    dump: () => [...data.values()].join(""),
  };
}

describe("scan to signup handoff", () => {
  let storage;
  beforeEach(() => { storage = memoryStorage(); });

  it("links to signup without any business totals in the URL", () => {
    const href = signupHrefFromScan(scan);
    expect(href).toBe("/signup?from=scan");
    expect(href).not.toMatch(/11440|lapsed|value|ava|liam/i);
  });

  it("uses plain signup when nothing is at risk", () => {
    expect(signupHrefFromScan({ lapsedRegulars: [], yearlyAtRisk: 0 })).toBe("/signup");
    expect(signupHrefFromScan(null)).toBe("/signup");
  });

  it("keeps only the two counts in this tab's storage and reads them back", () => {
    expect(rememberScanForSignup(scan, storage)).toBe(true);
    expect(storage.dump()).not.toMatch(/ava|liam|@/i);
    expect(scanRecapFromSearch("?from=scan", storage)).toEqual({ lapsed: 2, value: 11440 });
  });

  it("ignores totals in the query string, including links made before this change", () => {
    expect(scanRecapFromSearch("?from=scan&lapsed=11&value=11440", storage)).toEqual({ lapsed: null, value: null });
    expect(scanRecapFromSearch("?lapsed=11&value=11440", storage)).toBeNull();
  });

  it("falls back to a recap without figures when storage is missing, blocked or tampered", () => {
    expect(scanRecapFromSearch("?from=scan", null)).toEqual({ lapsed: null, value: null });
    const blocked = { getItem: () => { throw new Error("blocked"); } };
    expect(scanRecapFromSearch("?from=scan", blocked)).toEqual({ lapsed: null, value: null });
    storage.setItem("retainai.scanRecap", JSON.stringify({ lapsed: -3, value: 10 }));
    expect(scanRecapFromSearch("?from=scan", storage)).toEqual({ lapsed: null, value: null });
    storage.setItem("retainai.scanRecap", "{not json");
    expect(scanRecapFromSearch("?from=scan", storage)).toEqual({ lapsed: null, value: null });
    storage.setItem("retainai.scanRecap", JSON.stringify({ lapsed: "<b>", value: 1e9 }));
    expect(scanRecapFromSearch("?from=scan", storage)).toEqual({ lapsed: null, value: null });
    expect(scanRecapFromSearch("", storage)).toBeNull();
  });

  it("clears a stale recap when a later scan has nothing at risk", () => {
    rememberScanForSignup(scan, storage);
    expect(rememberScanForSignup({ lapsedRegulars: [], yearlyAtRisk: 0 }, storage)).toBe(false);
    expect(scanRecapFromSearch("?from=scan", storage)).toEqual({ lapsed: null, value: null });
  });

  it("strips legacy totals from the signup path", () => {
    expect(signupPathWithoutTotals("/signup", "?from=scan&lapsed=11&value=11440")).toBe("/signup?from=scan");
    expect(signupPathWithoutTotals("/signup", "?from=scan")).toBeNull();
    expect(signupPathWithoutTotals("/signup", "")).toBeNull();
  });
});
