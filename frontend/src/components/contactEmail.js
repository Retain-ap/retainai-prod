// A cached contact may predate the removal of Google placeholder addresses.
export const isPlaceholder = value => /@google\.local\s*$/i.test(value || "");

export function withoutPlaceholder(contact) {
  if (!contact) return contact;
  const result = { ...contact };
  if (isPlaceholder(result.email)) result.email = "";
  if (isPlaceholder(result.name)) result.name = result.phone || "";
  if (Array.isArray(result.emails)) result.emails = result.emails.filter(email => !isPlaceholder(email));
  return result;
}
