/**
 * Cálculo determinístico de días festivos oficiales en Colombia
 * (Ley 51 de 1983 — Ley Emiliani + festivos fijos + festivos relativos a Pascua).
 */

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatUtcDate(date: Date): string {
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

function makeUtcDate(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day));
}

function addDaysUtc(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

function moveToNextMonday(date: Date): Date {
  const dow = date.getUTCDay();
  if (dow === 1) {
    return date;
  }
  const daysUntilMonday = dow === 0 ? 1 : 8 - dow;
  return addDaysUtc(date, daysUntilMonday);
}

export function getEasterSundayUtc(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return makeUtcDate(year, month, day);
}

const holidayCache = new Map<number, Set<string>>();

export function getColombiaHolidays(year: number): Set<string> {
  const cached = holidayCache.get(year);
  if (cached) {
    return cached;
  }

  const dates: Date[] = [];

  const fixedHolidays: Array<[number, number]> = [
    [1, 1],
    [5, 1],
    [7, 20],
    [8, 7],
    [12, 8],
    [12, 25],
  ];
  for (const [month, day] of fixedHolidays) {
    dates.push(makeUtcDate(year, month, day));
  }

  const emilianiHolidays: Array<[number, number]> = [
    [1, 6],
    [3, 19],
    [6, 29],
    [8, 15],
    [10, 12],
    [11, 1],
    [11, 11],
  ];
  for (const [month, day] of emilianiHolidays) {
    dates.push(moveToNextMonday(makeUtcDate(year, month, day)));
  }

  const easter = getEasterSundayUtc(year);
  dates.push(addDaysUtc(easter, -3));
  dates.push(addDaysUtc(easter, -2));
  dates.push(moveToNextMonday(addDaysUtc(easter, 39)));
  dates.push(moveToNextMonday(addDaysUtc(easter, 60)));
  dates.push(moveToNextMonday(addDaysUtc(easter, 68)));

  const set = new Set<string>(dates.map(formatUtcDate));
  holidayCache.set(year, set);
  return set;
}

export function isColombiaHolidayIso(isoDate: string): boolean {
  const year = Number(isoDate.slice(0, 4));
  if (!Number.isInteger(year)) {
    return false;
  }
  return getColombiaHolidays(year).has(isoDate);
}
