/** Pure Pro-plan rules: price, period arithmetic, status. No I/O, unit-tested. */

export const DAY_MS = 864e5;
/** A paid month is 30 days, so renewals never depend on calendar month length. */
export const MONTH_MS = 30 * DAY_MS;
export const PERIOD_OPTIONS = [1, 3, 6, 12] as const;
export type PeriodMonths = (typeof PERIOD_OPTIONS)[number];
/** Longer prepay, lower monthly price. */
export const DISCOUNT_PCT: Record<PeriodMonths, number> = { 1: 0, 3: 0, 6: 10, 12: 20 };

export interface PricingConfig {
  pricePerSeatUzs: number;
  minSeats: number;
}

export interface Quote {
  months: PeriodMonths;
  seats: number;
  discountPct: number;
  amountUzs: number;
  monthlyUzs: number;
}

export const isPeriod = (n: number): n is PeriodMonths => (PERIOD_OPTIONS as readonly number[]).includes(n);

/** Seats are the barbers in the shop at checkout time, never fewer than minSeats. Rounded to whole 100 so'm. */
export function quote(barbers: number, months: PeriodMonths, cfg: PricingConfig): Quote {
  const seats = Math.max(cfg.minSeats, barbers);
  const full = cfg.pricePerSeatUzs * seats * months;
  const discountPct = DISCOUNT_PCT[months];
  const amountUzs = Math.round((full * (100 - discountPct)) / 100 / 100) * 100;
  return { months, seats, discountPct, amountUzs, monthlyUzs: Math.round(amountUzs / months / 100) * 100 };
}

export type ProStatus = 'TRIALING' | 'ACTIVE' | 'EXPIRED' | 'NONE';

export interface SubLike {
  trialEndsAt: Date | null;
  paidUntil: Date | null;
}

export function proState(sub: SubLike | null, now = new Date()) {
  if (!sub) return { status: 'NONE' as ProStatus, activeUntil: null as Date | null, daysLeft: 0 };
  const paid = sub.paidUntil && sub.paidUntil > now ? sub.paidUntil : null;
  const trial = sub.trialEndsAt && sub.trialEndsAt > now ? sub.trialEndsAt : null;
  const activeUntil = paid && trial ? (paid > trial ? paid : trial) : (paid ?? trial);
  const status: ProStatus = paid ? 'ACTIVE' : trial ? 'TRIALING' : 'EXPIRED';
  return { status, activeUntil, daysLeft: activeUntil ? Math.ceil((activeUntil.getTime() - now.getTime()) / DAY_MS) : 0 };
}

/**
 * New paidUntil after paying for `months`. Paid time starts when the current paid period or
 * the trial ends, whichever is later, so paying early never wastes days.
 */
export function extendPaidUntil(sub: SubLike | null, months: number, now = new Date()): Date {
  const starts = [now, sub?.paidUntil ?? now, sub?.trialEndsAt ?? now].reduce((a, b) => (b > a ? b : a));
  return new Date(starts.getTime() + months * MONTH_MS);
}

/** A payment cancelled after it was performed (Payme refund) takes its months back. */
export function shrinkPaidUntil(paidUntil: Date | null, months: number): Date | null {
  if (!paidUntil) return null;
  return new Date(paidUntil.getTime() - months * MONTH_MS);
}
