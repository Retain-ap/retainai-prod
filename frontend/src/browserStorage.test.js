import { vi } from "vitest";
import { readLocal, removeLocal, writeLocal } from "./browserStorage";

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

test("reads and writes when storage is available", () => {
  expect(writeLocal("k", "v")).toBe(true);
  expect(readLocal("k")).toBe("v");
  removeLocal("k");
  expect(readLocal("k")).toBeNull();
  expect(readLocal("missing")).toBeNull();
});

test("treats storage as empty when the browser denies access to it", () => {
  vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
    throw new DOMException("Storage access denied", "SecurityError");
  });
  expect(readLocal("k")).toBeNull();
  expect(writeLocal("k", "v")).toBe(false);
});

test("reports a failed write when storage is full", () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("Quota exceeded", "QuotaExceededError");
  });
  expect(writeLocal("k", "v")).toBe(false);
});

test("uses the default when a storage read is denied", () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new DOMException("Storage access denied", "SecurityError");
  });
  expect(readLocal("k")).toBeNull();
});
