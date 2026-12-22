import { bookingConfirmationWarning, appointmentStatus, appointmentTimezoneLabel } from "./appointmentStatus";

test("a failed confirmation always warns even when the reason is missing", () => {
  expect(bookingConfirmationWarning({ confirmation_sent: false, confirmation_reason: null })).toMatch(/email service/);
  expect(bookingConfirmationWarning({ confirmation_sent: false, message: "Add your mailing address." })).toBe("Add your mailing address.");
  expect(bookingConfirmationWarning({ confirmation_sent: true })).toBe("");
});

test("a visit entered after the fact is no reason to warn", () => {
  expect(bookingConfirmationWarning({
    confirmation_sent: false, confirmation_skipped: true, confirmation_reason: "visit_in_past", message: "Booking saved. The visit is in the past, so no email was sent.",
  })).toBe("");
});

test.each(["cancelled", "canceled", "CANCELLED"])("%s is not a completion even when imported terminal flags are true", (status) => {
  expect(appointmentStatus({ status, done: true, is_done: true, completed: true })).toBe("cancelled");
});

test.each(["no_show", "no-show", "No show"])("%s is not a completion even when imported terminal flags are true", (status) => {
  expect(appointmentStatus({ status, done: true, is_done: true })).toBe("no_show");
});

test("retains explicitly completed and legacy completed visits", () => {
  expect(appointmentStatus({ status: "completed", done: false })).toBe("completed");
  expect(appointmentStatus({ done: true })).toBe("completed");
  expect(appointmentStatus({ completed: true })).toBe("completed");
  expect(appointmentStatus({ is_done: true })).toBe("completed");
  expect(appointmentStatus({ done: false })).toBe("scheduled");
});

test("timezone labels preserve UTC and IANA Etc offsets", () => {
  expect(appointmentTimezoneLabel("America/Toronto")).toBe("Toronto time");
  expect(appointmentTimezoneLabel("America/New_York")).toBe("New York time");
  expect(appointmentTimezoneLabel("UTC")).toBe("UTC");
  expect(appointmentTimezoneLabel("Etc/GMT+5")).toBe("Etc/GMT+5");
  expect(appointmentTimezoneLabel("")).toBe("");
});
