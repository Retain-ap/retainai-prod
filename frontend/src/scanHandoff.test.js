import { describe, expect, it } from "vitest";
import { scanRecapFromSearch, signupHrefFromScan } from "./scanHandoff";

describe("scan to signup handoff", () => {
  it("links to signup with only the two headline numbers", () => {
    const href = signupHrefFromScan({ lapsedRegulars: [{ name: "Ava", email: "ava@example.com" }, { name: "Liam" }], yearlyAtRisk: 11440.4 });
    expect(href).toBe("/signup?from=scan&lapsed=2&value=11440");
    expect(href).not.toMatch(/ava|liam/i);
  });

  it("uses plain signup when nothing is at risk", () => {
    expect(signupHrefFromScan({ lapsedRegulars: [], yearlyAtRisk: 0 })).toBe("/signup");
    expect(signupHrefFromScan(null)).toBe("/signup");
  });

  it("reads a valid recap and rejects tampered values", () => {
    expect(scanRecapFromSearch("?from=scan&lapsed=11&value=11440")).toEqual({ lapsed: 11, value: 11440 });
    expect(scanRecapFromSearch("?lapsed=11&value=11440")).toBeNull();
    expect(scanRecapFromSearch("?from=scan&lapsed=-3&value=11440")).toBeNull();
    expect(scanRecapFromSearch("?from=scan&lapsed=11&value=1e9")).toBeNull();
    expect(scanRecapFromSearch("?from=scan&lapsed=<b>&value=10")).toBeNull();
    expect(scanRecapFromSearch("")).toBeNull();
  });
});
