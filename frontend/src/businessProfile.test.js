import { vi } from "vitest";
import { HELD_DRAFT_MAX_CHARS, allowHeldDrafts, consumeHeldDraft, dropHeldDrafts, heldDraftPart, heldDraftScope, heldDraftsUnder, holdDraft, peekHeldDraft } from "./businessProfile";

afterEach(() => {
  sessionStorage.clear();
  vi.restoreAllMocks();
});

test("scopes name the workspace and the signed-in person, and refuse unknown parts", () => {
  const member = { email: "Staff@Example.com", org_id: "Owner@Example.com" };
  expect(heldDraftScope("messages", member, "lead-1")).toBe(heldDraftScope("messages", { email: "staff@example.com", org_id: "owner@example.com" }, "lead-1"));
  expect(heldDraftScope("messages", member, "lead-1")).not.toBe(heldDraftScope("messages", { email: "owner@example.com" }, "lead-1"));
  expect(heldDraftScope("messages", member, "lead-1")).not.toBe(heldDraftScope("messages", member, "lead-2"));
  expect(heldDraftScope("messages", {}, "lead-1")).toBe("");
  expect(heldDraftScope("messages", member, "")).toBe("");
  expect(heldDraftScope("messages", member, undefined)).toBe("");
  expect(holdDraft("", { text: "x" })).toBe(false);
  expect(sessionStorage.length).toBe(0);
});

test("held text is kept whole up to the send limit and refused beyond it, never cut short", () => {
  const scope = heldDraftScope("ai-studio", { email: "owner@example.com" });
  expect(HELD_DRAFT_MAX_CHARS).toBe(5000);
  expect(holdDraft(scope, { draft: "x".repeat(HELD_DRAFT_MAX_CHARS + 1) })).toBe(false);
  expect(sessionStorage.getItem(scope)).toBeNull();
  expect(holdDraft(scope, { draft: "y".repeat(HELD_DRAFT_MAX_CHARS) })).toBe(true);
  expect(peekHeldDraft(scope).draft).toHaveLength(HELD_DRAFT_MAX_CHARS);
});

test("peeking keeps a held draft, and consuming leaves a newer draft alone", () => {
  const scope = heldDraftScope("ai-studio", { email: "owner@example.com" });
  holdDraft(scope, { draft: "first", nested: { ignored: true } });
  const first = peekHeldDraft(scope);
  expect(first.draft).toBe("first");
  expect(first.nested).toBeUndefined();
  expect(peekHeldDraft(scope)).toEqual(first);

  holdDraft(scope, { draft: "newer" });
  consumeHeldDraft(scope, first);
  expect(peekHeldDraft(scope).draft).toBe("newer");
  consumeHeldDraft(scope, peekHeldDraft(scope));
  expect(sessionStorage.getItem(scope)).toBeNull();
});

test("signing out forgets every held draft, and a screen closing after it holds none", () => {
  const scope = heldDraftScope("ai-studio", { email: "owner@example.com" });
  holdDraft(scope, { context: "Going through a hard time" });
  sessionStorage.setItem("something-else", "kept");
  dropHeldDrafts();
  expect(holdDraft(scope, { context: "Going through a hard time" })).toBe(false);
  expect(Object.keys(sessionStorage)).toEqual(["something-else"]);
  allowHeldDrafts();
  expect(holdDraft(scope, { draft: "Next person" })).toBe(true);
});

test("an expired held draft is not restored", () => {
  const scope = heldDraftScope("ai-studio", { email: "owner@example.com" });
  const now = Date.now();
  vi.spyOn(Date, "now").mockReturnValue(now - 13 * 60 * 60 * 1000);
  holdDraft(scope, { draft: "old" });
  Date.now.mockReturnValue(now);
  expect(peekHeldDraft(scope)).toBeNull();
});

test("the drafts under one scope are listed newest first, and old ones are removed", () => {
  const owner = { email: "owner@example.com" };
  const all = heldDraftScope("ai-studio", owner);
  const now = Date.now();
  expect(heldDraftPart(all, "a:b")).toBe(heldDraftScope("ai-studio", owner, "a:b"));
  expect([heldDraftPart(all, ""), heldDraftPart("", "a")]).toEqual(["", ""]);
  const clock = vi.spyOn(Date, "now");
  const hold = (scope, draft, hoursAgo) => {
    clock.mockReturnValue(now - hoursAgo * 60 * 60 * 1000);
    holdDraft(scope, { draft });
  };
  hold(heldDraftPart(all, "one"), "older", 2);
  hold(heldDraftPart(all, "two"), "newer", 1);
  hold(heldDraftPart(all, "three"), "too old", 13);
  hold(heldDraftScope("ai-studio-send", owner, "one"), "another kind", 0);
  hold(heldDraftScope("ai-studio", { email: "other@example.com" }, "one"), "another person", 0);
  clock.mockReturnValue(now);
  expect(heldDraftsUnder(all).map((held) => [held.draft, held.scope])).toEqual([
    ["newer", heldDraftPart(all, "two")], ["older", heldDraftPart(all, "one")],
  ]);
  expect(sessionStorage).toHaveLength(4);
  expect(heldDraftsUnder("")).toEqual([]);
});
