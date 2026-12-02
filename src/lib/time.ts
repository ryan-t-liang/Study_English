import type { Entry } from "../types";
export function formatDuration(total: number) {
  const s = Math.max(0, Math.floor(total));
  const h = Math.floor(s / 3600);
  return `${String(h).padStart(2, "0")}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}
export function duration(entry: Entry, now = Date.now()) {
  return Math.max(
    0,
    Math.floor(
      ((entry.endedAt ? new Date(entry.endedAt).getTime() : now) -
        new Date(entry.startedAt).getTime()) /
        1000,
    ),
  );
}
export function entryOverlapSeconds(
  entry: Entry,
  rangeStart: number,
  rangeEnd: number,
  now = Date.now(),
) {
  const start = new Date(entry.startedAt).getTime();
  const end = entry.endedAt ? new Date(entry.endedAt).getTime() : now;
  return Math.max(
    0,
    Math.floor((Math.min(end, rangeEnd) - Math.max(start, rangeStart)) / 1000),
  );
}
