// Contacts are cached in localStorage so the dashboard paints before the
// server answers. That cache holds client names, emails, phones and notes, so
// it must not outlive the session on a shared front-desk computer.
// Device-only preferences (remembered login email, calendar notes, appointment
// display overrides, settings) are kept.

const CLIENT_DATA_PREFIXES = [
  "retainai_leads_",            // contact list cache (server is authoritative)
  "wa_template_render_cache_",  // rendered WhatsApp templates with client names
];
const SESSION_KEYS = ["user", "userEmail"];

/** Removes cached client data and the signed-in profile from this browser. Returns the keys removed. */
export function clearClientCache(storage = typeof window === "undefined" ? null : window.localStorage) {
  if (!storage) return [];
  const removed = [];
  try {
    const keys = [];
    for (let index = 0; index < storage.length; index += 1) keys.push(storage.key(index));
    keys
      .filter((key) => key && (SESSION_KEYS.includes(key) || CLIENT_DATA_PREFIXES.some((prefix) => key.startsWith(prefix))))
      .forEach((key) => {
        storage.removeItem(key);
        removed.push(key);
      });
  } catch {
    // Storage may be blocked; there is nothing cached to remove then.
  }
  return removed;
}
