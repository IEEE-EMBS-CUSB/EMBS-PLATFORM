const CAIRO_TIME_ZONE = "Africa/Cairo";
const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const NAIVE_DATETIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

function getCairoOffsetMs(instantMs: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: CAIRO_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(instantMs));

  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);

  const asUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
    0
  );
  return asUtc - instantMs;
}

function parseCairoWallClock(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second = 0
): Date | null {
  if (
    !isValidCalendarDate(year, month, day) ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return null;
  }
  const utcGuessMs = Date.UTC(year, month - 1, day, hour, minute, second, 0);
  const firstPass = utcGuessMs - getCairoOffsetMs(utcGuessMs);
  const secondPass = utcGuessMs - getCairoOffsetMs(firstPass);
  return new Date(secondPass);
}

/**
 * Parses a task/assignment deadline string:
 * - Date-only (`YYYY-MM-DD`): resolves to 11:59 PM on that day in Africa/Cairo.
 * - Timezone-naive `datetime-local` (`YYYY-MM-DDTHH:mm[:ss]`): resolves in Africa/Cairo.
 * - Explicit timezone ISO string: preserved as-is.
 */
export function parseTaskDueAt(value: string | null | undefined): Date | null {
  if (!value || typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const dateOnly = DATE_ONLY_PATTERN.exec(trimmed);
  if (dateOnly) {
    return parseCairoWallClock(
      Number(dateOnly[1]),
      Number(dateOnly[2]),
      Number(dateOnly[3]),
      23,
      59,
      0
    );
  }

  const naiveDateTime = NAIVE_DATETIME_PATTERN.exec(trimmed);
  if (naiveDateTime) {
    return parseCairoWallClock(
      Number(naiveDateTime[1]),
      Number(naiveDateTime[2]),
      Number(naiveDateTime[3]),
      Number(naiveDateTime[4]),
      Number(naiveDateTime[5]),
      naiveDateTime[6] ? Number(naiveDateTime[6]) : 0
    );
  }

  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Formats a Date or ISO timestamp into `YYYY-MM-DDTHH:mm` in Africa/Cairo
 * for `<input type="datetime-local">`.
 */
export function formatCairoDateTimeLocal(
  value: string | Date | null | undefined
): string {
  const parsed =
    value instanceof Date ? value : value ? new Date(value) : new Date();
  if (Number.isNaN(parsed.getTime())) return "";

  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: CAIRO_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(parsed);

  const get = (type: string) =>
    parts.find((p) => p.type === type)?.value ?? "00";

  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

export function formatDateInCairo(
  value: string | Date | null | undefined
): string {
  const local = formatCairoDateTimeLocal(value);
  return local ? local.slice(0, 10) : "";
}

export function formatDisplayDate(isoDate: string): string {
  if (!isoDate) return "";
  const parsed = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return isoDate;

  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(parsed);
}

export function formatDisplayDateTime(
  value: string | Date | null | undefined
): string {
  if (!value) return "";
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return typeof value === "string" ? value : "";
  }

  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Africa/Cairo",
  }).format(parsed);
}
