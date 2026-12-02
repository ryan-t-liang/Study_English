import test from "node:test";
import assert from "node:assert/strict";
import { overlapSeconds } from "../server/timer-service.ts";
import { entryOverlapSeconds } from "../src/lib/time.ts";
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

test("reporting splits a cross-midnight entry across local day ranges", () => {
  const entry = {
    id: "entry",
    startedAt: "2026-12-01T15:30:00.000Z",
    endedAt: "2026-12-01T17:00:00.000Z",
    stopReason: "manual",
    taskId: "task",
    taskName: "Cross midnight",
    projectId: "project",
    projectName: "QA",
    color: "#0984e3",
  };
  assert.equal(
    entryOverlapSeconds(
      entry,
      new Date("2026-12-01T16:00:00.000Z").getTime(),
      new Date("2026-12-02T16:00:00.000Z").getTime(),
    ),
    3600,
  );
});
