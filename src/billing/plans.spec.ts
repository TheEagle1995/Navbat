import { describe, expect, it } from 'vitest';
import { extendPaidUntil, MONTH_MS, proState, quote } from './plans';

const cfg = { pricePerSeatUzs: 59000, minSeats: 2 };
const NOW = new Date('2026-12-08T00:00:00Z');
const days = (n: number) => new Date(NOW.getTime() + n * 864e5);

describe('quote', () => {
  it('charges at least the minimum seats', () => {
    expect(quote(1, 1, cfg)).toMatchObject({ seats: 2, amountUzs: 118000, discountPct: 0 });
  });
  it('applies the long-period discount and rounds to 100 so\'m', () => {
    const q = quote(3, 12, cfg);
    expect(q.seats).toBe(3);
    expect(q.discountPct).toBe(20);
    expect(q.amountUzs).toBe(1699200); // 59000*3*12*0.8
    expect(q.amountUzs % 100).toBe(0);
  });
});

describe('proState', () => {
  it('no subscription is NONE', () => expect(proState(null, NOW).status).toBe('NONE'));
  it('trial in the future is TRIALING with days left', () => {
    expect(proState({ trialEndsAt: days(3), paidUntil: null }, NOW)).toMatchObject({ status: 'TRIALING', daysLeft: 3 });
  });
  it('paid wins over trial and active until the later date', () => {
    const s = proState({ trialEndsAt: days(10), paidUntil: days(5) }, NOW);
    expect(s.status).toBe('ACTIVE');
    expect(s.activeUntil).toEqual(days(10));
  });
  it('both in the past is EXPIRED', () => {
    expect(proState({ trialEndsAt: days(-1), paidUntil: days(-2) }, NOW)).toMatchObject({ status: 'EXPIRED', daysLeft: 0 });
  });
});

describe('extendPaidUntil', () => {
  it('starts after the trial when paying during it', () => {
    expect(extendPaidUntil({ trialEndsAt: days(4), paidUntil: null }, 1, NOW).getTime()).toBe(days(4).getTime() + MONTH_MS);
  });
  it('stacks on an active paid period', () => {
    expect(extendPaidUntil({ trialEndsAt: null, paidUntil: days(20) }, 3, NOW).getTime()).toBe(days(20).getTime() + 3 * MONTH_MS);
  });
  it('starts now when everything expired', () => {
    expect(extendPaidUntil({ trialEndsAt: days(-5), paidUntil: days(-1) }, 1, NOW).getTime()).toBe(NOW.getTime() + MONTH_MS);
  });
});
