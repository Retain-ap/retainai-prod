// Contacts are cached in localStorage so the dashboard paints before the
// server answers. That cache holds client names, emails, phones and notes, so
// it must not outlive the session on a shared front-desk computer.
// Device-only preferences (remembered login email, calendar notes, appointment
// display overrides) are kept.

const CLIENT_DATA_PREFIXES = [
  "retainai_leads_",            // contact list cache (server is authoritative)
  "wa_template_render_cache_",  // rendered WhatsApp templates with client names
];
const SESSION_KEYS = ["user", "userEmail"];
/** Edits to an automation that were not saved yet, kept for this tab only. */
export const AUTOMATION_DRAFT = "retainai:automation-draft";

function clearSavedProfile(storage, removed) {
  try {
    const settings = JSON.parse(storage.getItem("appSettings"));
    if (settings?.user == null) return;
    storage.setItem("appSettings", JSON.stringify({ ...settings, user: null }));
  } catch {
    // A full store can still allow deletion. Never leave an unreadable or
    // unsanitized settings record behind when the browser allows its removal.
    try {
      storage.removeItem("appSettings");
      removed.push("appSettings");
    } catch {
      // Other session keys may still be removable.
    }
  }
}

/** Removes cached client data and the signed-in profile from this browser. Returns the keys removed. */
export function clearClientCache(storage) {
  const removed = [];
  try { window.sessionStorage.removeItem(AUTOMATION_DRAFT); } catch { /* No window, or storage is blocked. */ }
  try {
    if (storage === undefined && typeof window !== "undefined") storage = window.localStorage;
    if (!storage) return removed;
    clearSavedProfile(storage, removed);
    const keys = [];
    for (let index = 0; index < storage.length; index += 1) keys.push(storage.key(index));
    keys
      .filter((key) => key && (SESSION_KEYS.includes(key) || CLIENT_DATA_PREFIXES.some((prefix) => key.startsWith(prefix))))
      .forEach((key) => {
        storage.removeItem(key);
        removed.push(key);
      });
  } catch {
    // Storage access itself can throw. Cleanup must not interrupt sign-out.
  }
  return removed;
}
