import {
  addDaysToDateKey,
  appointmentDateKey,
  appointmentTimeKey,
  buildAppointmentTimestamp,
  calendarDayDistance,
  compareAppointmentToNow,
  dayKeyNow,
  parseAppointmentDateTime,
  timeKeyNow,
} from "./appointmentDateTime";

describe("appointment date/time contract", () => {
  test("renders an offset timestamp in the workspace timezone without shifting the day", () => {
    const value = "2026-09-04T01:30:00Z";
    expect(appointmentDateKey(value, "America/Toronto")).toBe("2026-09-03");
    expect(appointmentTimeKey(value, "America/Toronto")).toBe("21:30");
  });

  test("keeps date-only and legacy naive values as wall-clock values", () => {
    expect(appointmentDateKey("2026-09-03", "America/Toronto")).toBe("2026-09-03");
    expect(appointmentDateKey("2026-09-03T10:15:00", "America/Vancouver")).toBe("2026-09-03");
    expect(appointmentTimeKey("2026-09-03T10:15:00", "America/Vancouver")).toBe("10:15");
  });

  test("builds only valid datetime-local payloads", () => {
    expect(buildAppointmentTimestamp("2026-09-03", "10:15")).toBe("2026-09-03T10:15:00");
    expect(buildAppointmentTimestamp("2026-02-30", "10:15")).toBe("");
    expect(buildAppointmentTimestamp("2026-09-03", "25:00")).toBe("");
  });

  describe("where the browser's own clock skips an hour", () => {
    const zone = process.env.TZ;
    afterEach(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });

    test("a workspace that has that hour can still book it", () => {
      process.env.TZ = "America/Toronto";
      expect(new Date(2027, 2, 14, 2, 30).getHours()).toBe(3);
      expect(buildAppointmentTimestamp("2027-03-14", "02:30")).toBe("2027-03-14T02:30:00");
      expect(appointmentTimeKey("2027-03-14T02:30:00", "America/Phoenix")).toBe("02:30");
      expect(buildAppointmentTimestamp("2027-02-29", "02:30")).toBe("");
    });
  });

  test("classifies same-day appointments by the workspace wall clock", () => {
    const now = new Date("2026-09-04T01:30:00Z"); // Sep 3, 21:30 in Toronto
    expect(dayKeyNow("America/Toronto", now)).toBe("2026-09-03");
    expect(timeKeyNow("America/Toronto", now)).toBe("21:30");
    expect(compareAppointmentToNow("2026-09-03", "21:00", "America/Toronto", now)).toBe(-1);
    expect(compareAppointmentToNow("2026-09-03", "22:00", "America/Toronto", now)).toBe(1);
  });

  test("in the hour that comes twice in the fall, a booking with an offset is compared as a moment", () => {
    // 1:30 a.m. in Toronto comes at 05:30Z and again at 06:30Z on this day.
    const compare = (now, stored) => compareAppointmentToNow("2026-11-01", "01:30", "America/Toronto", new Date(now), stored);
    expect(compare("2026-11-01T05:45:00Z", "2026-11-01T01:30:00-05:00")).toBe(1);
    expect(compare("2026-11-01T06:30:20Z", "2026-11-01T01:30:00-05:00")).toBe(0);
    expect(compare("2026-11-01T06:31:00Z", "2026-11-01T01:30:00-05:00")).toBe(-1);
    expect(compare("2026-11-01T06:15:00Z", "2026-11-01T01:30:00-04:00")).toBe(-1);
    // Older values without one keep the clock.
    expect(compare("2026-11-01T05:45:00Z", "2026-11-01T01:30:00")).toBe(-1);
    expect(compare("2026-11-01T05:45:00Z")).toBe(-1);
  });

  test("calendar-day math is stable across daylight-saving boundaries", () => {
    expect(addDaysToDateKey("2026-03-07", 1)).toBe("2026-03-08");
    expect(calendarDayDistance("2026-03-07", "2026-03-14")).toBe(7);
  });

  test("rejects invalid timestamps", () => {
    expect(parseAppointmentDateTime("not-a-date")).toBeNull();
  });
});
