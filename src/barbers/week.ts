/** Seven days of a barber's plan at a glance, for the "Hafta" screen. Pure. */
import { BookingStatus } from '@prisma/client';
import { freeRanges, normalizeRanges, Range } from '../availability/slots';
import { addDays, isoWeekday, toLocalMinutes } from '../common/tz';

export interface WeekInput {
  from: string;
  hours: { weekday: number; startMin: number; endMin: number }[];
  timeOff: { startsAt: Date; endsAt: Date }[];
  bookings: { startsAt: Date; endsAt: Date; status: BookingStatus; priceUzs: number }[];
  /** Local date and minute now; free time before it does not count. */
  today: string;
  nowMin: number;
}

export interface WeekDay {
  date: string;
  working: Range[];
  off: Range[];
  bookings: { startMin: number; endMin: number; status: BookingStatus }[];
  count: number;
  incomeUzs: number;
  freeMin: number;
  /** Free stretches of 20 minutes or more, where a client fits. */
  gaps: number;
}

const GAP_MIN = 20;
const clip = (r: Range): Range => ({ start: Math.max(0, r.start), end: Math.min(1440, r.end) });

export function buildWeek(w: WeekInput) {
  const days: WeekDay[] = [];
  for (let i = 0; i < 7; i++) {
    const date = addDays(w.from, i);
    const working = normalizeRanges(w.hours.filter((h) => h.weekday === isoWeekday(date)).map((h) => ({ start: h.startMin, end: h.endMin })));
    const off = w.timeOff
      .map((t) => clip({ start: toLocalMinutes(t.startsAt, date), end: toLocalMinutes(t.endsAt, date) }))
      .filter((r) => r.end > r.start);
    const mine = w.bookings
      .map((b) => ({ startMin: toLocalMinutes(b.startsAt, date), endMin: toLocalMinutes(b.endsAt, date), status: b.status, priceUzs: b.priceUzs }))
      .filter((b) => b.endMin > 0 && b.startMin < 1440);
    const live = mine.filter((b) => b.status !== 'CANCELLED' && b.status !== 'NO_SHOW');
    let free = freeRanges(working, [...off, ...live.map((b) => ({ start: b.startMin, end: b.endMin }))]);
    if (date < w.today) free = [];
    else if (date === w.today) free = free.map((r) => ({ start: Math.max(r.start, w.nowMin), end: r.end })).filter((r) => r.end > r.start);
    days.push({
      date,
      working,
      off,
      bookings: mine.filter((b) => b.status !== 'CANCELLED').map(({ startMin, endMin, status }) => ({ startMin, endMin, status })),
      count: live.length,
      incomeUzs: mine.filter((b) => b.status === 'COMPLETED').reduce((s, b) => s + b.priceUzs, 0),
      freeMin: free.reduce((s, r) => s + r.end - r.start, 0),
      gaps: free.filter((r) => r.end - r.start >= GAP_MIN).length,
    });
  }
  const open = days.filter((d) => d.working.length > 0);
  return {
    from: w.from,
    to: addDays(w.from, 6),
    days,
    totals: {
      count: days.reduce((s, d) => s + d.count, 0),
      gaps: days.reduce((s, d) => s + d.gaps, 0),
      daysOff: days.length - open.length,
      freeMin: days.reduce((s, d) => s + d.freeMin, 0),
    },
  };
}
