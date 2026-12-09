/**
 * The barber's morning summary: today's bookings in order and the free windows left.
 * renderDigest is pure; loadDigest reads one day from the database. The worker sends it
 * at the barber's chosen time; the API uses the same text for the preview and "send now".
 */
import { PrismaClient } from '@prisma/client';
import { freeRanges, Range } from '../availability/slots';
import { BLOCKING_STATUSES } from '../common/booking-status';
import { formatHm, isoWeekday, localMidnightUtc, toLocalMinutes } from '../common/tz';
import { Locale, tr } from '../i18n/i18n';

export interface DigestDay {
  working: Range[];
  bookings: { startMin: number; customer: string; service: string }[];
  free: Range[];
  /** Local minute the summary is for; windows that already passed are left out. */
  fromMin: number;
}

const MAX_LINES = 12;
const MIN_GAP = 20;

export function renderDigest(locale: Locale, d: DigestDay): string {
  const lines: string[] = [];
  const list = d.bookings.filter((b) => b.startMin >= d.fromMin - 30);
  lines.push(list.length ? tr(locale, 'Bugungi jadval · {n} navbat', { n: list.length }) : tr(locale, "Bugun hali navbat yo'q"));
  for (const b of list.slice(0, MAX_LINES)) lines.push(`${formatHm(b.startMin)} ${b.customer} — ${b.service}`);
  if (list.length > MAX_LINES) lines.push(tr(locale, '… va yana {n} ta', { n: list.length - MAX_LINES }));
  const free = d.free
    .map((r) => ({ start: Math.max(r.start, d.fromMin), end: r.end }))
    .filter((r) => r.end - r.start >= MIN_GAP)
    .map((r) => formatHm(r.start));
  if (free.length) lines.push('', tr(locale, "Bo'sh: {times}", { times: free.slice(0, 8).join(', ') }));
  return lines.join('\n');
}

type Db = Pick<PrismaClient, 'workingHours' | 'timeOff' | 'booking'>;

export async function loadDigest(db: Db, barberId: string, dateKey: string, fromMin: number): Promise<DigestDay> {
  const dayStart = localMidnightUtc(dateKey);
  const dayEnd = new Date(dayStart.getTime() + 24 * 3600_000);
  const [hours, timeOff, bookings] = await Promise.all([
    db.workingHours.findMany({ where: { barberId, weekday: isoWeekday(dateKey) } }),
    db.timeOff.findMany({ where: { barberId, startsAt: { lt: dayEnd }, endsAt: { gt: dayStart } } }),
    db.booking.findMany({
      where: { barberId, status: { in: BLOCKING_STATUSES }, startsAt: { gte: dayStart, lt: dayEnd } },
      orderBy: { startsAt: 'asc' },
      include: { customer: { select: { name: true } }, service: { select: { name: true } } },
    }),
  ]);
  const working = hours.map((h) => ({ start: h.startMin, end: h.endMin }));
  const busy = [
    ...timeOff.map((t) => ({ start: toLocalMinutes(t.startsAt, dateKey), end: toLocalMinutes(t.endsAt, dateKey) })),
    ...bookings.map((b) => ({ start: toLocalMinutes(b.startsAt, dateKey), end: toLocalMinutes(b.endsAt, dateKey) })),
  ];
  return {
    working,
    bookings: bookings.map((b) => ({ startMin: toLocalMinutes(b.startsAt, dateKey), customer: b.customer.name, service: b.service.name })),
    free: freeRanges(working, busy),
    fromMin,
  };
}
