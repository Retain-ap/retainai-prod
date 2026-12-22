import { workspaceRequest } from "./workspaceRequest";
// Safe whole-list contact saves.
//
// The backend stores a workspace's contacts as one list and returns a
// revision for it. A save sends the revision it was built from; if anything
// changed the list since (an import, another tab, a webhook) the server
// answers 409 with the current list instead of overwriting it. The client then
// re-applies only the change the user made and tries again.

import { apiUrl } from "./apiBase";

const UNREACHABLE = "RetainAI could not be reached. Check your connection.";

export const leadKey = (lead) => String(lead?.id ?? lead?.email ?? "");
const emailKey = (lead) => String(lead?.email || "").trim().toLowerCase();

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().filter((key) => value[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

export const sameValue = (a, b) => stable(a) === stable(b);

/** The contacts one user action added, changed or deleted. `onlyWith` is the address their client was found by. */
export function diffLeads(previous = [], next = [], onlyWith = "") {
  const before = new Map(previous.map((lead) => [leadKey(lead), lead]));
  const after = new Map(next.map((lead) => [leadKey(lead), lead]));
  const upserts = [];
  const deletes = [];
  after.forEach((lead, key) => {
    const base = before.get(key);
    if (!base || !sameValue(base, lead)) upserts.push({ key, base: base || null, next: lead, ...(onlyWith ? { onlyWith } : {}) });
  });
  before.forEach((base, key) => {
    if (!after.has(key)) deletes.push({ key, base });
  });
  return { upserts, deletes };
}

export const hasChanges = (changes) => Boolean(changes && (changes.upserts.length || changes.deletes.length));

// The editor appends notes. Replay just the new tail, including on a retry
// after a lost response. Never restore a note removed on another device.
function appendUpdates(base, next, current) {
  if (![base, next, current].every(Array.isArray) || !sameValue(next.slice(0, base.length), base)) return null;
  const merged = [...current];
  for (const update of next.slice(base.length)) {
    const existing = merged.find(item => update?.id ? item?.id === update.id : sameValue(item, update));
    if (!existing) merged.push(update);
    else if (!sameValue(existing, update)) return null;
  }
  return merged;
}

function mergeTags(base, next, current) {
  const kept = current.filter(tag => !base.includes(tag) || next.includes(tag));
  return [...new Set([...kept, ...next.filter(tag => !base.includes(tag))])];
}

/**
 * Apply a user's changes onto the server's current list.
 *
 * Only the fields the user changed are written, so edits made elsewhere to
 * other fields of the same contact survive. A contact deleted here but changed
 * elsewhere is kept; a contact edited here but deleted elsewhere is restored.
 */
export function applyLeadChanges(server = [], changes = { upserts: [], deletes: [] }) {
  const leads = [...server];
  const position = new Map(leads.map((lead, index) => [leadKey(lead), index]));
  const conflicts = [];
  const label = (lead) => lead?.name || lead?.email || "a contact";

  changes.upserts.forEach(({ key, base, next, patchOnly, onlyWith }) => {
    const index = position.get(key);
    // The client was found by an address: they must still be the only one with it.
    if (onlyWith && !(emailKey(leads[index]) === onlyWith && leads.filter((lead) => emailKey(lead) === onlyWith).length === 1)) {
      conflicts.push({ key, name: label(leads[index] || next), reason: "address_moved" });
      return;
    }
    // Done acknowledges the website request the owner actually saw. A retry
    // must not recreate a deleted contact, close a later request, or replace
    // tags added from another device.
    const handlingRequest = base && next.request_handled_at &&
      next.request_handled_at !== base.request_handled_at;
    if (handlingRequest && (index === undefined ||
        !sameValue(base.website_requests, leads[index].website_requests))) return;
    if (index === undefined && patchOnly) {
      conflicts.push({ key, name: label(next), reason: "missing" });
      return;
    }
    if (index === undefined) {
      if (base) conflicts.push({ key, name: label(next), reason: "restored" });
      position.set(key, leads.length);
      leads.push(next);
      return;
    }
    const current = leads[index];
    if (!base) {
      leads[index] = { ...current, ...next };
      return;
    }
    const merged = { ...current };
    new Set([...Object.keys(base), ...Object.keys(next)]).forEach((field) => {
      if (sameValue(base[field], next[field])) return;
      if (handlingRequest && field === "tags") {
        merged.tags = (Array.isArray(current.tags) ? current.tags : []).filter(
          (tag) => String(tag).toLowerCase() !== "new request"
        );
        return;
      }
      if (sameValue(current[field], next[field])) return;
      if (!sameValue(current[field], base[field])) {
        if (field === "updated_at") {
          // A clock, not something anyone typed. Keep the later one.
          if (next[field] && !(new Date(current[field]) >= new Date(next[field]))) merged[field] = next[field];
          return;
        }
        const values = [base[field] ?? [], next[field] ?? [], current[field] ?? []];
        if (field === "tags" && values.every(Array.isArray)) {
          merged.tags = mergeTags(...values);
          return;
        }
        if (field === "updates") {
          const updates = appendUpdates(...values);
          if (updates) {
            merged.updates = updates;
            return;
          }
        }
        const labels = { phone: "phone number", name: "name", email: "email", birthday: "birthday",
          notes: "notes", updates: "notes", reminders: "reminders", appointments: "appointments", tags: "tags",
          rebook_interval_days: "rebooking interval" };
        conflicts.push({ key, name: label(current), field: labels[field] || "details", reason: "field_changed" });
        return;
      }
      if (next[field] === undefined) delete merged[field];
      else merged[field] = next[field];
    });
    leads[index] = merged;
  });

  const removed = new Set();
  changes.deletes.forEach(({ key, base }) => {
    const index = position.get(key);
    if (index === undefined) return;
    if (sameValue(leads[index], base)) removed.add(index);
    else conflicts.push({ key, name: label(leads[index]), reason: "changed_elsewhere" });
  });
  return { leads: leads.filter((_, index) => !removed.has(index)), conflicts };
}

/** Apply several change sets in order (unsaved earlier edits first). */
export function applyAllChanges(server = [], changeSets = []) {
  let leads = server;
  const conflicts = [];
  changeSets.filter(hasChanges).forEach((changes) => {
    const result = applyLeadChanges(leads, changes);
    leads = result.leads;
    conflicts.push(...result.conflicts);
  });
  return { leads, conflicts };
}

/**
 * Save `changeSets` against the last list the server confirmed.
 *
 * `server` is { revision, leads } as last returned by the backend and is
 * updated in place with exactly what the server stored. Without a confirmed
 * list, `load()` fetches one first: a whole-list save is never sent without
 * the revision it was built from.
 */
export async function saveLeadChanges({ send, load, server, changeSets, maxAttempts = 3 }) {
  const refresh = async () => {
    const fresh = await load();
    if (!fresh?.revision || !Array.isArray(fresh.leads)) throw new Error("Could not load the latest contacts.");
    server.revision = fresh.revision;
    server.leads = fresh.leads;
  };
  if (!server.revision) await refresh();
  let body = applyAllChanges(server.leads, changeSets);
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const { status, data } = await send({ leads: body.leads, base_revision: server.revision });
    if (status === 409 && data?.error === "leads_changed" && Array.isArray(data.leads) && data.revision) {
      server.revision = data.revision;
      server.leads = data.leads;
      body = applyAllChanges(data.leads, changeSets);
      continue;
    }
    if (status === 428) {
      await refresh();
      body = applyAllChanges(server.leads, changeSets);
      continue;
    }
    if (status >= 200 && status < 300 && data?.ok === true && Number(data?.count) === body.leads.length) {
      // Keep the list exactly as stored (the server may have kept a customer's
      // unsubscribe) paired with its revision, as the base for the next save.
      server.revision = data.revision || "";
      server.leads = Array.isArray(data.leads) ? data.leads : body.leads;
      return { leads: server.leads, conflicts: body.conflicts };
    }
    throw new Error(data?.error || `Your client changes could not be saved (${status})`);
  }
  throw new Error("Contacts kept changing while saving. Reload the page and try again.");
}

/** GET/POST /api/leads for one workspace, in the shape saveLeadChanges expects. */
export function createLeadsApi(email, fetchImpl = (...args) => fetch(...args)) {
  const headers = { Accept: "application/json", ...(email ? { "X-User-Email": email } : {}) };
  return {
    async load() {
      const res = await workspaceRequest(apiUrl("leads"), { method: "GET", credentials: "include", headers }, fetchImpl);
      const data = res.data;
      if (!res.ok || !Array.isArray(data?.leads)) throw new Error(data?.error || `Could not load contacts (${res.status})`);
      return { revision: data?.revision || "", leads: data.leads };
    },
    async send(payload) {
      const res = await fetchImpl(apiUrl("leads"), {
        method: "POST",
        credentials: "include",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }).catch(() => {
        // The browser's own words for this are "Failed to fetch".
        throw Object.assign(new Error(UNREACHABLE), { lost: true });
      });
      const data = await res.json().catch(() => ({}));
      return { status: res.status, data };
    },
  };
}

/**
 * For screens without the dashboard's confirmed list: load the latest list,
 * apply only these changes and save it with that list's revision.
 */
export function saveFreshLeadChanges(api, changeSets) {
  return saveLeadChanges({ send: api.send, load: api.load, server: { revision: "", leads: [] }, changeSets });
}

/** A change set that writes only `patch`'s fields onto one existing contact. */
export function leadPatchChanges(lead, patch) {
  return { upserts: [{ key: leadKey(lead), base: lead, next: { ...lead, ...patch }, patchOnly: true }], deletes: [] };
}

/**
 * What to show after reloading the list while edits are still unsaved.
 *
 * Returns the list to display and the new base for the pending (debounced)
 * edits, so that diffing the display against that base later yields exactly
 * the pending edits: nothing imported or changed elsewhere is reverted.
 */
export function rebaseOnReload({ serverLeads, unsaved = [], pendingBase = null, shown = [] }) {
  const { leads, conflicts } = applyAllChanges(serverLeads, unsaved);
  if (!pendingBase) return { shown: leads, pendingBase: null, conflicts };
  const pending = applyLeadChanges(leads, diffLeads(pendingBase, shown));
  return { shown: pending.leads, pendingBase: leads, conflicts: [...conflicts, ...pending.conflicts] };
}

export function conflictMessage(conflicts = []) {
  if (!conflicts.length) return "";
  const refused = conflicts.filter(item => ["field_changed", "missing", "address_moved"].includes(item.reason));
  if (refused.length) {
    return [...new Set(refused.map(item => (item.reason === "missing"
      ? `${item.name} is no longer in your client list, so the change was not saved.`
      : item.reason === "address_moved" ? `The email address on this booking no longer belongs only to ${item.name}, so nothing was added to their record.`
      : `Someone else changed ${item.name}’s ${item.field}. We kept their change. Review the client and edit again if needed.`)
    ))].join(" ");
  }
  const kept = conflicts.filter((item) => item.reason === "changed_elsewhere").map((item) => item.name);
  const restored = conflicts.filter((item) => item.reason === "restored").map((item) => item.name);
  const parts = [];
  if (kept.length) parts.push(`not deleted because they were changed elsewhere: ${kept.join(", ")}`);
  if (restored.length) parts.push(`kept with your edits although they were deleted elsewhere: ${restored.join(", ")}`);
  return `Your changes were saved. Some contacts were changed at the same time and were ${parts.join("; ")}.`;
}

/** "The change for Samir Khan is", for one client or several, new ones included. */
function changedIn(changeSets) {
  const clients = new Map();
  changeSets.filter(hasChanges).forEach(({ upserts, deletes }) => [...upserts, ...deletes].forEach(({ key, base, next }) => {
    const { name, email, phone } = next || base;
    clients.set(key, { name: name || email || phone || "one client", added: clients.get(key)?.added || !base });
  }));
  if (clients.size !== 1) return `The changes for ${clients.size} clients are`;
  const [{ name, added }] = clients.values();
  return added ? `${name} is` : `The change for ${name} is`;
}

/**
 * Which changes only this page still has, and what to do. Empty when there are
 * none. A reason is given when there is something to do about it: the server
 * writes the others for programs.
 */
export function notSavedWords(changeSets, reason = "") {
  if (!changeSets.some(hasChanges)) return "";
  const keep = reason === UNREACHABLE ? "Check your connection, keep"
    : reason === "authentication_required" ? "You are logged out. Log in again in another tab. Keep" : "Keep";
  return `${changedIn(changeSets)} not saved yet. ${keep} this page open and try again.`;
}

export const savedWords = (changeSets) => `${changedIn(changeSets)} saved.`;
export const lostOnLogoutWords = (changeSets) => `${changedIn(changeSets)} not saved yet and will be lost. Log out anyway?`;
