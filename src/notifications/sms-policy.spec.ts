import { describe, expect, it } from 'vitest';
import { smsAllowed, smsLimitsFrom } from './sms-policy';

const base = { smsFallback: true, customerPhone: '+998901234567', customerVerifiedPhone: false, shopPaid: false, barberPhoneVerified: true, sentByBarber: 0, sentToPhone: 0 };

describe('smsAllowed', () => {
  it('free accounts cannot text a number someone typed in', () => {
    expect(smsAllowed(base)).toBe(false);
    expect(smsAllowed({ ...base, shopPaid: true })).toBe(true);
    expect(smsAllowed({ ...base, shopPaid: true, barberPhoneVerified: false })).toBe(false);
  });
  it('a client who verified the number can be texted on any plan', () => {
    expect(smsAllowed({ ...base, customerVerifiedPhone: true })).toBe(true);
  });
  it('respects the switch and the daily ceilings', () => {
    const ok = { ...base, customerVerifiedPhone: true };
    expect(smsAllowed({ ...ok, smsFallback: false })).toBe(false);
    expect(smsAllowed({ ...ok, customerPhone: null })).toBe(false);
    expect(smsAllowed({ ...ok, sentByBarber: 100 })).toBe(false);
    expect(smsAllowed({ ...ok, sentToPhone: 6 })).toBe(false);
    expect(smsAllowed({ ...ok, sentToPhone: 2 }, { perBarberPerDay: 10, perPhonePerDay: 2 })).toBe(false);
  });
  it('reads limits from config, ignoring junk', () => {
    expect(smsLimitsFrom((k) => ({ SMS_PER_BARBER_PER_DAY: '5', SMS_PER_PHONE_PER_DAY: 'x' })[k])).toEqual({ perBarberPerDay: 5, perPhonePerDay: 6 });
  });
});
