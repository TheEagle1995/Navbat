/**
 * What a client usually does, from their completed visits: how often they come, what they
 * usually take, and when the next visit is due. Pure, so the API and its tests share it.
 */
import { addDays, dateKeyOf } from '../common/tz';

export interface Visit {
  startsAt: Date;
  serviceId: string;
  service: string;
}

export interface Habit {
  /** Median days between visits; needs three visits, null below that. */
  intervalDays: number | null;
  /** The service taken at least twice and most often (recent visits win ties). */
  favorite: { serviceId: string; name: string; count: number } | null;
  /** Local date the next visit is due (last visit + interval). */
  nextDueOn: string | null;
  /** Days until due; negative when overdue. */
  dueInDays: number | null;
}

const MIN_VISITS = 3;
const dayDiff = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

export function habitOf(visits: Visit[], today: string): Habit {
  const days = [...new Set(visits.map((v) => dateKeyOf(v.startsAt)))].sort();
  let intervalDays: number | null = null;
  if (days.length >= MIN_VISITS) {
    const gaps = days.slice(1).map((d, i) => dayDiff(days[i], d)).sort((x, y) => x - y);
    const mid = gaps.length >> 1;
    const median = gaps.length % 2 ? gaps[mid] : Math.round((gaps[mid - 1] + gaps[mid]) / 2);
    intervalDays = median >= 3 ? median : null;
  }

  const recent = [...visits].sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime()).slice(0, 12);
  const counts = new Map<string, { serviceId: string; name: string; count: number; last: number }>();
  recent.forEach((v, i) => {
    const c = counts.get(v.serviceId) ?? { serviceId: v.serviceId, name: v.service, count: 0, last: i };
    c.count++;
    counts.set(v.serviceId, c);
  });
  const top = [...counts.values()].sort((a, b) => b.count - a.count || a.last - b.last)[0];
  const favorite = top && top.count >= 2 ? { serviceId: top.serviceId, name: top.name, count: top.count } : null;

  const last = days[days.length - 1];
  const nextDueOn = intervalDays && last ? addDays(last, intervalDays) : null;
  return { intervalDays, favorite, nextDueOn, dueInDays: nextDueOn ? dayDiff(today, nextDueOn) : null };
}
