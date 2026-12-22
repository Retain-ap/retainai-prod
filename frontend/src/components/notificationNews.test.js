import { groupNews, isUpcoming, newsLine, newsTime, normalizeNotification, upcomingLine } from "./notificationNews";

const zone = "America/Toronto";
const now = new Date("2026-12-22T15:00:00Z");
const news = (extra) => normalizeNotification({ id: "n", ...extra }, 0);

test("news is grouped by the day it arrived where the reader is", () => {
  const items = [
    news({ id: "today", timestamp: "2026-12-22T05:30:00Z" }),
    // 04:30 UTC on the 22nd is still the evening of the 21st in Toronto.
    news({ id: "yesterday", timestamp: "2026-12-22T04:30:00Z" }),
    news({ id: "earlier", timestamp: "2026-12-12T15:00:00Z" }),
    news({ id: "undated" }),
  ];
  expect(groupNews(items, zone, now).map((group) => [group.title, group.rows.map((row) => row._id)])).toEqual([
    ["Today", ["today"]],
    ["Yesterday", ["yesterday"]],
    ["Earlier", ["earlier", "undated"]],
  ]);
});

test("the time is a clock for recent news and a date for older news", () => {
  expect(newsTime(news({ timestamp: "2026-12-22T14:05:00Z" }), "today", zone, now)).toMatch(/^9:05\sAM$/);
  expect(newsTime(news({ timestamp: "2026-12-12T14:05:00Z" }), "earlier", zone, now)).toBe("Dec 12");
  expect(newsTime(news({ timestamp: "2025-12-12T14:05:00Z" }), "earlier", zone, now)).toBe("Dec 12, 2025");
  expect(newsTime(news({}), "earlier", zone, now)).toBe("");
});

test("a booking still to come is told apart from news and says when it is", () => {
  const notif = news({ id: "appt_upcoming_7", lead_name: "Jonah Friesen", timestamp: "2026-12-22T19:15:00Z" });
  expect(isUpcoming(notif)).toBe(true);
  expect(upcomingLine(notif, zone, now)).toMatch(/^Jonah Friesen is booked today at 2:15\sPM\.$/);
  expect(upcomingLine({ ...notif, at: new Date("2026-12-23T19:15:00Z") }, zone, now)).toMatch(/booked tomorrow at/);
  expect(isUpcoming(news({ subject: "Upcoming appointment" }))).toBe(false);
});

test("tomorrow and yesterday are calendar days, also when the clocks change", () => {
  // 11:30 pm on Saturday, March 7: the clocks go forward that night, so 24 hours later is Monday.
  const saturday = new Date("2026-03-08T04:30:00Z");
  const booked = (at) => upcomingLine(news({ id: "appt_upcoming_7", lead_name: "Ana", timestamp: at }), zone, saturday);
  expect(booked("2026-03-09T14:00:00Z")).toMatch(/^Ana is booked on Mar 9 at 10:00\sAM\.$/);
  expect(booked("2026-03-08T14:00:00Z")).toMatch(/^Ana is booked tomorrow at 10:00\sAM\.$/);
  // 12:30 am on Monday: 24 hours earlier is still Saturday.
  const monday = new Date("2026-03-09T04:30:00Z");
  const titles = (at) => groupNews([news({ timestamp: at })], zone, monday).map((group) => group.title);
  expect(titles("2026-03-08T16:00:00Z")).toEqual(["Yesterday"]);
  expect(titles("2026-03-07T16:00:00Z")).toEqual(["Earlier"]);
});

test("each line says who and what once", () => {
  expect(newsLine(news({ subject: "Email received", type: "inbound", channel: "email", lead_name: "Lily Pham", message: "Hello" })))
    .toEqual({ who: "Lily Pham", what: "replied by email", said: "Hello" });
  expect(newsLine(news({ subject: "WhatsApp received", type: "inbound", channel: "whatsapp", message: "Hello" })))
    .toEqual({ who: "Someone", what: "wrote on WhatsApp", said: "Hello" });
  // The sentence repeats its subject, and older ones name the client by address.
  expect(newsLine(news({ subject: "Invoice paid", message: "priya@example.test paid $145.00.", lead_email: "priya@example.test", lead_name: "Priya Sharma" })))
    .toEqual({ who: "", what: "Priya Sharma paid $145.00.", said: "" });
  expect(newsLine(news({ subject: "WhatsApp is not connected", message: "Reconnect it in Settings." })))
    .toEqual({ who: "", what: "WhatsApp is not connected", said: "Reconnect it in Settings." });
});

test("booking alerts say booking, and an automation keeps the owner's words", () => {
  expect(newsLine(news({ subject: "Appointment updated", message: "Appointment updated for Ana Roy.", lead_name: "Ana Roy" })).what).toBe("Booking updated for Ana Roy.");
  expect(newsLine(news({ subject: "Appointment no-show", message: "Ana Roy missed an appointment.", lead_name: "Ana Roy" })).what).toBe("Ana Roy missed a booking.");
  expect(newsLine(news({ channel: "automation", subject: "Appointment follow-up", message: "Call about the appointment.", lead_name: "Ana Roy" })))
    .toEqual({ who: "Ana Roy", what: "Appointment follow-up", said: "Call about the appointment." });
});
