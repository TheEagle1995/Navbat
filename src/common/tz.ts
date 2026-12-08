/**
 * Barbers work in Asia/Tashkent: UTC+5 all year (Uzbekistan has no DST), so a fixed
 * offset is exact and avoids pulling in a timezone library. All instants are stored
 * as UTC timestamptz; "local minutes" are minutes since local midnight of a date key.
 */
export const TZ = 'Asia/Tashkent';
export const TZ_OFFSET_MIN = 300;
const MS_PER_MIN = 60_000;

export function isDateKey(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function localMidnightUtc(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) - TZ_OFFSET_MIN * MS_PER_MIN);
}

export function toLocalMinutes(instant: Date, dateKey: string): number {
  return Math.round((instant.getTime() - localMidnightUtc(dateKey).getTime()) / MS_PER_MIN);
}

export function fromLocalMinutes(dateKey: string, minutes: number): Date {
  return new Date(localMidnightUtc(dateKey).getTime() + minutes * MS_PER_MIN);
}

export function dateKeyOf(instant: Date): string {
  return new Date(instant.getTime() + TZ_OFFSET_MIN * MS_PER_MIN).toISOString().slice(0, 10);
}

/** ISO weekday: 1 = Monday ... 7 = Sunday. */
export function isoWeekday(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return wd === 0 ? 7 : wd;
}

export function addDays(dateKey: string, n: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export function formatHm(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
