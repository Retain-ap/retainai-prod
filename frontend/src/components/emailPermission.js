/** "withdrawn", "confirmed" or "unknown". An unsubscribe outranks the saved status. */
export const emailPermission = (client) =>
  client?.email_opt_out ? "withdrawn" : client?.email_consent_status || "unknown";

const reachable = (client) => Boolean(client?.email && !client.email_delivery);

/** An email may go out only to a client who gave permission. */
export const mayEmail = (client) => reachable(client) && emailPermission(client) === "confirmed";

/** A draft may be prepared while permission is still unknown: sending checks again. */
export const mayDraft = (client) => reachable(client) && emailPermission(client) !== "withdrawn";
