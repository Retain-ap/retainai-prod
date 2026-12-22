import { beforeEach, expect, test, vi } from "vitest";
import { AUTOMATION_DRAFT, clearClientCache } from "./clientCache";

beforeEach(() => localStorage.clear());

test("removes cached client data and the signed-in profile but keeps device preferences", () => {
  localStorage.setItem("retainai_leads_owner@salon.test", JSON.stringify([{ name: "Ava", phone: "+14165550100" }]));
  localStorage.setItem("wa_template_render_cache_owner@salon.test_7", "Hi Ava");
  localStorage.setItem("user", JSON.stringify({ email: "owner@salon.test" }));
  localStorage.setItem("userEmail", "owner@salon.test");
  localStorage.setItem("rememberEmail", "owner@salon.test");
  localStorage.setItem("appSettings", "{}");
  localStorage.setItem("retainai_selected_calendar_owner@salon.test", "primary");

  const removed = clearClientCache();

  expect(removed.sort()).toEqual(["retainai_leads_owner@salon.test", "user", "userEmail", "wa_template_render_cache_owner@salon.test_7"]);
  expect(JSON.stringify({ ...localStorage })).not.toMatch(/Ava|5550100/);
  expect(localStorage.getItem("rememberEmail")).toBe("owner@salon.test");
  expect(localStorage.getItem("appSettings")).toBe("{}");
  expect(localStorage.getItem("retainai_selected_calendar_owner@salon.test")).toBe("primary");
});

test("does nothing when storage is unavailable", () => {
  expect(clearClientCache(null)).toEqual([]);
  const blocked = { get length() { throw new Error("blocked"); } };
  expect(clearClientCache(blocked)).toEqual([]);
});

test("clears the saved profile and preserves the other settings when writes work", () => {
  const preferences = { accent: "#123456", theme: "dark" };
  localStorage.setItem("appSettings", JSON.stringify({ ...preferences, user: { name: "Example" } }));

  expect(clearClientCache()).toEqual([]);
  expect(JSON.parse(localStorage.getItem("appSettings"))).toEqual({ ...preferences, user: null });
});

test.each([true, false])("with writes blocked, only discards settings containing a profile (profile present: %s)", (hasProfile) => {
  const saved = JSON.stringify({ theme: "dark", user: hasProfile ? { name: "Example" } : null });
  localStorage.setItem("appSettings", saved);
  localStorage.setItem("user", "Example");
  localStorage.setItem("rememberEmail", "fictional@example.test");
  const writes = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("Storage is full", "QuotaExceededError");
  });
  try {
    const removed = clearClientCache();
    expect(removed.sort()).toEqual(hasProfile ? ["appSettings", "user"] : ["user"]);
    expect(localStorage.getItem("appSettings")).toBe(hasProfile ? null : saved);
    expect(localStorage.getItem("user")).toBeNull();
    expect(localStorage.getItem("rememberEmail")).toBe("fictional@example.test");
  } finally {
    writes.mockRestore();
  }
});

test("clears other session data even if damaged settings cannot be removed", () => {
  localStorage.setItem("appSettings", '{"user":');
  localStorage.setItem("user", "Example");
  const remove = Storage.prototype.removeItem;
  const deletes = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function (key) {
    if (key === "appSettings") throw new DOMException("Deletion denied", "SecurityError");
    return remove.call(this, key);
  });
  try {
    expect(clearClientCache()).toEqual(["user"]);
    expect(deletes).toHaveBeenCalledWith("appSettings");
    expect(localStorage.getItem("user")).toBeNull();
  } finally {
    deletes.mockRestore();
  }
});

test("forgets an automation that was being edited in this tab", () => {
  sessionStorage.setItem(AUTOMATION_DRAFT, "{}");
  clearClientCache();
  expect(sessionStorage.getItem(AUTOMATION_DRAFT)).toBeNull();
});
