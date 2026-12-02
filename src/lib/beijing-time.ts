export const BEIJING_TIME_ZONE = "Asia/Shanghai";

function parts(value: Date) {
  const values = new Intl.DateTimeFormat("en-CA", {
    timeZone: BEIJING_TIME_ZONE,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(value);
  const get = (type: Intl.DateTimeFormatPartTypes) => values.find((part) => part.type === type)?.value ?? "";
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour"), minute: get("minute"), second: get("second") };
}

export function beijingDate(value: Date | string = new Date()) {
  const item = parts(value instanceof Date ? value : new Date(value));
  return `${item.year}-${item.month}-${item.day}`;
}
export function beijingDateTimeInput(value: Date | string) {
  const item = parts(value instanceof Date ? value : new Date(value));
  return `${item.year}-${item.month}-${item.day}T${item.hour}:${item.minute}`;
}
export function parseBeijingDateTime(value: string) {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) throw new Error("日期时间格式不正确");
  const [, year, month, day, hour, minute, second = "0"] = match;
  return new Date(Date.UTC(+year, +month - 1, +day, +hour - 8, +minute, +second));
}
export function beijingDayStart(value: string) { return parseBeijingDateTime(`${value}T00:00`).toISOString(); }
export function nextBeijingDayStart(value: string) { return parseBeijingDateTime(`${shiftBeijingDate(value, 1)}T00:00`).toISOString(); }
export function shiftBeijingDate(value: string, days: number) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}
export function beijingWeekStart(value = beijingDate()) {
  const [year, month, day] = value.split("-").map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return shiftBeijingDate(value, -((weekday + 6) % 7));
}
export function beijingWeekEnd(value = beijingDate()) { return shiftBeijingDate(beijingWeekStart(value), 6); }
export function beijingMonthStart(value = beijingDate()) { return `${value.slice(0, 7)}-01`; }
export function beijingMonthEnd(value = beijingDate()) {
  const [year, month] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}
export function formatBeijing(value: Date | string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat("zh-CN", { ...options, timeZone: BEIJING_TIME_ZONE }).format(value instanceof Date ? value : new Date(value));
}
export function formatBeijingCsv(value: Date | string) {
  return formatBeijing(value, { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).replaceAll("/", "-");
}
