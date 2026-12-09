import { describe, expect, it } from 'vitest';
import { fromLocalMinutes } from '../common/tz';
import { buildWeek } from './week';

const at = (date: string, min: number) => fromLocalMinutes(date, min);

describe('buildWeek', () => {
  // 2026-12-07 is a Monday
  const base = {
    from: '2026-12-07',
    hours: [1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMin: 540, endMin: 1140 })),
    timeOff: [{ startsAt: at('2026-12-08', 780), endsAt: at('2026-12-08', 840) }],
    bookings: [
      { startsAt: at('2026-12-08', 600), endsAt: at('2026-12-08', 640), status: 'CONFIRMED' as const, priceUzs: 50000 },
      { startsAt: at('2026-12-08', 700), endsAt: at('2026-12-08', 730), status: 'CANCELLED' as const, priceUzs: 50000 },
      { startsAt: at('2026-12-07', 600), endsAt: at('2026-12-07', 630), status: 'COMPLETED' as const, priceUzs: 60000 },
    ],
    today: '2026-12-07',
    nowMin: 1000,
  };

  it('lays out seven days with Sunday off', () => {
    const w = buildWeek(base);
    expect(w.days.map((d) => d.date)).toEqual(['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13']);
    expect(w.days[6].working).toEqual([]);
    expect(w.totals.daysOff).toBe(1);
  });

  it('counts live bookings, income from completed ones, and free time after breaks', () => {
    const tue = buildWeek(base).days[1];
    expect(tue.count).toBe(1);
    expect(tue.bookings).toHaveLength(1); // the cancelled one is not drawn
    expect(tue.freeMin).toBe(600 - 40 - 60);
    expect(tue.gaps).toBe(3); // 09:00–10:00, 10:40–13:00, 14:00–19:00
    expect(buildWeek(base).days[0].incomeUzs).toBe(60000);
  });

  it('does not offer time that has already passed today', () => {
    const mon = buildWeek(base).days[0];
    expect(mon.freeMin).toBe(1140 - 1000);
  });
});
