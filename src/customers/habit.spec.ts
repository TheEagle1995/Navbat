import { describe, expect, it } from 'vitest';
import { fromLocalMinutes } from '../common/tz';
import { habitOf } from './habit';

const v = (date: string, serviceId = 's1', service = 'Soch olish') => ({ startsAt: fromLocalMinutes(date, 600), serviceId, service });

describe('habitOf', () => {
  it('needs three visits to know the rhythm', () => {
    expect(habitOf([v('2026-11-01'), v('2026-11-15')], '2026-12-01').intervalDays).toBeNull();
  });

  it('uses the median gap, so one odd visit does not skew it', () => {
    const h = habitOf([v('2026-10-01'), v('2026-10-15'), v('2026-10-29'), v('2026-12-20'), v('2026-11-12')].slice(0, 4), '2026-11-01');
    // gaps 14, 14, 52 → median 14
    expect(h.intervalDays).toBe(14);
  });

  it('works out when the next visit is due and how late it is', () => {
    const h = habitOf([v('2026-11-01'), v('2026-11-15'), v('2026-11-29')], '2026-12-16');
    expect(h.nextDueOn).toBe('2026-12-13');
    expect(h.dueInDays).toBe(-3);
  });

  it('names the service taken most often, if at least twice', () => {
    const h = habitOf([v('2026-11-01', 'a', 'Soch'), v('2026-11-10', 'b', 'Soch + soqol'), v('2026-11-20', 'b', 'Soch + soqol')], '2026-12-01');
    expect(h.favorite).toEqual({ serviceId: 'b', name: 'Soch + soqol', count: 2 });
    expect(habitOf([v('2026-11-01', 'a'), v('2026-11-10', 'b')], '2026-12-01').favorite).toBeNull();
  });

  it('counts two visits on one day once', () => {
    expect(habitOf([v('2026-11-01'), v('2026-11-01'), v('2026-11-15')], '2026-12-01').intervalDays).toBeNull();
  });
});
