import { fold, formatPhone, sameContact } from "./clientText";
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

test("the same address or number is found however it was typed, and a short number never is", () => {
  const ana = { id: "a", email: "Ana@Example.test ", phone: "(416) 555-0101" };
  const ben = { id: "b", email: "", phone: "", whatsapp: "14165550102", emails: ["ben@example.test"] };
  const odd = { id: "c", phone: "911" };
  const find = (typed) => { const same = sameContact([ana, ben, odd], typed); return same && [same.client.id, same.has]; };
  expect(find({ email: " ana@example.TEST" })).toEqual(["a", "email address"]);
  expect(find({ email: "BEN@example.test", phone: "416 555 0101" })).toEqual(["b", "email address"]);
  expect(find({ phone: "+1 416.555.0101" })).toEqual(["a", "phone number"]);
  expect(find({ phone: "416-555-0102" })).toEqual(["b", "phone number"]);
  for (const typed of [{}, { email: " ", phone: "" }, { phone: "911" }, { phone: "1" }, { email: "ana@example.tes" }]) expect(find(typed)).toBeNull();
});
