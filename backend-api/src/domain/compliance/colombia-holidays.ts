/**
 * Cálculo determinístico de días festivos oficiales en Colombia
 * (Ley 51 de 1983 — Ley Emiliani + festivos fijos + festivos relativos a Pascua).
 *
 * Sin dependencias externas, válido para cualquier año del calendario gregoriano.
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

/**
 * Traslada una fecha al lunes siguiente si no cae lunes (regla Ley Emiliani).
 */
function moveToNextMonday(date: Date): Date {
  const dow = date.getUTCDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  if (dow === 1) {
    return date;
  }
  const daysUntilMonday = dow === 0 ? 1 : 8 - dow;
  return addDaysUtc(date, daysUntilMonday);
}

/**
 * Algoritmo gregoriano anónimo (Meeus/Jones/Butcher) para Domingo de Pascua.
 */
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

/**
 * Retorna el conjunto de fechas ISO (YYYY-MM-DD) de todos los festivos oficiales de Colombia en el año.
 */
export function getColombiaHolidays(year: number): Set<string> {
  const cached = holidayCache.get(year);
  if (cached) {
    return cached;
  }

  const dates: Date[] = [];

  // 1. Festivos fijos (inamovibles)
  const fixedHolidays: Array<[number, number]> = [
    [1, 1], // Año Nuevo
    [5, 1], // Día del Trabajo
    [7, 20], // Día de la Independencia
    [8, 7], // Batalla de Boyacá
    [12, 8], // Inmaculada Concepción
    [12, 25], // Navidad
  ];
  for (const [month, day] of fixedHolidays) {
    dates.push(makeUtcDate(year, month, day));
  }

  // 2. Festivos Ley Emiliani (trasladados al lunes siguiente si no caen lunes)
  const emilianiHolidays: Array<[number, number]> = [
    [1, 6], // Reyes Magos
    [3, 19], // San José
    [6, 29], // San Pedro y San Pablo
    [8, 15], // Asunción de la Virgen
    [10, 12], // Día de la Raza
    [11, 1], // Todos los Santos
    [11, 11], // Independencia de Cartagena
  ];
  for (const [month, day] of emilianiHolidays) {
    dates.push(moveToNextMonday(makeUtcDate(year, month, day)));
  }

  // 3. Festivos relativos a Pascua
  const easter = getEasterSundayUtc(year);
  dates.push(addDaysUtc(easter, -3)); // Jueves Santo
  dates.push(addDaysUtc(easter, -2)); // Viernes Santo
  dates.push(moveToNextMonday(addDaysUtc(easter, 39))); // Ascensión (+43 días = lunes)
  dates.push(moveToNextMonday(addDaysUtc(easter, 60))); // Corpus Christi (+64 días = lunes)
  dates.push(moveToNextMonday(addDaysUtc(easter, 68))); // Sagrado Corazón (+71 días = lunes)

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
