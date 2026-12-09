import { getLang, t, tk } from './i18n';
/** Barbers work in Asia/Tashkent (UTC+5, no DST), the same fixed offset the API uses. */
export const TZ_OFFSET_MIN = 300;
const MS = 60_000;

export const pad = (n: number) => String(n).padStart(2, '0');
export const hm = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
export const parseHM = (s: string) => {
  const [h, m] = s.split(':').map(Number);
  return h * 60 + (m || 0);
};

export const dateKeyOf = (d: Date | string) => new Date(new Date(d).getTime() + TZ_OFFSET_MIN * MS).toISOString().slice(0, 10);
export const minutesOf = (d: Date | string) => {
  const l = new Date(new Date(d).getTime() + TZ_OFFSET_MIN * MS);
  return l.getUTCHours() * 60 + l.getUTCMinutes();
};
export const localToIso = (dateKey: string, min: number) => {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) - TZ_OFFSET_MIN * MS + min * MS).toISOString();
};
export const addDays = (k: string, n: number) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
const utcDay = (k: string) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
};
/** ISO weekday, 1 = Monday ... 7 = Sunday (matches the API). */
export const isoWeekday = (k: string) => utcDay(k) || 7;

// Uzbek names are the translation keys; read them through the functions so the current language applies.
const DOW = [tk('Yak'), tk('Du'), tk('Se'), tk('Chor'), tk('Pay'), tk('Ju'), tk('Sha')];
const DOWF = [tk('Yakshanba'), tk('Dushanba'), tk('Seshanba'), tk('Chorshanba'), tk('Payshanba'), tk('Juma'), tk('Shanba')];
const MON = [tk('yanvar'), tk('fevral'), tk('mart'), tk('aprel'), tk('may'), tk('iyun'), tk('iyul'), tk('avgust'), tk('sentabr'), tk('oktabr'), tk('noyabr'), tk('dekabr')];
/** Full weekday name by JS index (0 = Sunday). */
export const weekdayName = (i: number) => t(DOWF[((i % 7) + 7) % 7]);
export const dowShort = (k: string) => t(DOW[utcDay(k)]);
export const dowFull = (k: string) => weekdayName(utcDay(k));
export const dayNum = (k: string) => Number(k.slice(8, 10));
const monthName = (k: string) => t(MON[Number(k.slice(5, 7)) - 1]);
/** "5-dekabr" / "5 декабря" / "Dec 5". */
export const dayShort = (k: string) => {
  const l = getLang();
  if (l === 'en') return `${monthName(k)} ${dayNum(k)}`;
  if (l === 'ru') return `${dayNum(k)} ${monthName(k)}`;
  return `${dayNum(k)}-${monthName(k)}`;
};
export const dayName = (k: string, today: string) =>
  k === today ? t('Bugun') : k === addDays(today, 1) ? t('Ertaga') : dowFull(k);

export const money = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' ' + t("so'm");
export const durLabel = (m: number) =>
  m < 60 ? t('{n} daq', { n: m }) : m % 60 ? t('{h} soat {m} daq', { h: Math.floor(m / 60), m: m % 60 }) : t('{h} soat', { h: Math.floor(m / 60) });
export const initials = (n: string) =>
  n
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0] ?? '')
    .join('')
    .toUpperCase();
export const digits = (s: string) => s.replace(/\D/g, '');
export const validPhone = (s: string) => {
  let d = digits(s);
  if (d.startsWith('998')) d = d.slice(3);
  return d.length === 9;
};

/* Range arithmetic for the daily plan (mirrors the API's slot module). */
export interface Range {
  start: number;
  end: number;
}
export function normalize(rs: Range[]): Range[] {
  const sorted = rs.filter((r) => r.end > r.start).map((r) => ({ ...r })).sort((a, b) => a.start - b.start);
  const out: Range[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else out.push(r);
  }
  return out;
}
export function subtract(base: Range[], cut: Range): Range[] {
  const out: Range[] = [];
  for (const r of base) {
    if (cut.end <= r.start || cut.start >= r.end) {
      out.push(r);
      continue;
    }
    if (cut.start > r.start) out.push({ start: r.start, end: cut.start });
    if (cut.end < r.end) out.push({ start: cut.end, end: r.end });
  }
  return out;
}
export function freeRanges(working: Range[], busy: Range[]): Range[] {
  let free = normalize(working);
  for (const b of normalize(busy)) free = subtract(free, b);
  return free;
}

/** +998901234567 → +998 90 123 45 67 (other shapes are returned as they are). */
export const formatPhone = (p: string | null | undefined) => {
  const m = (p ?? '').match(/^\+998(\d{2})(\d{3})(\d{2})(\d{2})$/);
  return m ? `+998 ${m[1]} ${m[2]} ${m[3]} ${m[4]}` : (p ?? '');
};

/** For tight number cells (so'm): 85 000 → "85 000", 550 000 → "550 ming", 1 315 000 → "1,3 mln". */
export const moneyShort = (n: number) =>
  n >= 1_000_000
    ? t('{n} mln', { n: (Math.round(n / 100_000) / 10).toString().replace('.', getLang() === 'en' ? '.' : ',') })
    : n >= 100_000
      ? t('{n} ming', { n: Math.round(n / 1000) })
      : String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
