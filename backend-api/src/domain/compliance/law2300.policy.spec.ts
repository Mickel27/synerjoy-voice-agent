import {
  bogotaLocalToUtcDate,
  evaluateLaw2300Compliance,
  getNextLaw2300WindowStart,
  isSameBogotaWeek,
  isWithinLaw2300Window,
  toBogotaDateParts,
} from './law2300.policy';

describe('law2300.policy', () => {
  it('allows weekday calls between 07:00 and 18:59 Bogota time', () => {
    // Lunes 14 dic 2026 07:00 Bogota
    const start = bogotaLocalToUtcDate(2026, 12, 14, 7, 0);
    expect(isWithinLaw2300Window(start)).toEqual({ allowed: true });

    // Lunes 14 dic 2026 18:59 Bogota
    const end = bogotaLocalToUtcDate(2026, 12, 14, 18, 59);
    expect(isWithinLaw2300Window(end)).toEqual({ allowed: true });
  });

  it('blocks weekday calls before 07:00 and at/after 19:00 and computes next legal window', () => {
    // Lunes 14 dic 2026 06:30 -> abre mismo día 07:00
    const tooEarly = bogotaLocalToUtcDate(2026, 12, 14, 6, 30);
    const earlyCheck = isWithinLaw2300Window(tooEarly);
    expect(earlyCheck.allowed).toBe(false);
    expect(earlyCheck.reason).toBe('outside_weekday_hours');
    expect(toBogotaDateParts(earlyCheck.nextAllowedAt!).isoDate).toBe('2026-12-14');
    expect(toBogotaDateParts(earlyCheck.nextAllowedAt!).hour).toBe(7);

    // Lunes 14 dic 2026 19:00 -> abre martes 15 dic 07:00
    const tooLate = bogotaLocalToUtcDate(2026, 12, 14, 19, 0);
    const lateCheck = isWithinLaw2300Window(tooLate);
    expect(lateCheck.allowed).toBe(false);
    expect(lateCheck.reason).toBe('outside_weekday_hours');
    expect(toBogotaDateParts(lateCheck.nextAllowedAt!).isoDate).toBe('2026-12-15');
    expect(toBogotaDateParts(lateCheck.nextAllowedAt!).hour).toBe(7);
  });

  it('enforces Saturday 08:00-15:00 window and skips Sunday to Monday 07:00', () => {
    // Sábado 19 dic 2026 08:00 -> permitido
    expect(
      isWithinLaw2300Window(bogotaLocalToUtcDate(2026, 12, 19, 8, 0)).allowed,
    ).toBe(true);

    // Sábado 19 dic 2026 15:00 -> bloqueado, salta domingo al lunes 21 dic 07:00
    const satAfter = bogotaLocalToUtcDate(2026, 12, 19, 15, 0);
    const check = isWithinLaw2300Window(satAfter);
    expect(check.allowed).toBe(false);
    expect(check.reason).toBe('outside_saturday_hours');
    expect(toBogotaDateParts(check.nextAllowedAt!).isoDate).toBe('2026-12-21');
    expect(toBogotaDateParts(check.nextAllowedAt!).hour).toBe(7);
  });

  it('blocks Sundays and Colombian holidays and skips consecutive holiday Mondays', () => {
    // Domingo 11 oct 2026 -> Lunes 12 oct es festivo (Día de la Raza) -> abre Martes 13 oct 07:00
    const sunday = bogotaLocalToUtcDate(2026, 10, 11, 10, 0);
    const checkSun = isWithinLaw2300Window(sunday);
    expect(checkSun.allowed).toBe(false);
    expect(checkSun.reason).toBe('sunday_blocked');
    expect(toBogotaDateParts(checkSun.nextAllowedAt!).isoDate).toBe('2026-10-13');
    expect(toBogotaDateParts(checkSun.nextAllowedAt!).hour).toBe(7);

    // Viernes 25 dic 2026 (Navidad) -> abre Sábado 26 dic 08:00
    const christmas = bogotaLocalToUtcDate(2026, 12, 25, 11, 0);
    const checkXmas = isWithinLaw2300Window(christmas);
    expect(checkXmas.allowed).toBe(false);
    expect(checkXmas.reason).toBe('holiday_blocked');
    expect(toBogotaDateParts(checkXmas.nextAllowedAt!).isoDate).toBe('2026-12-26');
    expect(toBogotaDateParts(checkXmas.nextAllowedAt!).hour).toBe(8);
  });

  it('detects same Bogota week correctly across Monday-Sunday boundaries', () => {
    const monday = bogotaLocalToUtcDate(2026, 12, 14, 9, 0);
    const saturday = bogotaLocalToUtcDate(2026, 12, 19, 14, 0);
    const nextMonday = bogotaLocalToUtcDate(2026, 12, 21, 7, 0);

    expect(isSameBogotaWeek(monday, saturday)).toBe(true);
    expect(isSameBogotaWeek(monday, nextMonday)).toBe(false);
  });

  it('evaluates full compliance: DNC, max attempts, weekly limit, and window', () => {
    const legalNow = bogotaLocalToUtcDate(2026, 12, 15, 10, 0);

    // 1. DNC always blocks even if enforceLaw2300 is false
    const dnc = evaluateLaw2300Compliance({
      now: legalNow,
      enforceLaw2300: false,
      isDnc: true,
      attemptsCount: 0,
      maxAttemptsPerContact: 3,
    });
    expect(dnc.allowed).toBe(false);
    if (!dnc.allowed) {
      expect(dnc.reason).toBe('dnc_blocked');
      expect(dnc.retryable).toBe(false);
    }

    // 2. Max attempts blocks permanently
    const maxAttempts = evaluateLaw2300Compliance({
      now: legalNow,
      enforceLaw2300: true,
      isDnc: false,
      attemptsCount: 3,
      maxAttemptsPerContact: 3,
    });
    expect(maxAttempts.allowed).toBe(false);
    if (!maxAttempts.allowed) {
      expect(maxAttempts.reason).toBe('max_attempts_reached');
      expect(maxAttempts.retryable).toBe(false);
    }

    // 3. Weekly effective contact limit defers to next Monday 07:00
    const weekly = evaluateLaw2300Compliance({
      now: legalNow,
      enforceLaw2300: true,
      isDnc: false,
      attemptsCount: 1,
      maxAttemptsPerContact: 3,
      lastEffectiveContactAt: bogotaLocalToUtcDate(2026, 12, 14, 15, 0),
    });
    expect(weekly.allowed).toBe(false);
    if (!weekly.allowed) {
      expect(weekly.reason).toBe('weekly_contact_limit_reached');
      expect(weekly.retryable).toBe(true);
      expect(toBogotaDateParts(weekly.nextAllowedAt!).isoDate).toBe('2026-12-21');
      expect(toBogotaDateParts(weekly.nextAllowedAt!).hour).toBe(7);
    }

    // 4. Valid contact inside window passes
    const ok = evaluateLaw2300Compliance({
      now: legalNow,
      enforceLaw2300: true,
      isDnc: false,
      attemptsCount: 1,
      maxAttemptsPerContact: 3,
      lastEffectiveContactAt: bogotaLocalToUtcDate(2026, 12, 10, 11, 0),
    });
    expect(ok).toEqual({ allowed: true });
  });

  it('returns the same date from getNextLaw2300WindowStart if already inside legal window', () => {
    const legalNow = bogotaLocalToUtcDate(2026, 12, 15, 11, 30);
    expect(getNextLaw2300WindowStart(legalNow).getTime()).toBe(legalNow.getTime());
  });
});
