import {
  getColombiaHolidays,
  getEasterSundayUtc,
  isColombiaHolidayIso,
} from './colombia-holidays';

describe('colombia-holidays', () => {
  it('calculates Easter Sunday accurately for 2025, 2026 and 2027', () => {
    expect(getEasterSundayUtc(2025).toISOString().slice(0, 10)).toBe('2025-04-20');
    expect(getEasterSundayUtc(2026).toISOString().slice(0, 10)).toBe('2026-04-05');
    expect(getEasterSundayUtc(2027).toISOString().slice(0, 10)).toBe('2027-03-28');
  });

  it('includes all 18 official Colombian public holidays for 2026', () => {
    const holidays2026 = getColombiaHolidays(2026);
    expect(holidays2026.size).toBe(18);

    // Fixed holidays
    expect(holidays2026.has('2026-01-01')).toBe(true); // Año Nuevo
    expect(holidays2026.has('2026-05-01')).toBe(true); // Día del Trabajo
    expect(holidays2026.has('2026-07-20')).toBe(true); // Independencia
    expect(holidays2026.has('2026-08-07')).toBe(true); // Batalla de Boyacá
    expect(holidays2026.has('2026-12-08')).toBe(true); // Inmaculada
    expect(holidays2026.has('2026-12-25')).toBe(true); // Navidad

    // Emiliani Monday-moved holidays in 2026
    expect(holidays2026.has('2026-01-12')).toBe(true); // Reyes Magos (Tue Jan 6 -> Mon Jan 12)
    expect(holidays2026.has('2026-03-23')).toBe(true); // San José (Thu Mar 19 -> Mon Mar 23)
    expect(holidays2026.has('2026-06-29')).toBe(true); // San Pedro (already Mon Jun 29)
    expect(holidays2026.has('2026-08-17')).toBe(true); // Asunción (Sat Aug 15 -> Mon Aug 17)
    expect(holidays2026.has('2026-10-12')).toBe(true); // Día de la Raza (already Mon Oct 12)
    expect(holidays2026.has('2026-11-02')).toBe(true); // Todos los Santos (Sun Nov 1 -> Mon Nov 2)
    expect(holidays2026.has('2026-11-16')).toBe(true); // Cartagena (Wed Nov 11 -> Mon Nov 16)

    // Easter-relative holidays in 2026 (Easter = 2026-04-05)
    expect(holidays2026.has('2026-04-02')).toBe(true); // Jueves Santo
    expect(holidays2026.has('2026-04-03')).toBe(true); // Viernes Santo
    expect(holidays2026.has('2026-05-18')).toBe(true); // Ascensión
    expect(holidays2026.has('2026-06-08')).toBe(true); // Corpus Christi
    expect(holidays2026.has('2026-06-15')).toBe(true); // Sagrado Corazón
  });

  it('returns false for regular working days and invalid strings', () => {
    expect(isColombiaHolidayIso('2026-12-14')).toBe(false);
    expect(isColombiaHolidayIso('invalid')).toBe(false);
  });
});
