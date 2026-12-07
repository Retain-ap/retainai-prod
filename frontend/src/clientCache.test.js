import { beforeEach, expect, test } from "vitest";
import { clearClientCache } from "./clientCache";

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
