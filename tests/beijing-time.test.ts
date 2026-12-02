import assert from "node:assert/strict";
import test from "node:test";
import { beijingDate, beijingDateTimeInput, beijingDayStart, beijingMonthEnd, beijingMonthStart, beijingWeekEnd, beijingWeekStart, formatBeijingCsv, nextBeijingDayStart, parseBeijingDateTime, shiftBeijingDate } from "../src/lib/beijing-time.ts";

test("Beijing datetime parsing ignores the Mac system timezone", () => {
  const previous = process.env.TZ;
  process.env.TZ = "America/Los_Angeles";
  assert.equal(parseBeijingDateTime("2026-12-03T00:30").toISOString(), "2026-12-02T16:30:00.000Z");
  assert.equal(beijingDateTimeInput("2026-12-02T16:30:00.000Z"), "2026-12-03T00:30");
  assert.equal(formatBeijingCsv("2026-12-02T16:30:00.000Z"), "2026-12-03 00:30:00");
  process.env.TZ = previous;
});

test("Beijing natural-day boundaries cover midnight, month, year and leap day", () => {
  assert.equal(beijingDayStart("2026-12-02"), "2026-12-01T16:00:00.000Z");
  assert.equal(nextBeijingDayStart("2026-12-31"), "2026-12-31T16:00:00.000Z");
  assert.equal(shiftBeijingDate("2024-02-28", 1), "2024-02-29");
  assert.equal(shiftBeijingDate("2024-02-29", 1), "2024-03-01");
  assert.equal(beijingMonthStart("2026-12-31"), "2026-12-01");
  assert.equal(beijingMonthEnd("2024-02-01"), "2024-02-29");
  assert.equal(beijingWeekStart("2026-12-02"), "2026-11-30");
  assert.equal(beijingWeekEnd("2026-12-02"), "2026-12-06");
  assert.equal(beijingDate("2026-12-31T16:00:00.000Z"), "2027-01-01");
});

