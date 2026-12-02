import test from "node:test";
import assert from "node:assert/strict";
import { overlapSeconds } from "../server/timer-service.ts";
test("splits an entry at local-day boundaries through range intersection", () => {
  const start = new Date("2026-12-02T15:30:00Z"),
    end = new Date("2026-12-02T17:00:00Z");
  assert.equal(
    overlapSeconds(
      start,
      end,
      new Date("2026-12-01T16:00:00Z"),
      new Date("2026-12-02T16:00:00Z"),
    ),
    1800,
  );
  assert.equal(
    overlapSeconds(
      start,
      end,
      new Date("2026-12-02T16:00:00Z"),
      new Date("2026-12-03T16:00:00Z"),
    ),
    3600,
  );
});
test("returns zero for non-overlapping ranges", () =>
  assert.equal(
    overlapSeconds(
      new Date("2026-01-01T00:00:00Z"),
      new Date("2026-01-01T01:00:00Z"),
      new Date("2026-01-02T00:00:00Z"),
      new Date("2026-01-03T00:00:00Z"),
    ),
    0,
  ));
test("uses now for a running entry", () =>
  assert.equal(
    overlapSeconds(
      new Date("2026-01-01T00:00:00Z"),
      null,
      new Date("2026-01-01T00:30:00Z"),
      new Date("2026-01-01T02:00:00Z"),
      new Date("2026-01-01T01:30:00Z"),
    ),
    3600,
  ));
