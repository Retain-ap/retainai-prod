import { apiUrl } from "../apiBase";

/** Fetch JSON with the session. A refusal throws an error with `status` and `raw`. */
export async function fetchJson(url, opts = {}) {
  const res = await fetch(url, {
    credentials: "include",
    ...opts,
    headers: {
      Accept: "application/json",
      ...(opts.headers || {}),
    },
  });

  const ct = (res.headers.get("content-type") || "").toLowerCase();
  const raw = await res.text();

  if (!res.ok) {
    const err = new Error(`HTTP ${res.status} ${res.statusText} @ ${url}\n${raw.slice(0, 300)}`);
    err.status = res.status;
    err.raw = raw;
    throw err;
  }

  if (ct.includes("application/json")) {
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  return raw;
}

export async function postJson(path, payload) {
  return fetchJson(apiUrl(path), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

/** What the server said, as it said it: a code such as "email_in_use", or a sentence. */
export function serverError(err) {
  try {
    return String(JSON.parse(err?.raw || "{}")?.error || "");
  } catch {
    return "";
  }
}

const TEAM_PROBLEMS = {
  auth_required: "Your session could not be verified. Log out and back in.",
  forbidden: "Only the workspace owner can manage team members.",
  already_member: "That person is already on this team.",
  email_in_use: "That email already belongs to another RetainAI workspace.",
  cannot_invite_owner: "That is the workspace owner's own email.",
  valid_email_required: "Enter a valid email address.",
  invalid_role: "Choose Manager or Member.",
  member_not_found: "That team member could not be found.",
  owner_role_locked: "The owner role cannot be changed.",
  cannot_remove_owner: "The workspace owner cannot be removed.",
  invite_not_found: "That invitation is no longer available.",
  invite_inactive: "That invitation is no longer active.",
  already_accepted: "That invitation was already accepted.",
};

export const teamProblem = (code) => TEAM_PROBLEMS[code] || "Something went wrong. Please try again.";
