import { isColombiaHolidayIso } from './colombia-holidays';

export const BOGOTA_UTC_OFFSET_MS = -5 * 60 * 60 * 1000;

export const LAW2300_HOURS = {
  WEEKDAY_START_HOUR: 7,
  WEEKDAY_END_HOUR: 19,
  SATURDAY_START_HOUR: 8,
  SATURDAY_END_HOUR: 15,
} as const;

export interface BogotaDateParts {
  year: number;
  month: number;
  day: number;
  dayOfWeek: number;
  hour: number;
  minute: number;
  second: number;
  isoDate: string;
}

export type WindowBlockReason =
  | 'sunday_blocked'
  | 'holiday_blocked'
  | 'outside_weekday_hours'
  | 'outside_saturday_hours';

export interface Law2300WindowCheck {
  allowed: boolean;
  reason?: WindowBlockReason;
  nextAllowedAt?: Date;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function toBogotaDateParts(date: Date): BogotaDateParts {
  const shifted = new Date(date.getTime() + BOGOTA_UTC_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  return {
    year,
    month,
    day,
    dayOfWeek: shifted.getUTCDay(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
    isoDate: `${year}-${pad2(month)}-${pad2(day)}`,
  };
}

export function bogotaLocalToUtcDate(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute = 0,
  second = 0,
): Date {
  const utcMs =
    Date.UTC(year, month - 1, day, hour, minute, second) - BOGOTA_UTC_OFFSET_MS;
  return new Date(utcMs);
}

export function getNextLaw2300WindowStart(fromDate: Date): Date {
  const current = toBogotaDateParts(fromDate);

  if (current.dayOfWeek !== 0 && !isColombiaHolidayIso(current.isoDate)) {
    const startHour =
      current.dayOfWeek === 6
        ? LAW2300_HOURS.SATURDAY_START_HOUR
        : LAW2300_HOURS.WEEKDAY_START_HOUR;
    const endHour =
      current.dayOfWeek === 6
        ? LAW2300_HOURS.SATURDAY_END_HOUR
        : LAW2300_HOURS.WEEKDAY_END_HOUR;

    if (current.hour < startHour) {
      return bogotaLocalToUtcDate(
        current.year,
        current.month,
        current.day,
        startHour,
        0,
        0,
      );
    }

    if (current.hour >= startHour && current.hour < endHour) {
      return new Date(fromDate.getTime());
    }
  }

  const baseMidnightBogotaUtc = bogotaLocalToUtcDate(
    current.year,
    current.month,
    current.day,
    0,
    0,
    0,
  );

  for (let offsetDays = 1; offsetDays <= 14; offsetDays++) {
    const candidateDay = new Date(
      baseMidnightBogotaUtc.getTime() + offsetDays * 86_400_000,
    );
    const parts = toBogotaDateParts(candidateDay);
    if (parts.dayOfWeek === 0 || isColombiaHolidayIso(parts.isoDate)) {
      continue;
    }
    const openHour =
      parts.dayOfWeek === 6
        ? LAW2300_HOURS.SATURDAY_START_HOUR
        : LAW2300_HOURS.WEEKDAY_START_HOUR;
    return bogotaLocalToUtcDate(
      parts.year,
      parts.month,
      parts.day,
      openHour,
      0,
      0,
    );
  }

  return new Date(fromDate.getTime() + 86_400_000);
}

export function isWithinLaw2300Window(now: Date): Law2300WindowCheck {
  const parts = toBogotaDateParts(now);

  if (parts.dayOfWeek === 0) {
    return {
      allowed: false,
      reason: 'sunday_blocked',
      nextAllowedAt: getNextLaw2300WindowStart(now),
    };
  }

  if (isColombiaHolidayIso(parts.isoDate)) {
    return {
      allowed: false,
      reason: 'holiday_blocked',
      nextAllowedAt: getNextLaw2300WindowStart(now),
    };
  }

  if (parts.dayOfWeek === 6) {
    const inSatHours =
      parts.hour >= LAW2300_HOURS.SATURDAY_START_HOUR &&
      parts.hour < LAW2300_HOURS.SATURDAY_END_HOUR;
    if (!inSatHours) {
      return {
        allowed: false,
        reason: 'outside_saturday_hours',
        nextAllowedAt: getNextLaw2300WindowStart(now),
      };
    }
    return { allowed: true };
  }

  const inWeekdayHours =
    parts.hour >= LAW2300_HOURS.WEEKDAY_START_HOUR &&
    parts.hour < LAW2300_HOURS.WEEKDAY_END_HOUR;
  if (!inWeekdayHours) {
    return {
      allowed: false,
      reason: 'outside_weekday_hours',
      nextAllowedAt: getNextLaw2300WindowStart(now),
    };
  }

  return { allowed: true };
}
