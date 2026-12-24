import type { DeliverySlot } from "@/modules/tms/types";

export const IST_TIMEZONE = "Asia/Kolkata";
export const MAX_REATTEMPT_DAYS_AHEAD = 3;

/**
 * Fail-safe same-day (day_offset = 0) cutoff hours in IST (24h format).
 * Because exact courier dispatch cutoffs are undocumented by the mock TMS,
 * we reject same-day slots once the conservative cutoff hour is reached.
 */
export const SAME_DAY_SLOT_CUTOFF_IST_HOUR: Record<DeliverySlot, number> = {
  morning: 9,
  afternoon: 13,
  evening: 17,
};

export interface IstDateParts {
  dateStr: string; // YYYY-MM-DD in Asia/Kolkata
  hour: number; // 0-23 in Asia/Kolkata
  minute: number; // 0-59 in Asia/Kolkata
  dayOfWeek: number; // 0=Sunday ... 6=Saturday in Asia/Kolkata
}

export function getIstDateParts(now: Date = new Date()): IstDateParts {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: IST_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    weekday: "short",
  });

  const parts = formatter.formatToParts(now);
  const map = new Map(parts.map((p) => [p.type, p.value]));
  const year = map.get("year") ?? "1970";
  const month = map.get("month") ?? "01";
  const day = map.get("day") ?? "01";
  const rawHour = Number(map.get("hour") ?? "0");
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(map.get("minute") ?? "0");
  const weekdayStr = map.get("weekday") ?? "Mon";

  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };

  return {
    dateStr: `${year}-${month}-${day}`,
    hour,
    minute,
    dayOfWeek: weekdayMap[weekdayStr] ?? 1,
  };
}

export function formatIstDate(date: Date): string {
  return getIstDateParts(date).dateStr;
}

export function parseIsoDateToUtcMs(dateStr: string): number | null {
  const m = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const utc = Date.UTC(y, mo - 1, d);
  const check = new Date(utc);
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== mo - 1 ||
    check.getUTCDate() !== d
  ) {
    return null;
  }
  return utc;
}

export function addIstDays(baseDateStr: string, offsetDays: number): string {
  const baseMs = parseIsoDateToUtcMs(baseDateStr);
  if (baseMs === null) {
    throw new Error(`Invalid IST date string: ${baseDateStr}`);
  }
  const target = new Date(baseMs + offsetDays * 86_400_000);
  const y = target.getUTCFullYear();
  const m = String(target.getUTCMonth() + 1).padStart(2, "0");
  const d = String(target.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getIstDayOfWeek(dateStr: string): number {
  const ms = parseIsoDateToUtcMs(dateStr);
  if (ms === null) {
    throw new Error(`Invalid IST date string: ${dateStr}`);
  }
  return new Date(ms).getUTCDay();
}

export function diffIstDays(fromDateStr: string, toDateStr: string): number {
  const fromMs = parseIsoDateToUtcMs(fromDateStr);
  const toMs = parseIsoDateToUtcMs(toDateStr);
  if (fromMs === null || toMs === null) {
    throw new Error(`Invalid IST date comparison: ${fromDateStr} vs ${toDateStr}`);
  }
  return Math.round((toMs - fromMs) / 86_400_000);
}

export type DateValidationResult =
  | { valid: true; dateStr: string; dayOffset: number; slot: DeliverySlot }
  | {
      valid: false;
      reason:
        | "INVALID_FORMAT"
        | "PAST_DATE"
        | "BEYOND_WINDOW"
        | "SUNDAY_NOT_ALLOWED"
        | "SAME_DAY_CUTOFF_PASSED";
      message: string;
    };

/**
 * Validates a requested re-attempt date and slot strictly against CURRENT
 * Asia/Kolkata time — never old NDR attemptedAt timestamps.
 */
export function validateReattemptDateAndSlot(
  dateStr: string,
  slot: DeliverySlot,
  now: Date = new Date(),
  maxDaysAhead: number = MAX_REATTEMPT_DAYS_AHEAD,
): DateValidationResult {
  const parsedMs = parseIsoDateToUtcMs(dateStr);
  if (parsedMs === null) {
    return {
      valid: false,
      reason: "INVALID_FORMAT",
      message: "Date must be a valid YYYY-MM-DD calendar date.",
    };
  }

  const today = getIstDateParts(now);
  const dayOffset = diffIstDays(today.dateStr, dateStr);

  if (dayOffset < 0) {
    return {
      valid: false,
      reason: "PAST_DATE",
      message: "Delivery date cannot be in the past (IST).",
    };
  }
  if (dayOffset > maxDaysAhead) {
    return {
      valid: false,
      reason: "BEYOND_WINDOW",
      message: `Delivery date must be within today to +${maxDaysAhead} days (IST).`,
    };
  }
  if (getIstDayOfWeek(dateStr) === 0) {
    return {
      valid: false,
      reason: "SUNDAY_NOT_ALLOWED",
      message: "Sunday deliveries are not available.",
    };
  }
  if (dayOffset === 0) {
    const cutoffHour = SAME_DAY_SLOT_CUTOFF_IST_HOUR[slot];
    if (today.hour >= cutoffHour) {
      return {
        valid: false,
        reason: "SAME_DAY_CUTOFF_PASSED",
        message: `Same-day ${slot} slot cutoff (${cutoffHour}:00 IST) has passed.`,
      };
    }
  }

  return { valid: true, dateStr, dayOffset, slot };
}

/**
 * Returns valid non-Sunday candidate delivery dates starting from today/+1 IST.
 */
export function getNextValidReattemptDates(
  count = 3,
  now: Date = new Date(),
  maxDaysAhead: number = MAX_REATTEMPT_DAYS_AHEAD,
): string[] {
  const today = getIstDateParts(now).dateStr;
  const results: string[] = [];
  for (let offset = 1; offset <= maxDaysAhead && results.length < count; offset += 1) {
    const candidate = addIstDays(today, offset);
    if (getIstDayOfWeek(candidate) !== 0) {
      results.push(candidate);
    }
  }
  // Include today if fewer than count and not Sunday
  if (results.length < count && getIstDayOfWeek(today) !== 0) {
    results.unshift(today);
  }
  return results.slice(0, count);
}
