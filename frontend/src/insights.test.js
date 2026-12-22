import { channelOf, clientName, comingBack, drifting, fromList, inWords, midSentence, newClients } from "./insights";
import { rebookingSuggestions } from "./rebooking";

const visit = (lead_id, date, status = "completed") => ({ lead_id, date, status });
const rhythmOf = (leads, appointments, today) => rebookingSuggestions({ leads, appointments, today, timeZone: "UTC" });
const people = (...ids) => ids.map((id) => ({ id, name: id }));

/** One client a letter: first visit in January, then one on each given day. */
const returning = (days) => {
  const leads = people(...Object.keys(days));
  return { leads, visits: Object.entries(days).flatMap(([id, list]) => ["2026-01-05", ...list].map((date) => visit(id, date))) };
};

describe("comingBack", () => {
  test("compares this month so far with the same days of last month", () => {
    const { leads, visits } = returning({
      a: ["2026-05-03", "2026-06-02"], b: ["2026-05-04", "2026-06-05"], c: ["2026-05-20", "2026-06-06"], d: ["2026-05-28", "2026-06-09"],
    });
    const report = comingBack(rhythmOf(leads, visits, "2026-06-10"), "2026-06-10");
    expect(report.soFar).toBe(true);
    expect([report.now.early, report.before.early, report.before.total]).toEqual([4, 2, 4]);
    expect(report.direction).toBe("more");
  });

  test("before the 8th it compares the last two whole months instead", () => {
    const { leads, visits } = returning({ a: ["2026-04-03", "2026-05-02"], b: ["2026-04-20"], c: ["2026-04-25"], d: ["2026-04-28"] });
    const report = comingBack(rhythmOf(leads, visits, "2026-06-03"), "2026-06-03");
    expect([report.soFar, report.now.month, report.before.month]).toEqual([false, "2026-05", "2026-04"]);
    expect(report.direction).toBe("fewer");
  });

  test("counts a client once a month, and never for a first visit", () => {
    const { leads, visits } = returning({ a: ["2026-05-01", "2026-05-15"], b: [] });
    const report = comingBack(rhythmOf([...leads, ...people("new")], [...visits, visit("new", "2026-05-09")], "2026-06-10"), "2026-06-10");
    const may = report.months.find((item) => item.month === "2026-05");
    expect([may.total, may.firstVisits]).toEqual([1, 1]);
  });

  test("one client more or less is not called a trend", () => {
    const { leads, visits } = returning({ a: ["2026-05-03", "2026-06-02"], b: ["2026-06-05"] });
    expect(comingBack(rhythmOf(leads, visits, "2026-06-10"), "2026-06-10").direction).toBe("same");
  });

  test("a month in which nobody came back is not called steady", () => {
    const { leads, visits } = returning({ a: ["2026-05-03"] });
    const report = (appointments) => comingBack(rhythmOf(leads, [...visits, ...appointments], "2026-06-10"), "2026-06-10", appointments);
    expect(report([]).direction).toBe("none");
    expect(report([visit("a", "2026-06-02", "scheduled")]).direction).toBe("unmarked");
  });

  test("says when it can first compare, instead of drawing months without returns", () => {
    const leads = people("a");
    const report = comingBack(rhythmOf(leads, [visit("a", "2026-10-23"), visit("a", "2026-12-04")], "2026-12-22"), "2026-12-22");
    expect(report.ready).toBe(false);
    expect(report.months).toEqual([]);
    expect(report.readyOn).toBe("2027-02-08");
    expect(report.returnedThisMonth.map((item) => item.lead.id)).toEqual(["a"]);
  });
});

test("drifting ranks regulars by how far past their own gap they are, and leaves out assumed gaps", () => {
  const leads = [...people("weekly", "monthly", "once", "close"), { id: "set", rebook_interval_days: 14 }];
  const report = drifting(rhythmOf(leads, [
    visit("weekly", "2026-05-01"), visit("weekly", "2026-05-15"),
    visit("monthly", "2026-04-01"), visit("monthly", "2026-05-01"),
    visit("once", "2026-04-01"),
    // Two visits days apart are one treatment, not a rhythm.
    visit("close", "2026-04-01"), visit("close", "2026-04-06"),
    visit("set", "2026-05-20"),
  ], "2026-06-08"));
  expect(report.drifting.map((item) => item.lead.id)).toEqual(["weekly", "set", "monthly"]);
  expect([report.regulars, report.once, report.uneven, report.pastDue]).toEqual([3, 1, 1, 5]);
  expect(report.quietRegulars).toEqual([]);
});

test("a regular gone for months is named apart from those drifting", () => {
  const report = drifting(rhythmOf(people("gone", "new"), [visit("gone", "2025-09-01"), visit("gone", "2025-10-01"), visit("new", "2026-06-01")], "2026-06-08"));
  expect(report.drifting).toEqual([]);
  expect(report.quietRegulars.map((item) => item.lead.id)).toEqual(["gone"]);
});

describe("what brought new clients", () => {
  test("a tag the owner added wins over the recorded source", () => {
    expect(channelOf({ tags: ["VIP", "referral"], source: "website" })).toBe("Referrals");
    expect(channelOf({ tags: [], source: "walk in" })).toBe("Walk-ins");
    expect(channelOf({ source: "square" })).toBe("Square bookings");
    expect(channelOf({ source: "manual" })).toBe("");
  });

  test("an imported list is counted apart, never as new clients", () => {
    const leads = [
      { id: "a", source: "Instagram", createdAt: "2026-05-01" },
      { id: "b", source: "Import", createdAt: "2026-05-01" },
      { id: "c", source: "Instagram", imported_at: "2026-05-02", createdAt: "2026-05-01" },
      { id: "d", createdAt: "2026-05-01" },
      { id: "old", source: "Google", createdAt: "2024-05-01" },
    ];
    const rhythm = rhythmOf(leads, [visit("a", "2026-05-03"), visit("a", "2026-06-01")], "2026-06-10");
    const report = newClients(leads, rhythm, "2026-06-10", (value) => value.slice(0, 10));
    expect(report.rows).toMatchObject([{ name: "Instagram", total: 1, returned: 1 }]);
    expect([report.listed, report.total, report.unknown.length]).toEqual([2, 2, 1]);
    expect(fromList({ source: "csv" })).toBe(true);
  });
});

test("names read as a sentence", () => {
  expect(inWords(["Ana"])).toBe("Ana");
  expect(inWords(["Ana", "Bo", "Cy"])).toBe("Ana, Bo and Cy");
  expect(midSentence("Referrals")).toBe("referrals");
  expect(midSentence("Instagram")).toBe("Instagram");
});

test("a name stored as a number is still a name that can be sorted", () => {
  expect(clientName({ name: 412 })).toBe("412");
});
