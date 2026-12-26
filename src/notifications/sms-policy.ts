/**
 * Who may be texted. SMS costs money per message and goes to a number someone typed in, so a
 * free account must not be able to make the server text strangers (spam, or draining the
 * SMS balance by booking made-up clients):
 * - a client who verified that number in the app (online bookings) can be texted;
 * - a number the barber typed by hand only by a paying shop whose barber verified their own phone;
 * - every barber and every number has a daily ceiling on top of that.
 */
export interface SmsLimits {
  perBarberPerDay: number;
  perPhonePerDay: number;
}

export const DEFAULT_SMS_LIMITS: SmsLimits = { perBarberPerDay: 100, perPhonePerDay: 6 };

export interface SmsContext {
  smsFallback: boolean;
  customerPhone: string | null;
  /** The customer's own app account verified this very number. */
  customerVerifiedPhone: boolean;
  /** The barber's shop has paid Pro time now (a trial does not count). */
  shopPaid: boolean;
  barberPhoneVerified: boolean;
  /** SMS already queued in the last 24 hours. */
  sentByBarber: number;
  sentToPhone: number;
}

export function smsAllowed(c: SmsContext, limits: SmsLimits = DEFAULT_SMS_LIMITS): boolean {
  if (!c.smsFallback || !c.customerPhone) return false;
  if (!c.customerVerifiedPhone && !(c.shopPaid && c.barberPhoneVerified)) return false;
  if (c.sentByBarber >= limits.perBarberPerDay) return false;
  if (c.sentToPhone >= limits.perPhonePerDay) return false;
  return true;
}

export function smsLimitsFrom(get: (k: string) => string | undefined): SmsLimits {
  const n = (k: string, d: number) => {
    const v = Number(get(k));
    return Number.isInteger(v) && v >= 0 ? v : d;
  };
  return {
    perBarberPerDay: n('SMS_PER_BARBER_PER_DAY', DEFAULT_SMS_LIMITS.perBarberPerDay),
    perPhonePerDay: n('SMS_PER_PHONE_PER_DAY', DEFAULT_SMS_LIMITS.perPhonePerDay),
  };
}
