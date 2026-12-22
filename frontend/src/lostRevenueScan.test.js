import {
  clientTotal, detectColumns, detectDateOrder, detectMode, parseAmount, parseCsv, parseDay, readDateOrder, runScan, sampleBookingsCsv, sampleScan,
  scanFacts, skippedRowsFact, visitLineItem, winBackCsv,
} from "./lostRevenueScan";

const today = "2026-12-05";

function scanCsv(text, options = {}) {
  const { headers, rows } = parseCsv(text);
  return runScan({ rows, columns: detectColumns(headers), today, businessType: "Hair salon", ...options });
}

test("parses quoted CSV fields, semicolons and a byte order mark", () => {
  const { headers, rows } = parseCsv('﻿Name;Notes\r\n"Côté, Emma";"said ""hi""\nthen left"\r\n\r\nBen;\r\n');
  expect(headers).toEqual(["Name", "Notes"]);
  expect(rows).toEqual([{ Name: "Côté, Emma", Notes: 'said "hi"\nthen left' }, { Name: "Ben", Notes: "" }]);
});

test("reads the date formats booking tools export", () => {
  expect(parseDay("2026-03-05 10:00")).toBe("2026-03-05");
  expect(parseDay("03/05/2026 10:00 AM")).toBe("2026-03-05");
  expect(parseDay("05/03/2026", "dmy")).toBe("2026-03-05");
  expect(parseDay("Thursday, March 5, 2026 10:00 am")).toBe("2026-03-05");
  expect(parseDay("5 Mar 2026")).toBe("2026-03-05");
  expect(parseDay("2026-02-31")).toBeNull();
  expect(parseDay("soon")).toBeNull();
  expect(detectDateOrder(["03/05/2026", "25/04/2026"])).toBe("dmy");
  expect(detectDateOrder(["03/05/2026", "04/25/2026"])).toBe("mdy");
});

test("reads money in common formats", () => {
  expect(parseAmount("$1,234.50")).toBe(1234.5);
  expect(parseAmount("CA$45")).toBe(45);
  expect(parseAmount("45,00 €")).toBe(45);
  expect(parseAmount("")).toBeNull();
});

test("detects Calendly-style and Square customer-list columns", () => {
  const calendly = detectColumns(["Invitee Name", "Invitee Email", "Start Date & Time", "Canceled", "Event Type Name"]);
  expect(calendly).toMatchObject({ client: "Invitee Name", email: "Invitee Email", date: "Start Date & Time", status: "Canceled" });
  expect(detectMode(calendly)).toBe("bookings");
  const square = detectColumns(["First Name", "Surname", "Email Address", "Phone Number", "First Visit", "Last Visit", "Transaction Count", "Total Spend"]);
  expect(square).toMatchObject({ firstName: "First Name", lastName: "Surname", lastVisit: "Last Visit", visits: "Transaction Count", spend: "Total Spend" });
  expect(detectMode(square)).toBe("customers");
});

test("flags a regular past their own rhythm, prices them from the file, and skips cancelled visits", () => {
  const csv = [
    "Client,Email,Date,Status,Price",
    // Ana: every 30 days, last seen 95 days ago.
    "Ana,ana@x.com,2026-06-03,Completed,$80",
    "Ana,ana@x.com,2026-07-03,Completed,$80",
    "Ana,ana@x.com,2026-08-02,Completed,$80",
    "Ana,ana@x.com,2026-09-01,Completed,$80",
    "Ana,ana@x.com,2026-11-20,Cancelled,$80",
    // Ben: on rhythm.
    "Ben,ben@x.com,2026-10-06,Completed,$40",
    "Ben,ben@x.com,2026-11-05,Completed,$40",
    // Cy: overdue but already booked.
    "Cy,cy@x.com,2026-05-01,Completed,$60",
    "Cy,cy@x.com,2026-06-01,Completed,$60",
    "Cy,cy@x.com,2026-12-12,Accepted,$60",
    // Di: one visit long ago.
    "Di,di@x.com,2026-03-01,Completed,$60",
  ].join("\n");
  const result = scanCsv(csv);
  expect(result.mode).toBe("bookings");
  expect(result.totalClients).toBe(4);
  expect(result.lapsedRegulars.map((client) => client.name)).toEqual(["Ana"]);
  const [ana] = result.lapsedRegulars;
  expect(ana).toMatchObject({ lastVisit: "2026-09-01", intervalDays: 30, overdueDays: 65, ticket: 80, missedVisits: 3, rhythmFromOwnVisits: true });
  expect(ana.yearlyValue).toBeCloseTo((365 / 30) * 80, 1);
  expect(result.missedSoFar).toBe(240);
  expect(result).toMatchObject({ active: 1, booked: 1, oneTimers: 1, ticketSource: "file" });
});

test("uses the owner's average price when the file has none, and reads a customer list", () => {
  const csv = [
    "First Name,Surname,Email Address,First Visit,Last Visit,Transaction Count",
    "Eva,Roy,eva@x.com,2025-12-01,2026-06-01,7",
    "Max,Li,max@x.com,2026-11-01,2026-11-01,1",
    "Old,Timer,old@x.com,2022-01-01,2023-06-01,9",
  ].join("\n");
  const result = scanCsv(csv, { averageTicket: 100 });
  expect(result.mode).toBe("customers");
  expect(result.ticketSource).toBe("input");
  expect(result.lapsedRegulars).toHaveLength(1);
  expect(result.lapsedRegulars[0]).toMatchObject({ name: "Eva Roy", intervalDays: 30, ticket: 100 });
  expect(result.longGone).toBe(1);
  expect(result.active).toBe(1);
});

test("explains what is missing instead of guessing", () => {
  const { headers, rows } = parseCsv("Service,Price\nCut,40\n");
  expect(() => runScan({ rows, columns: detectColumns(headers), today })).toThrow(/visit date/);
});

test("requires a usable visit count before interpreting lifetime spend or classifying customers", () => {
  expect(() => scanCsv("Client,Last visit,Total spend\nFictional,2026-06-01,1200")).toThrow(/Choose the Visit count column/);
  const header = "Client,Last visit,Visit count,Total spend";
  const unknown = ["", "unknown", "0", "-2", "1.5", "about 4", "$3", "9007199254740992"];
  const unknownRows = unknown.map((count, index) => `Unknown ${index},2026-06-01,${count},1200`);
  expect(() => scanCsv([header, ...unknownRows].join("\n"))).toThrow(/No clients had a usable visit count/);
  const knownRows = ["Repeat,2026-06-01,3.0,", "Single,2026-06-01,1,60", 'Frequent,2026-12-01,"1,000",60000'];
  const complete = scanCsv([header, ...knownRows].join("\n"));
  const mixed = scanCsv([header, ...knownRows, ...unknownRows, "Undated,,4,1200"].join("\n"));
  expect(mixed).toEqual({ ...complete, missingVisitCounts: unknown.length, skippedRows: 1 });
  expect(mixed).toMatchObject({ totalClients: 3, oneTimers: 1, active: 1, typicalTicket: 60, lapsedRegulars: [{ name: "Repeat", ticket: 60 }] });
  expect(scanFacts(mixed)).toEqual([
    "1 client is on rhythm. Check upcoming bookings before following up with anyone on this list.",
    "1 client past due has only one recorded visit (excluded from the totals).",
  ]);
  expect(winBackCsv(mixed)).not.toContain("Unknown");
});

test("the win-back CSV neutralises spreadsheet formulas and imports as contacts", () => {
  const result = scanCsv([
    "Client,Email,Date",
    "=HYPERLINK(\"x\"),a@x.com,2026-01-01",
    "=HYPERLINK(\"x\"),a@x.com,2026-02-01",
    "=HYPERLINK(\"x\"),a@x.com,2026-03-01",
  ].join("\n"));
  const csv = winBackCsv(result);
  expect(csv.split("\r\n")[0]).toMatch(/^Name,Email,Phone,/);
  expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
});

test("the sample data shows lapsed regulars, a booked client and one-time clients", () => {
  const result = scanCsv(sampleBookingsCsv(today));
  expect(result.lapsedRegulars.length).toBeGreaterThan(3);
  expect(result.yearlyAtRisk).toBeGreaterThan(0);
  expect(result.booked).toBeGreaterThan(0);
  expect(result.oneTimers).toBeGreaterThan(0);
});

test("rows that share a phone or email are one client, so a future booking without an email still counts", () => {
  const result = scanCsv([
    "Client,Email,Phone,Date,Price",
    "Ana,ana@x.com,416-555-0101,2026-06-03,80",
    "Ana,ana@x.com,416-555-0101,2026-07-03,80",
    "Ana,ana@x.com,,2026-08-02,80",
    "Ana,,(416) 555-0101,2026-12-20,80",
  ].join("\n"));
  expect(result.totalClients).toBe(1);
  expect(result.booked).toBe(1);
  expect(result.yearlyAtRisk).toBe(0);
});

test("a row that is not counted never joins two clients", () => {
  const rows = [
    "Client,Email,Phone,Date,Status",
    "Ana,ana@x.com,,2026-06-03,Completed",
    "Ana,ana@x.com,,2026-07-03,Completed",
    "Ben,,416-555-0102,2026-06-10,Completed",
    "Ben,,416-555-0102,2026-07-10,Completed",
  ];
  const names = (extra) => scanCsv([...rows, extra].join("\n")).lapsedRegulars.map((client) => client.name).sort();
  expect(names("Ana,ana@x.com,416-555-0102,2026-11-20,Cancelled")).toEqual(["Ana", "Ben"]);
  expect(names("Ana,ana@x.com,416-555-0102,,Completed")).toEqual(["Ana", "Ben"]);
  // A visit that happened does say the two are one person.
  expect(scanCsv([...rows, "Ana,ana@x.com,416-555-0102,2026-08-02,Completed"].join("\n")).totalClients).toBe(1);
});

test("the owner can choose customer-list mode when the last visit header isn't recognised", () => {
  const { headers, rows } = parseCsv("Name,Seen On,Visit Count,Total Spend\nEva,2026-06-01,6,600\n");
  const columns = detectColumns(headers);
  expect(detectMode(columns)).toBe("");
  const result = runScan({ rows, columns: { ...columns, mode: "customers", lastVisit: "Seen On" }, today });
  expect(result.mode).toBe("customers");
  expect(result.lapsedRegulars[0]).toMatchObject({ name: "Eva", visits: 6, ticket: 100 });
  expect(detectColumns(["Name", "Most Recent Visit", "Visit Count"]).lastVisit).toBe("Most Recent Visit");
});

test("the owner can say dates are day-first when every day is 12 or less", () => {
  const text = "Client,Date,Price\nAna,05/01/2026,80\nAna,05/02/2026,80\nAna,05/03/2026,80\n";
  expect(scanCsv(text).lapsedRegulars).toHaveLength(0); // read as May 1 to 3: one visit
  const { headers, rows } = parseCsv(text);
  const result = runScan({ rows, columns: { ...detectColumns(headers), dateOrder: "dmy" }, today, businessType: "Hair salon" });
  expect(result.lapsedRegulars[0]).toMatchObject({ visits: 3, lastVisit: "2026-03-05" });
});

test("the owner is asked for the date order only when the file does not settle it", () => {
  const read = (dates, columns = {}) => readDateOrder(dates.map((date) => ({ Date: date })), { date: "Date", ...columns });
  expect(read(["03/10/2026", "04/11/2026"])).toEqual({ open: true, order: "mdy" });
  expect(read(["03/10/2026", "04/11/2026"], { dateOrder: "dmy" })).toEqual({ open: true, order: "dmy" });
  // One day over 12 settles every row, whatever was chosen for another column.
  expect(read(["03/10/2026", "25/10/2026"], { dateOrder: "mdy" })).toEqual({ open: false, order: "dmy" });
  expect(read(["03/10/2026", "10/25/2026"], { dateOrder: "dmy" })).toEqual({ open: false, order: "mdy" });
  // The same day either way, or not a numeric date at all: nothing to ask.
  expect(read(["05/05/2026", ""]).open).toBe(false);
  expect(read(["2026-03-10", "March 10, 2026"]).open).toBe(false);
  // Neither order reads every row, so the owner's choice still counts.
  expect(read(["25/04/2026", "04/25/2026"], { dateOrder: "mdy" })).toEqual({ open: true, order: "mdy" });
  // A customer list has two date columns in one order.
  expect(readDateOrder([{ First: "25/01/2026", Last: "03/10/2026" }], { firstVisit: "First", lastVisit: "Last" })).toEqual({ open: false, order: "dmy" });
});

test("only visits that count and real dates decide how dates are read", () => {
  const visits = "Client,Date,Status,Price\nAna,05/01/2026,Completed,80\nAna,05/02/2026,Completed,80\nAna,05/03/2026,Completed,80\n";
  const read = (rest, columns = {}) => {
    const { headers, rows } = parseCsv(visits + rest);
    const all = { ...detectColumns(headers), ...columns };
    return { ...readDateOrder(rows, all), risk: runScan({ rows, columns: all, today: "2026-12-22", businessType: "Hair salon" }).yearlyAtRisk };
  };
  // April 31 is in no calendar, cancelled or not.
  for (const row of ["Ana,04/31/2026,Cancelled,80\n", "Ben,04/31/2026,Completed,80\n", "Ben,31/04/2026,Completed,80\n"]) {
    expect(read(row)).toEqual({ open: true, order: "mdy", risk: 0 });
    expect(read(row, { dateOrder: "dmy" })).toMatchObject({ open: true, order: "dmy" });
    expect(read(row, { dateOrder: "dmy" }).risk).toBeGreaterThan(0);
  }
  // A cancelled row is a hint for the first answer, not the end of the question.
  expect(read("Ana,25/03/2026,Cancelled,80\n")).toMatchObject({ open: true, order: "dmy" });
  expect(read("Ana,25/03/2026,Cancelled,80\n", { dateOrder: "mdy" })).toMatchObject({ open: true, order: "mdy" });
  expect(read("Ana,25/03/2026,Completed,80\n", { dateOrder: "mdy" })).toMatchObject({ open: false, order: "dmy" });
});

test("international phone numbers survive the win-back CSV", () => {
  const result = scanCsv("Client,Phone,Date\nLars,+45 1234 5678,2026-01-01\nLars,+45 1234 5678,2026-02-01\nLars,+45 1234 5678,2026-03-01\n");
  expect(winBackCsv(result).split("\r\n")[1]).toMatch(/^Lars,,\+45 1234 5678,/);
});

test("a $0 visit counts as $0, but a file of only $0 prices falls back to the owner's average", () => {
  const visits = (prices) => ["Client,Date,Price", ...["2026-06-01", "2026-07-01", "2026-07-31"].map((date, i) => `Ana,${date},${prices[i]}`)].join("\n");
  expect(scanCsv(visits([80, 0, 80])).lapsedRegulars[0].ticket).toBeCloseTo(53.33, 2);
  const unpriced = scanCsv(visits([0, 0, 0]), { averageTicket: 70 });
  expect(unpriced.ticketSource).toBe("input");
  expect(unpriced.lapsedRegulars[0].ticket).toBe(70);
});

test("phones with different country codes are different clients", () => {
  const result = scanCsv([
    "Client,Phone,Date,Price",
    "Alice,+442079460958,2026-06-03,80",
    "Alice,+442079460958,2026-07-03,80",
    "Alice,+442079460958,2026-08-02,80",
    "Bob,+12079460958,2026-12-20,80",
  ].join("\n"));
  expect(result.lapsedRegulars.map((client) => client.name)).toEqual(["Alice"]);
});

test("two appointments in one visit are one visit's revenue", () => {
  const rows = ["2026-06-01", "2026-07-01", "2026-07-31"].flatMap((date) => [`Ana,${date},40`, `Ana,${date},100`]);
  const [ana] = scanCsv(["Client,Date,Price", ...rows].join("\n")).lapsedRegulars;
  expect(ana).toMatchObject({ visits: 3, ticket: 140 });
});

test("00-prefixed North American phones match the same client", () => {
  const result = scanCsv([
    "Client,Phone,Date,Price",
    "Ana,4165550101,2026-06-03,80",
    "Ana,+1 416 555 0101,2026-07-03,80",
    "Ana,4165550101,2026-08-02,80",
    "Ana,0014165550101,2026-12-20,80",
  ].join("\n"));
  expect(result).toMatchObject({ totalClients: 1, booked: 1, yearlyAtRisk: 0 });
});

test("scan facts agree in number for 0, 1 and 2", () => {
  const facts = (n) => scanFacts({ active: n, booked: n, oneTimers: n, longGone: n });
  expect(facts(0)).toEqual(["0 clients are on rhythm."]);
  expect(facts(1)).toEqual([
    "1 client is on rhythm and 1 already has a visit booked.",
    "1 first-time client never booked a second visit (not counted above).",
    "1 client hasn’t visited in over 2 years (not counted above).",
  ]);
  expect(facts(2)).toEqual([
    "2 clients are on rhythm and 2 already have a visit booked.",
    "2 first-time clients never booked a second visit (not counted above).",
    "2 clients haven’t visited in over 2 years (not counted above).",
  ]);
  expect(scanFacts({ active: 1, booked: 2, oneTimers: 0, longGone: 0 })).toEqual(["1 client is on rhythm and 2 already have a visit booked."]);
  expect([0, 1, 2].map(skippedRowsFact)).toEqual(["", "1 row had no readable client or date and was skipped.", "2 rows had no readable client or date and were skipped."]);
  expect([0, 1, 2, 1200].map(clientTotal)).toEqual(["0 clients", "1 client", "2 clients", "1,200 clients"]);
});

test("a lapsed client is drawn from the scan's own dates and arithmetic", () => {
  const bookings = scanCsv(["Client,Date", "Eva Roy,2026-06-01", "Eva Roy,2026-07-01", "Eva Roy,2026-07-31"].join("\n"));
  const [eva] = bookings.lapsedRegulars;
  expect(visitLineItem(eva)).toEqual({
    visitDates: ["2026-06-01", "2026-07-01", "2026-07-31"],
    completedVisits: 3,
    intervalDays: 30,
    dueDate: "2026-08-30",
    daysUntilDue: -97,
    bookedFor: "",
  });
  expect(eva.overdueDays).toBe(97);

  // A customer list holds only the last visit, so only that one is drawn.
  const customers = scanCsv("Client,First visit,Last visit,Visit count\nEva Roy,2026-06-01,2026-07-31,3");
  expect(visitLineItem(customers.lapsedRegulars[0])).toMatchObject({ visitDates: ["2026-07-31"], completedVisits: 3, dueDate: "2026-08-30", daysUntilDue: -97 });
});

test("the example result is the sample file's real scan", () => {
  const { headers, rows } = parseCsv(sampleBookingsCsv(today));
  expect(sampleScan(today)).toEqual(runScan({ rows, columns: detectColumns(headers), today }));
});
