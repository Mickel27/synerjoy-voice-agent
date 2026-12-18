import { isColombiaHolidayIso } from './colombia-holidays';

/**
 * Colombia (America/Bogota) mantiene UTC-5 todo el año (sin horario de verano).
 */
export const BOGOTA_UTC_OFFSET_MS = -5 * 60 * 60 * 1000;

export const LAW2300_HOURS = {
  WEEKDAY_START_HOUR: 7, // Lunes a Viernes 07:00
  WEEKDAY_END_HOUR: 19, // Lunes a Viernes 19:00 (exclusivo)
  SATURDAY_START_HOUR: 8, // Sábado 08:00
  SATURDAY_END_HOUR: 15, // Sábado 15:00 (exclusivo)
} as const;

export interface BogotaDateParts {
  year: number;
  month: number;
  day: number;
  /** 0 = Domingo, 1 = Lunes, ..., 6 = Sábado */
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

export type Law2300BlockReason =
  | 'dnc_blocked'
  | 'max_attempts_reached'
  | 'outside_legal_window'
  | 'weekly_contact_limit_reached';

export interface Law2300EvaluationInput {
  now: Date;
  enforceLaw2300: boolean;
  isDnc: boolean;
  attemptsCount: number;
  maxAttemptsPerContact: number;
  lastEffectiveContactAt?: Date | null;
}

export type Law2300EvaluationResult =
  | { allowed: true }
  | {
      allowed: false;
      reason: Law2300BlockReason;
      retryable: boolean;
      nextAllowedAt?: Date;
      detail: string;
    };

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

/**
 * Calcula la fecha/hora UTC exacta del próximo inicio de ventana legal Ley 2300
 * en zona horaria America/Bogota a partir de `fromDate`.
 */
export function getNextLaw2300WindowStart(fromDate: Date): Date {
  const current = toBogotaDateParts(fromDate);

  // Intentamos hoy mismo si aún no ha abierto la ventana y no es domingo/festivo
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

  // Avanzar día por día hasta el próximo día hábil/sábado no festivo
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

  // Fallback defensivo imposible en calendario real
  return new Date(fromDate.getTime() + 86_400_000);
}

/**
 * Valida si el instante `now` se encuentra dentro de la ventana horaria legal
 * permitida por la Ley 2300 de 2023 en Colombia.
 */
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

/**
 * Retorna el inicio de la semana calendario (Lunes 00:00 America/Bogota) como UTC Date.
 */
export function getBogotaWeekStartUtc(date: Date): Date {
  const parts = toBogotaDateParts(date);
  const daysSinceMonday = parts.dayOfWeek === 0 ? 6 : parts.dayOfWeek - 1;
  const todayMidnightUtc = bogotaLocalToUtcDate(
    parts.year,
    parts.month,
    parts.day,
    0,
    0,
    0,
  );
  return new Date(todayMidnightUtc.getTime() - daysSinceMonday * 86_400_000);
}

/**
 * Determina si dos fechas pertenecen a la misma semana (Lunes–Domingo en America/Bogota).
 */
export function isSameBogotaWeek(a: Date, b: Date): boolean {
  return getBogotaWeekStartUtc(a).getTime() === getBogotaWeekStartUtc(b).getTime();
}

/**
 * Evalúa todas las reglas de elegibilidad regulatoria de un contacto antes de marcar:
 * 1. Lista Do-Not-Call (DNC) — siempre bloqueante (no reintentable).
 * 2. Tope máximo de intentos por contacto — bloqueante (no reintentable).
 * 3. Ventana horaria y festivos Ley 2300 (si está habilitada) — diferible al próximo horario legal.
 * 4. Tope de 1 contacto efectivo por semana Ley 2300 (si está habilitada) — diferible a próxima semana hábil.
 */
export function evaluateLaw2300Compliance(
  input: Law2300EvaluationInput,
): Law2300EvaluationResult {
  if (input.isDnc) {
    return {
      allowed: false,
      reason: 'dnc_blocked',
      retryable: false,
      detail: 'Contact is on the Do-Not-Call (DNC) list',
    };
  }

  if (
    input.maxAttemptsPerContact > 0 &&
    input.attemptsCount >= input.maxAttemptsPerContact
  ) {
    return {
      allowed: false,
      reason: 'max_attempts_reached',
      retryable: false,
      detail: `Contact reached max attempts (${input.attemptsCount}/${input.maxAttemptsPerContact})`,
    };
  }

  if (!input.enforceLaw2300) {
    return { allowed: true };
  }

  if (
    input.lastEffectiveContactAt &&
    isSameBogotaWeek(input.lastEffectiveContactAt, input.now)
  ) {
    const nextMondayUtc = new Date(
      getBogotaWeekStartUtc(input.now).getTime() + 7 * 86_400_000,
    );
    const nextAllowedAt = getNextLaw2300WindowStart(nextMondayUtc);
    return {
      allowed: false,
      reason: 'weekly_contact_limit_reached',
      retryable: true,
      nextAllowedAt,
      detail:
        'Ley 2300: contact already had an effective contact during the current week',
    };
  }

  const windowCheck = isWithinLaw2300Window(input.now);
  if (!windowCheck.allowed) {
    return {
      allowed: false,
      reason: 'outside_legal_window',
      retryable: true,
      nextAllowedAt: windowCheck.nextAllowedAt,
      detail: `Ley 2300: outside Colombia legal calling hours (${windowCheck.reason})`,
    };
  }

  return { allowed: true };
}
