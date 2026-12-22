import { fold, formatPhone } from "./clientText";
import { emailPermission, mayDraft, mayEmail } from "./emailPermission";

test("a name is found without its accents, and with them", () => {
  expect(fold("Nora Bélanger")).toContain(fold("belanger"));
  expect(fold("Dana Wójcik")).toContain(fold("WÓJCIK"));
  expect(fold(null)).toBe("");
});

test("a local number is written the way it is read, any other is left alone", () => {
  expect(formatPhone("4165550199")).toBe("(416) 555-0199");
  expect(formatPhone("+14165550199")).toBe("(416) 555-0199");
  expect(formatPhone("+33 1 23 45 67 89")).toBe("+33 1 23 45 67 89");
  expect(formatPhone("")).toBe("");
});

test("email needs permission, a draft only needs that nobody said no", () => {
  const client = { email: "a@example.test" };
  expect([emailPermission(client), mayEmail(client), mayDraft(client)]).toEqual(["unknown", false, true]);
  expect(mayEmail({ ...client, email_consent_status: "confirmed" })).toBe(true);
  expect(mayDraft({ ...client, email_consent_status: "confirmed", email_opt_out: true })).toBe(false);
  expect(mayDraft({ ...client, email_delivery: { reason: "Bounced" } })).toBe(false);
  expect(mayDraft({ email_consent_status: "confirmed" })).toBe(false);
});
