// The day each policy last changed. Its page shows this date and sign-up records
// it, so an account says which text was agreed to. backend/app.py falls back to
// the same two dates; change them together.
export const TERMS_VERSION = "2026-12-11";
export const PRIVACY_VERSION = "2026-12-22";

/** "2026-12-11" as the policy pages write it: "December 11, 2026". */
export const policyDate = (version) =>
  new Date(`${version}T12:00:00Z`).toLocaleDateString("en-CA", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
