const MESSAGES = {
  auth_required: "Your session could not be verified. Log out and back in.",
  forbidden: "Only the workspace owner can manage team members.",
  already_member: "That person is already on this team.",
  email_in_use: "That email already belongs to another RetainAI workspace.",
  valid_email_required: "Enter a valid email address.",
  invalid_role: "Choose Manager or Member.",
  member_not_found: "That team member could not be found.",
  owner_role_locked: "The owner role cannot be changed.",
  cannot_remove_owner: "The workspace owner cannot be removed.",
  invite_not_found: "That invitation is no longer available.",
  invite_inactive: "That invitation is no longer active.",
  cannot_invite_owner: "You already own this workspace.",
};

/** The words shown for a team error code from the server. */
export function teamErrorMessage(code) {
  return MESSAGES[code] || "Something went wrong. Please try again.";
}
