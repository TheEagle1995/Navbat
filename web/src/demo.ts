/**
 * In-app demo backend, used when the app is built with VITE_DEMO=true (the test APK).
 * It mirrors the real API's routes and response shapes closely enough to click through every
 * screen without a server. State lives in memory and is saved to localStorage, so changes
 * survive an app restart. Nothing here is sent anywhere.
 */
import { addDays, dateKeyOf, digits, freeRanges, isoWeekday, localToIso, minutesOf, Range } from './lib';
import { t } from './i18n';

type Status = 'PENDING' | 'CONFIRMED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';
type Source = 'ONLINE' | 'MANUAL' | 'WALK_IN';

interface User { id: string; name: string; role: 'CLIENT' | 'BARBER'; phone: string | null; telegram?: boolean }
interface Shop { id: string; name: string; city: string; address: string | null; ownerId: string; inviteCode: string | null }
interface Barber {
  id: string; userId: string; shopId: string | null; displayName: string; bio: string | null;
  smsFallback: boolean; slotStepMin: number; bufferMin: number; createdAt: string;
  digestMin?: number | null; notifyNew?: boolean; notifyCancel?: boolean;
}
interface Service { id: string; barberId: string; name: string; durationMin: number; priceUzs: number; active: boolean }
interface Hours { barberId: string; weekday: number; startMin: number; endMin: number }
interface TimeOff { id: string; barberId: string; startsAt: string; endsAt: string; reason: string | null }
interface Customer {
  id: string; barberId: string; userId: string | null; name: string; phone: string | null; notes: string | null;
  preferredStyle: string | null; visitsCount: number; lastVisitAt: string | null; createdAt: string;
}
interface Booking {
  id: string; barberId: string; customerId: string; serviceId: string; startsAt: string; endsAt: string;
  status: Status; source: Source; priceUzs: number; notes: string | null; rating: number | null;
}
interface Wait { id: string; barberId: string; userId: string; serviceId: string; dateKey: string; fromMin: number; toMin: number; status: 'ACTIVE' | 'BOOKED' | 'CANCELLED'; createdAt: string }
interface Sub { shopId: string; trialEndsAt: string | null; paidUntil: string | null }
interface Pay { id: string; shopId: string; months: number; seats: number; amountUzs: number; paidAt: string; provider?: string }
interface Db {
  v: 3; subs: Sub[]; payments: Pay[]; users: User[]; shops: Shop[]; barbers: Barber[]; services: Service[]; hours: Hours[]; timeOff: TimeOff[];
  customers: Customer[]; bookings: Booking[]; waitlist: Wait[];
}

const KEY = 'navbat-demo-v3';
export const DEMO_USERS = { client: 'u-ali', owner: 'u-jasur', barber: 'u-bekzod' } as const;

/* ---------- ids and seeded randomness ---------- */
let seq = 0;
const uid = (p: string) => `${p}-${Date.now().toString(36)}-${(seq++).toString(36)}`;
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

/* ---------- seed ---------- */
function seed(): Db {
  const today = dateKeyOf(new Date());
  const r = rng(42);
  const users: User[] = [
    { id: 'u-ali', name: 'Ali Valiyev', role: 'CLIENT', phone: '+998903334455' },
    { id: 'u-jasur', name: 'Jasur Karimov', role: 'BARBER', phone: '+998901112233', telegram: true },
    { id: 'u-bekzod', name: 'Bekzod Aliyev', role: 'BARBER', phone: '+998902223344' },
    { id: 'u-sardor', name: 'Sardor Usmonov', role: 'BARBER', phone: '+998905556677' },
  ];
  const shops: Shop[] = [{ id: 'sh-1', name: 'Usta Barbershop', city: 'Toshkent', address: 'Chilonzor 9-kvartal', ownerId: 'u-jasur', inviteCode: 'K7MP2QXR' }];
  const created = new Date(Date.now() - 120 * 864e5).toISOString();
  const barbers: Barber[] = [
    { id: 'b-jasur', userId: 'u-jasur', shopId: 'sh-1', displayName: 'Jasur Karimov', bio: 'Fade va klassik soch turmaklari, 8 yillik tajriba.', smsFallback: true, slotStepMin: 15, bufferMin: 0, createdAt: created, digestMin: 510, notifyNew: true, notifyCancel: true },
    { id: 'b-bekzod', userId: 'u-bekzod', shopId: 'sh-1', displayName: 'Bekzod Aliyev', bio: 'Soqol va ustara bilan ishlash.', smsFallback: true, slotStepMin: 15, bufferMin: 5, createdAt: created },
    { id: 'b-sardor', userId: 'u-sardor', shopId: 'sh-1', displayName: 'Sardor Usmonov', bio: 'Bolalar soch turmagi.', smsFallback: false, slotStepMin: 15, bufferMin: 0, createdAt: created },
  ];
  const svc = (barberId: string, list: [string, number, number][]): Service[] =>
    list.map(([name, durationMin, priceUzs], i) => ({ id: `s-${barberId}-${i}`, barberId, name, durationMin, priceUzs, active: true }));
  const services = [
    ...svc('b-jasur', [['Soch olish', 40, 70000], ['Soch + soqol', 60, 100000], ['Soqol', 20, 40000]]),
    ...svc('b-bekzod', [['Soch olish', 30, 50000], ['Soqol ustara bilan', 30, 45000]]),
    ...svc('b-sardor', [['Bolalar soch turmagi', 30, 35000], ['Soch olish', 40, 50000]]),
  ];
  const hours: Hours[] = [];
  for (const b of barbers) {
    for (let wd = 1; wd <= 7; wd++) {
      if (b.id === 'b-sardor' && wd === 7) continue;
      if (b.id === 'b-bekzod') {
        hours.push({ barberId: b.id, weekday: wd, startMin: 600, endMin: 780 }, { barberId: b.id, weekday: wd, startMin: 840, endMin: 1200 });
      } else hours.push({ barberId: b.id, weekday: wd, startMin: 540, endMin: 1140 });
    }
  }
  const names = ['Aziz', 'Bobur', 'Dilshod', 'Eldor', 'Farrux', "G'ayrat", 'Husan', 'Islom', 'Jahongir', 'Kamron', 'Lochin', 'Mirjalol', 'Nodir', 'Otabek', 'Sanjar', 'Temur', 'Ulugbek', 'Shoxrux', 'Javlon', 'Murod'];
  const surn = ['Rahimov', 'Tursunov', 'Qodirov', 'Sobirov', 'Ergashev', 'Yusupov', 'Nazarov', 'Karimov', 'Aliyev'];
  const customers: Customer[] = [];
  /** Regular clients come back on a rhythm (days); the rest drop in now and then. */
  const rhythm = new Map<string, { every: number; next: number; until: number }>();
  barbers.forEach((b, bi) => {
    for (let i = 0; i < 34; i++) {
      const n = names[(i + bi * 7) % names.length];
      const sname = surn[(i * 5 + bi) % surn.length];
      const id = `c-${b.id}-${i}`;
      customers.push({
        id, barberId: b.id, userId: null, name: `${n} ${sname}`,
        phone: i % 7 === 6 ? null : `+99890${String(1000000 + i * 7919 + bi * 104729).slice(0, 7)}`,
        notes: i === 1 ? "Yon tomonlari 2 mm, tepasi qaychida" : i === 4 ? "Kofe ichishni yaxshi ko'radi" : null,
        preferredStyle: i % 4 === 0 ? 'Fade 2' : i % 4 === 1 ? 'Klassik' : null,
        visitsCount: 0, lastVisitAt: null, createdAt: new Date(Date.now() - (80 + i * 3) * 864e5).toISOString(),
      });
      if (i % 4 !== 3) {
        const every = 7 + ((i * 5 + bi * 3) % 22);
        // Some have not come back lately: they show up under "due back".
        rhythm.set(id, { every, next: -78 + Math.floor(r() * every), until: i % 3 === 0 ? -(1 + Math.floor(r() * 6)) : 99 });
      }
    }
  });
  customers.push({ id: 'c-ali', barberId: 'b-jasur', userId: 'u-ali', name: 'Ali Valiyev', phone: '+998903334455', notes: null, preferredStyle: 'Fade 2', visitsCount: 0, lastVisitAt: null, createdAt: created });

  const bookings: Booking[] = [];
  const nowMin = minutesOf(new Date());
  const add = (barberId: string, customerId: string, serviceId: string, day: string, start: number, status: Status, source: Source) => {
    const s = services.find((x) => x.id === serviceId)!;
    bookings.push({ id: uid('bk'), barberId, customerId, serviceId, startsAt: localToIso(day, start), endsAt: localToIso(day, start + s.durationMin), status, source, priceUzs: s.priceUzs, notes: null, rating: null });
  };
  // 30 days of history plus the next 6 days, on each barber's working hours.
  for (let d = -78; d <= 6; d++) {
    const day = addDays(today, d);
    for (const b of barbers) {
      const ranges = hours.filter((h) => h.barberId === b.id && h.weekday === isoWeekday(day));
      const mine = customers.filter((c) => c.barberId === b.id && c.userId === null);
      const bs = services.filter((s) => s.barberId === b.id);
      for (const h of ranges) {
        let t = h.startMin + Math.floor(r() * 3) * 15;
        while (t < h.endMin) {
          const s = bs[Math.floor(r() * bs.length)];
          if (t + s.durationMin > h.endMin) break;
          const fill = d < 0 ? 0.72 : d === 0 ? 0.62 : Math.max(0.15, 0.55 - d * 0.08);
          if (r() < fill) {
            // A regular who is due (oldest first) takes the slot; otherwise someone occasional.
            const dueNow = mine.filter((x) => rhythm.has(x.id) && rhythm.get(x.id)!.next <= d && rhythm.get(x.id)!.until >= d && !bookings.some((bk) => bk.customerId === x.id && dateKeyOf(bk.startsAt) === day)).sort((x, y) => rhythm.get(x.id)!.next - rhythm.get(y.id)!.next);
            const occasional = mine.filter((x) => !rhythm.has(x.id));
            const c = dueNow[0] ?? occasional[Math.floor(r() * occasional.length)];
            const rh = rhythm.get(c.id);
            if (rh) rh.next = d + rh.every + Math.floor(r() * 3) - 1;
            const src: Source = r() < 0.5 ? 'ONLINE' : r() < 0.7 ? 'MANUAL' : 'WALK_IN';
            let st: Status = 'CONFIRMED';
            if (d < 0 || (d === 0 && t + s.durationMin <= nowMin)) st = r() < 0.06 ? 'NO_SHOW' : r() < 0.06 ? 'CANCELLED' : 'COMPLETED';
            else if (d === 0 && t <= nowMin) st = 'IN_PROGRESS';
            add(b.id, c.id, s.id, day, t, st, src);
            t += s.durationMin + b.bufferMin;
          } else t += 15 * (1 + Math.floor(r() * 3));
          t = Math.ceil(t / 15) * 15;
        }
      }
    }
  }
  // Ali: two past visits with Jasur, one rated.
  for (const [d, rate] of [[-24, 5], [-9, null]] as const) {
    const day = addDays(today, d);
    const s = services.find((x) => x.id === 's-b-jasur-0')!;
    const free = 600 + 60 * Math.abs(d % 5);
    for (const b of bookings) if (b.barberId === 'b-jasur' && dateKeyOf(b.startsAt) === day && minutesOf(b.startsAt) < free + 40 && minutesOf(b.endsAt) > free) b.status = 'CANCELLED';
    bookings.push({ id: uid('bk'), barberId: 'b-jasur', customerId: 'c-ali', serviceId: s.id, startsAt: localToIso(day, free), endsAt: localToIso(day, free + 40), status: 'COMPLETED', source: 'ONLINE', priceUzs: s.priceUzs, notes: null, rating: rate });
  }
  for (const c of customers) {
    const done = bookings.filter((b) => b.customerId === c.id && b.status === 'COMPLETED');
    c.visitsCount = done.length;
    c.lastVisitAt = done.map((b) => b.startsAt).sort().pop() ?? null;
  }
  const subs: Sub[] = [{ shopId: 'sh-1', trialEndsAt: new Date(Date.now() + 9 * 864e5).toISOString(), paidUntil: null }];
  return { v: 3, subs, payments: [], users, shops, barbers, services, hours, timeOff: [], customers, bookings, waitlist: [] };
}

/* ---------- persistence ---------- */
let db: Db | null = null;
function load(): Db {
  if (db) return db;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Db;
      if (parsed.v === 3) return (db = parsed);
    }
  } catch {
    /* storage unavailable: start fresh in memory */
  }
  db = seed();
  save();
  return db;
}
function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(db));
  } catch {
    /* ignore */
  }
}
/** Ends the demo shop's Pro plan so the no-Pro screens can be tried. */
export function demoExpirePro() {
  const d = load();
  const past = new Date(Date.now() - 864e5).toISOString();
  d.subs.forEach((s) => { s.trialEndsAt = past; s.paidUntil = null; });
  save();
}

export function resetDemo() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  db = null;
}

/* ---------- helpers ---------- */
class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string, public extra: Record<string, unknown> = {}) {
    super(message);
  }
}
const fail = (status: number, message: string, code?: string, extra?: Record<string, unknown>): never => {
  throw new HttpError(status, message, code, extra);
};
const BLOCKING: Status[] = ['PENDING', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED'];
const ratingOf = (d: Db, barberId: string) => {
  const r = d.bookings.filter((b) => b.barberId === barberId && b.rating != null).map((b) => b.rating!);
  return { ratingAvg: r.length ? (r.reduce((a, b) => a + b, 0) / r.length).toFixed(2) : null, ratingCount: r.length };
};
function normPhone(raw?: string | null): string | null {
  if (!raw?.trim()) return null;
  const d = digits(raw);
  const n = d.length === 9 ? `998${d}` : d;
  if (!/^998\d{9}$/.test(n)) fail(400, "Telefon raqami noto'g'ri. Masalan: +998 90 123 45 67");
  return `+${n}`;
}

function view(d: Db, b: Booking) {
  const s = d.services.find((x) => x.id === b.serviceId)!;
  const c = d.customers.find((x) => x.id === b.customerId)!;
  const br = d.barbers.find((x) => x.id === b.barberId)!;
  const shop = d.shops.find((x) => x.id === br.shopId);
  return {
    id: b.id, code: b.id.slice(-4).toUpperCase(), startsAt: b.startsAt, endsAt: b.endsAt, status: b.status, source: b.source,
    priceUzs: b.priceUzs, notes: b.notes, myRating: b.rating,
    service: { id: s.id, name: s.name, durationMin: s.durationMin },
    customer: { id: c.id, name: c.name, phone: c.phone },
    barber: { id: br.id, displayName: br.displayName, shop: shop ? { name: shop.name, address: shop.address } : null },
  };
}

function dayLoad(d: Db, barberId: string, dateKey: string, exclude?: string) {
  const working: Range[] = d.hours.filter((h) => h.barberId === barberId && h.weekday === isoWeekday(dateKey)).map((h) => ({ start: h.startMin, end: h.endMin }));
  const off = d.timeOff
    .filter((t) => t.barberId === barberId && dateKeyOf(t.startsAt) <= dateKey && dateKeyOf(t.endsAt) >= dateKey)
    .map((t) => ({ start: dateKeyOf(t.startsAt) < dateKey ? 0 : minutesOf(t.startsAt), end: dateKeyOf(t.endsAt) > dateKey ? 1440 : minutesOf(t.endsAt) }));
  const busy = [
    ...off,
    ...d.bookings
      .filter((b) => b.barberId === barberId && b.id !== exclude && BLOCKING.includes(b.status) && dateKeyOf(b.startsAt) === dateKey)
      .map((b) => ({ start: minutesOf(b.startsAt), end: minutesOf(b.endsAt) })),
  ];
  return { working, free: freeRanges(working, busy) };
}

function slots(d: Db, barberId: string, dateKey: string, serviceId: string, exclude?: string) {
  const today = dateKeyOf(new Date());
  if (dateKey < today) fail(400, "O'tgan kunga navbat olib bo'lmaydi");
  const br = d.barbers.find((b) => b.id === barberId) ?? fail(404, 'Sartarosh topilmadi');
  const s = d.services.find((x) => x.id === serviceId && x.barberId === barberId && x.active) ?? fail(404, 'Xizmat topilmadi');
  const earliest = dateKey === today ? minutesOf(new Date()) : 0;
  const step = br.slotStepMin;
  const out: number[] = [];
  for (const r of dayLoad(d, barberId, dateKey, exclude).free) {
    for (let t = Math.ceil(Math.max(r.start, earliest) / step) * step; t + s.durationMin <= r.end; t += step) {
      if (t + s.durationMin + br.bufferMin <= r.end || t + s.durationMin === r.end) out.push(t);
    }
  }
  return { date: dateKey, durationMin: s.durationMin, stepMin: step, slots: out.map((m) => ({ startMin: m, startsAt: localToIso(dateKey, m) })) };
}

function ensureFree(d: Db, barberId: string, startsAt: string, endsAt: string, exclude?: string) {
  const clash = d.bookings.find(
    (b) => b.barberId === barberId && b.id !== exclude && BLOCKING.includes(b.status) && b.startsAt < endsAt && b.endsAt > startsAt,
  );
  if (clash) {
    const k = dateKeyOf(startsAt);
    const dur = (Date.parse(endsAt) - Date.parse(startsAt)) / 60000;
    const want = minutesOf(startsAt);
    const fr = dayLoad(d, barberId, k, exclude).free.filter((r) => r.end - r.start >= dur);
    let best: number | null = null;
    for (const r of fr) {
      const cand = Math.min(Math.max(want, r.start), r.end - dur);
      if (best === null || Math.abs(cand - want) < Math.abs(best - want)) best = cand;
    }
    fail(409, "Bu vaqt band. Boshqa vaqtni tanlang.", 'SLOT_TAKEN', best != null ? { suggestedStartsAt: localToIso(k, Math.ceil(best / 5) * 5) } : {});
  }
}

function userOf(d: Db, token: string | null): User {
  return d.users.find((u) => u.id === token) ?? fail(401, 'Qayta kiring');
}
function sessionUser(u: User) {
  return { id: u.id, name: u.name, role: u.role, phone: u.phone, phoneVerified: !!u.phone };
}
function actingBarber(d: Db, u: User, as?: string | null): Barber {
  if (as) {
    const t = d.barbers.find((b) => b.id === as);
    const shop = t && d.shops.find((s) => s.id === t.shopId);
    if (t && t.userId === u.id) return t;
    if (t && shop?.ownerId === u.id) {
      assertPro(d, shop.id);
      return t;
    }
    fail(403, 'Bu usta sizning sartaroshxonangizda emas');
  }
  return d.barbers.find((b) => b.userId === u.id) ?? fail(403, 'Sartarosh profili topilmadi');
}
function canManage(d: Db, u: User, b: Booking) {
  const br = d.barbers.find((x) => x.id === b.barberId)!;
  const shop = d.shops.find((s) => s.id === br.shopId);
  return br.userId === u.id || shop?.ownerId === u.id;
}
function customerRow(d: Db, c: Customer) {
  return {
    id: c.id, name: c.name, phone: c.phone, notes: c.notes, preferredStyle: c.preferredStyle, visitsCount: c.visitsCount,
    lastVisitAt: c.lastVisitAt, reminderChannel: c.userId ? 'TELEGRAM' : c.phone ? 'SMS' : null,
    noShowCount: d.bookings.filter((b) => b.customerId === c.id && b.status === 'NO_SHOW').length,
  };
}
function barberSelf(d: Db, b: Barber) {
  return {
    id: b.id, displayName: b.displayName, bio: b.bio, smsFallback: b.smsFallback, slotStepMin: b.slotStepMin, bufferMin: b.bufferMin,
    services: d.services.filter((s) => s.barberId === b.id && s.active).sort((x, y) => x.name.localeCompare(y.name)),
    hours: d.hours.filter((h) => h.barberId === b.id).sort((x, y) => x.weekday - y.weekday || x.startMin - y.startMin).map(({ weekday, startMin, endMin }) => ({ weekday, startMin, endMin })),
    timeOff: d.timeOff.filter((t) => t.barberId === b.id && t.endsAt > new Date().toISOString()).map(({ id, startsAt, endsAt, reason }) => ({ id, startsAt, endsAt, reason })),
    digestMin: b.digestMin ?? null,
    notifyNew: b.notifyNew ?? true,
    notifyCancel: b.notifyCancel ?? true,
    telegramLinked: !!d.users.find((x) => x.id === b.userId)?.telegram,
  };
}

/* Same rules as the API (src/customers/habit.ts): median gap over three or more visit days. */
function habitOf(visits: { startsAt: string; serviceId: string; service: string }[], today: string) {
  const days = [...new Set(visits.map((v) => dateKeyOf(v.startsAt)))].sort();
  const diff = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
  let intervalDays: number | null = null;
  if (days.length >= 3) {
    const gaps = days.slice(1).map((x, i) => diff(days[i], x)).sort((a, b) => a - b);
    const mid = gaps.length >> 1;
    const med = gaps.length % 2 ? gaps[mid] : Math.round((gaps[mid - 1] + gaps[mid]) / 2);
    intervalDays = med >= 3 ? med : null;
  }
  const recent = [...visits].sort((a, b) => (a.startsAt < b.startsAt ? 1 : -1)).slice(0, 12);
  const counts = new Map<string, { serviceId: string; name: string; count: number; last: number }>();
  recent.forEach((v, i) => {
    const c = counts.get(v.serviceId) ?? { serviceId: v.serviceId, name: v.service, count: 0, last: i };
    c.count++;
    counts.set(v.serviceId, c);
  });
  const top = [...counts.values()].sort((a, b) => b.count - a.count || a.last - b.last)[0];
  const last = days[days.length - 1];
  const nextDueOn = intervalDays && last ? addDays(last, intervalDays) : null;
  return {
    intervalDays,
    favorite: top && top.count >= 2 ? { serviceId: top.serviceId, name: top.name, count: top.count } : null,
    nextDueOn,
    dueInDays: nextDueOn ? diff(today, nextDueOn) : null,
  };
}
const doneVisits = (d: Db, customerId: string) =>
  d.bookings
    .filter((x) => x.customerId === customerId && x.status === 'COMPLETED')
    .map((x) => ({ startsAt: x.startsAt, serviceId: x.serviceId, service: d.services.find((s) => s.id === x.serviceId)!.name }));

function weekView(d: Db, barberId: string, from: string) {
  const today = dateKeyOf(new Date());
  const nowMin = minutesOf(new Date());
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(from, i);
    const { working, free: free0 } = dayLoad(d, barberId, date);
    const off = d.timeOff
      .filter((x) => x.barberId === barberId && dateKeyOf(x.startsAt) <= date && dateKeyOf(x.endsAt) >= date)
      .map((x) => ({ start: dateKeyOf(x.startsAt) < date ? 0 : minutesOf(x.startsAt), end: dateKeyOf(x.endsAt) > date ? 1440 : minutesOf(x.endsAt) }));
    const mine = d.bookings.filter((x) => x.barberId === barberId && dateKeyOf(x.startsAt) === date && x.status !== 'CANCELLED');
    const live = mine.filter((x) => x.status !== 'NO_SHOW');
    let free = free0;
    if (date < today) free = [];
    else if (date === today) free = free.map((r) => ({ start: Math.max(r.start, nowMin), end: r.end })).filter((r) => r.end > r.start);
    return {
      date,
      working,
      off,
      bookings: mine.map((x) => ({ startMin: minutesOf(x.startsAt), endMin: minutesOf(x.endsAt), status: x.status })),
      count: live.length,
      incomeUzs: mine.filter((x) => x.status === 'COMPLETED').reduce((sum, x) => sum + x.priceUzs, 0),
      freeMin: free.reduce((sum, r) => sum + r.end - r.start, 0),
      gaps: free.filter((r) => r.end - r.start >= 20).length,
    };
  });
  return {
    from,
    to: addDays(from, 6),
    days,
    totals: {
      count: days.reduce((x, y) => x + y.count, 0),
      gaps: days.reduce((x, y) => x + y.gaps, 0),
      daysOff: days.filter((x) => x.working.length === 0).length,
      freeMin: days.reduce((x, y) => x + y.freeMin, 0),
    },
  };
}

/** The morning summary, worded like the server's (src/notifications/digest.ts). */
function digestText(d: Db, barberId: string, fromMin: number) {
  const k = dateKeyOf(new Date());
  const list = d.bookings
    .filter((x) => x.barberId === barberId && dateKeyOf(x.startsAt) === k && BLOCKING.includes(x.status) && minutesOf(x.startsAt) >= fromMin - 30)
    .sort((x, y) => (x.startsAt < y.startsAt ? -1 : 1));
  const hm2 = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const lines = [list.length ? t('Bugungi jadval · {n} navbat', { n: list.length }) : t("Bugun hali navbat yo'q")];
  for (const x of list.slice(0, 12)) {
    lines.push(`${hm2(minutesOf(x.startsAt))} ${d.customers.find((c) => c.id === x.customerId)!.name} — ${d.services.find((s) => s.id === x.serviceId)!.name}`);
  }
  if (list.length > 12) lines.push(t('… va yana {n} ta', { n: list.length - 12 }));
  const free = dayLoad(d, barberId, k).free.map((r) => ({ start: Math.max(r.start, fromMin), end: r.end })).filter((r) => r.end - r.start >= 20);
  if (free.length) lines.push('', t("Bo'sh: {times}", { times: free.slice(0, 8).map((r) => hm2(r.start)).join(', ') }));
  return lines.join('\n');
}
function shopView(d: Db, u: User) {
  const me = d.barbers.find((b) => b.userId === u.id);
  const shop = me && d.shops.find((s) => s.id === me.shopId);
  if (!me || !shop) return null;
  const owner = shop.ownerId === u.id;
  return {
    id: shop.id, name: shop.name, city: shop.city, address: shop.address, role: owner ? 'owner' : 'member',
    pro: (({ status, activeUntil, daysLeft }) => ({ status, activeUntil, daysLeft }))(proOf(d, shop.id)), inviteCode: owner ? shop.inviteCode : null,
    barbers: d.barbers.filter((b) => b.shopId === shop.id).map((b) => ({
      id: b.id, displayName: b.displayName, isMe: b.id === me.id, isOwner: b.userId === shop.ownerId, active: true,
      servicesCount: d.services.filter((s) => s.barberId === b.id && s.active).length, ...ratingOf(d, b.id),
    })),
  };
}
function ownedShop(d: Db, u: User): Shop {
  const me = d.barbers.find((b) => b.userId === u.id);
  const shop = me && d.shops.find((s) => s.id === me.shopId);
  if (!shop) fail(404, "Siz hali sartaroshxonaga a'zo emassiz");
  if (shop!.ownerId !== u.id) fail(403, 'Bu amal faqat sartaroshxona egasi uchun');
  return shop!;
}
function proOf(d: Db, shopId: string) {
  const s = d.subs.find((x) => x.shopId === shopId);
  const now = Date.now();
  const paid = s?.paidUntil && Date.parse(s.paidUntil) > now ? s.paidUntil : null;
  const trial = s?.trialEndsAt && Date.parse(s.trialEndsAt) > now ? s.trialEndsAt : null;
  const until = [paid, trial].filter(Boolean).sort().pop() ?? null;
  const status = !s ? 'NONE' : paid ? 'ACTIVE' : trial ? 'TRIALING' : 'EXPIRED';
  return { status, activeUntil: until, daysLeft: until ? Math.ceil((Date.parse(until) - now) / 864e5) : 0, sub: s };
}
function assertPro(d: Db, shopId: string, message = "Bu jamoa funksiyasi. Sartaroshxonaning Pro obunasini faollashtiring.") {
  const st = proOf(d, shopId).status;
  if (st !== 'ACTIVE' && st !== 'TRIALING') fail(402, message, 'PRO_REQUIRED');
}
function startTrial(d: Db, shopId: string) {
  if (!d.subs.some((s) => s.shopId === shopId)) d.subs.push({ shopId, trialEndsAt: new Date(Date.now() + 14 * 864e5).toISOString(), paidUntil: null });
}
const PRICE = 59000;
const DISC: Record<number, number> = { 1: 0, 3: 0, 6: 10, 12: 20 };
function quoteOf(barbers: number, months: number) {
  const seats = Math.max(2, barbers);
  const amountUzs = Math.round((PRICE * seats * months * (100 - DISC[months])) / 100 / 100) * 100;
  return { months, seats, discountPct: DISC[months], amountUzs, monthlyUzs: Math.round(amountUzs / months / 100) * 100 };
}

const newCode = () => Array.from({ length: 8 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 31)]).join('');

/* ---------- router ---------- */
type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function route(d: Db, method: string, path: string, q: URLSearchParams, body: Body, token: string | null): unknown {
  const m = (re: RegExp) => path.match(re);
  let mm: RegExpMatchArray | null;

  if (method === 'POST' && path === '/auth/dev') {
    const want = body.role === 'CLIENT' ? DEMO_USERS.client : body.role === 'MEMBER' ? DEMO_USERS.barber : DEMO_USERS.owner;
    const u = d.users.find((x) => x.id === want)!;
    return { token: u.id, user: sessionUser(u) };
  }
  if (method === 'POST' && path === '/auth/telegram') fail(400, 'Demo rejimida Telegram orqali kirish yo\'q');
  if (method === 'GET' && path === '/auth/methods') return { telegram: false, sms: true };

  /* ----- SMS sign-in (demo: the code is always 123456, nothing is sent) ----- */
  const session = (u: User, isNew?: boolean) => ({ token: u.id, refreshToken: `demo-rt-${u.id}`, user: sessionUser(u), ...(isNew !== undefined ? { isNew } : {}) });
  if (method === 'POST' && path === '/auth/otp/send') {
    const phone = normPhone(body.phone) ?? fail(400, "Telefon raqami noto'g'ri. Masalan: +998 90 123 45 67");
    const known = d.users.find((x) => x.phone === phone && x.name !== 'Mijoz');
    if (body.purpose === 'login' && !known) fail(404, "Bu raqam hali ro'yxatdan o'tmagan. Ro'yxatdan o'ting.", 'NOT_REGISTERED');
    if (body.purpose === 'register' && known) fail(409, "Bu raqam allaqachon ro'yxatdan o'tgan. Kirish orqali kiring.", 'ALREADY_REGISTERED');
    return { sent: true, retryAfterSec: 30, devCode: '123456' };
  }
  if (method === 'POST' && path === '/auth/otp/verify') {
    const phone = normPhone(body.phone) ?? fail(400, "Telefon raqami noto'g'ri");
    if (body.code !== '123456') fail(400, "Kod noto'g'ri yoki muddati tugagan", 'OTP_INVALID');
    let u = d.users.find((x) => x.phone === phone);
    let created = !u || u.name === 'Mijoz';
    if (!u) {
      u = { id: uid('u'), name: 'Mijoz', role: 'CLIENT', phone };
      d.users.push(u);
    }
    if (created && typeof body.name === 'string' && body.name.trim().length >= 2) {
      u.name = body.name.trim();
      created = false;
    }
    d.customers.forEach((c) => { if (c.phone === phone && !c.userId) c.userId = u!.id; });
    return session(u, created);
  }
  if (method === 'POST' && path === '/auth/refresh') {
    const id = String(body.refreshToken ?? '').replace(/^demo-rt-/, '');
    const u = d.users.find((x) => x.id === id) ?? fail(401, 'Sessiya tugagan. Qayta kiring.', 'SESSION_INVALID');
    return session(u);
  }
  if (method === 'POST' && path === '/auth/logout') return undefined;

  const u = userOf(d, token);
  if (method === 'PATCH' && path === '/me') { u.name = String(body.name ?? u.name).trim(); }
  const meView = () => ({ ...sessionUser(u), barberId: d.barbers.find((b) => b.userId === u.id)?.id ?? null, telegramLinked: !!u.telegram });
  if ((method === 'GET' || method === 'PATCH') && path === '/me') return meView();
  // Demo: there is no bot, so linking succeeds at once.
  if (method === 'POST' && path === '/me/telegram-link') { u.telegram = true; return { url: null, linked: true }; }
  if (method === 'DELETE' && path === '/me/telegram') { u.telegram = false; return meView(); }
  if (method === 'DELETE' && path === '/me') {
    const owned = d.shops.filter((x) => x.ownerId === u.id).map((x) => x.id);
    if (d.barbers.some((b) => b.shopId && owned.includes(b.shopId) && b.userId !== u.id))
      fail(409, "Jamoangizda boshqa ustalar bor. Avval ularni jamoadan chiqaring, keyin hisobni o'chiring.", 'SHOP_HAS_TEAM');
    const mine = d.barbers.find((b) => b.userId === u.id)?.id;
    d.shops = d.shops.filter((x) => !owned.includes(x.id));
    d.subs = d.subs.filter((x) => !owned.includes(x.shopId));
    if (mine) {
      d.bookings = d.bookings.filter((x) => x.barberId !== mine);
      d.customers = d.customers.filter((x) => x.barberId !== mine);
      d.barbers = d.barbers.filter((x) => x.id !== mine);
    }
    d.customers.forEach((c) => { if (c.userId === u.id) c.userId = null; });
    d.waitlist = d.waitlist.filter((w) => w.userId !== u.id);
    d.users = d.users.filter((x) => x.id !== u.id);
    save();
    return undefined;
  }

  /* ----- public barbers ----- */
  if (method === 'GET' && path === '/barbers') {
    const term = (q.get('q') ?? '').toLowerCase();
    return d.barbers
      .filter((b) => !term || b.displayName.toLowerCase().includes(term) || d.shops.find((s) => s.id === b.shopId)?.name.toLowerCase().includes(term))
      .map((b) => {
        const shop = d.shops.find((s) => s.id === b.shopId);
        const prices = d.services.filter((s) => s.barberId === b.id && s.active).map((s) => s.priceUzs);
        return { id: b.id, displayName: b.displayName, bio: b.bio, avatarUrl: null, ...ratingOf(d, b.id), shop: shop ? { name: shop.name, city: shop.city, address: shop.address } : null, minPriceUzs: prices.length ? Math.min(...prices) : null };
      })
      .sort((a, b) => Number(b.ratingAvg ?? 0) - Number(a.ratingAvg ?? 0));
  }
  if (method === 'POST' && path === '/barbers/register') {
    if (d.barbers.some((b) => b.userId === u.id)) fail(409, 'Siz allaqachon sartaroshsiz', 'ALREADY_BARBER');
    let shopId: string | null = null;
    if (body.shopName) {
      shopId = uid('sh');
      d.shops.push({ id: shopId, name: body.shopName, city: body.city ?? 'Toshkent', address: null, ownerId: u.id, inviteCode: newCode() });
      startTrial(d, shopId);
    }
    const id = uid('b');
    d.barbers.push({ id, userId: u.id, shopId, displayName: body.displayName, bio: null, smsFallback: true, slotStepMin: 15, bufferMin: 0, createdAt: new Date().toISOString() });
    for (let wd = 1; wd <= 6; wd++) d.hours.push({ barberId: id, weekday: wd, startMin: 540, endMin: 1080 });
    u.role = 'BARBER';
    return { token: u.id, user: sessionUser(u) };
  }
  if ((mm = m(/^\/barbers\/([^/]+)\/slots$/)) && method === 'GET') return slots(d, mm[1], q.get('date')!, q.get('serviceId')!);
  if ((mm = m(/^\/barbers\/([^/]+)$/)) && method === 'GET') {
    const b = d.barbers.find((x) => x.id === mm![1]) ?? fail(404, 'Sartarosh topilmadi');
    const shop = d.shops.find((s) => s.id === b.shopId);
    const self = barberSelf(d, b);
    return { id: b.id, displayName: b.displayName, bio: b.bio, avatarUrl: null, ...ratingOf(d, b.id), shop: shop ? { name: shop.name, city: shop.city, address: shop.address } : null, services: [...self.services].sort((x, y) => x.priceUzs - y.priceUzs), hours: self.hours };
  }

  /* ----- client bookings ----- */
  if (method === 'POST' && path === '/bookings') {
    if (!u.phone) fail(403, 'Avval telefon raqamingizni tasdiqlang', 'PHONE_REQUIRED');
    const k = dateKeyOf(body.startsAt);
    const offered = slots(d, body.barberId, k, body.serviceId);
    if (!offered.slots.some((s) => s.startMin === minutesOf(body.startsAt))) fail(409, "Bu vaqt endi bo'sh emas. Boshqa vaqtni tanlang.", 'SLOT_UNAVAILABLE');
    const s = d.services.find((x) => x.id === body.serviceId)!;
    let c = d.customers.find((x) => x.barberId === body.barberId && (x.userId === u.id || (u.phone && x.phone === u.phone)));
    if (!c) {
      c = { id: uid('c'), barberId: body.barberId, userId: u.id, name: u.name, phone: u.phone, notes: null, preferredStyle: null, visitsCount: 0, lastVisitAt: null, createdAt: new Date().toISOString() };
      d.customers.push(c);
    } else c.userId = u.id;
    const b: Booking = { id: uid('bk'), barberId: body.barberId, customerId: c.id, serviceId: s.id, startsAt: body.startsAt, endsAt: new Date(Date.parse(body.startsAt) + s.durationMin * 60000).toISOString(), status: 'CONFIRMED', source: 'ONLINE', priceUzs: s.priceUzs, notes: null, rating: null };
    d.bookings.push(b);
    d.waitlist.forEach((w) => { if (w.userId === u.id && w.barberId === b.barberId && w.dateKey === k && w.status === 'ACTIVE') w.status = 'BOOKED'; });
    return view(d, b);
  }
  if (method === 'GET' && path === '/bookings/me') {
    const mine = new Set(d.customers.filter((c) => c.userId === u.id).map((c) => c.id));
    return d.bookings.filter((b) => mine.has(b.customerId)).sort((a, b) => (a.startsAt < b.startsAt ? 1 : -1)).slice(0, 50).map((b) => view(d, b));
  }
  if ((mm = m(/^\/bookings\/([^/]+)\/(cancel|reschedule|review|status)$/))) {
    const b = d.bookings.find((x) => x.id === mm![1]) ?? fail(404, 'Navbat topilmadi');
    const own = d.customers.find((c) => c.id === b.customerId)?.userId === u.id;
    const action = mm[2];
    if (action === 'cancel') {
      if (!own && !canManage(d, u, b)) fail(403, "Bu navbatga ruxsat yo'q");
      if (b.status !== 'CONFIRMED' && b.status !== 'PENDING') fail(400, "Bu navbatni bekor qilib bo'lmaydi");
      b.status = 'CANCELLED';
      return view(d, b);
    }
    if (action === 'reschedule') {
      if (!own) fail(404, 'Navbat topilmadi');
      const k = dateKeyOf(body.startsAt);
      if (!slots(d, b.barberId, k, b.serviceId, b.id).slots.some((s) => s.startMin === minutesOf(body.startsAt))) fail(409, "Bu vaqt endi bo'sh emas. Boshqa vaqtni tanlang.", 'SLOT_UNAVAILABLE');
      const dur = Date.parse(b.endsAt) - Date.parse(b.startsAt);
      b.startsAt = body.startsAt;
      b.endsAt = new Date(Date.parse(body.startsAt) + dur).toISOString();
      return view(d, b);
    }
    if (action === 'review') {
      if (!own) fail(404, 'Navbat topilmadi');
      if (b.status !== 'COMPLETED') fail(400, 'Faqat tugagan navbatni baholash mumkin');
      if (b.rating != null) fail(409, 'Siz bu navbatni allaqachon baholagansiz', 'ALREADY_REVIEWED');
      b.rating = Math.max(1, Math.min(5, Number(body.rating)));
      return view(d, b);
    }
    // status
    if (!canManage(d, u, b)) fail(404, 'Navbat topilmadi');
    const next = body.status as Status;
    if (next === 'CANCELLED') return route(d, 'POST', `/bookings/${b.id}/cancel`, q, {}, token);
    const allowed: Record<Status, Status[]> = { PENDING: ['CONFIRMED', 'IN_PROGRESS', 'NO_SHOW'], CONFIRMED: ['IN_PROGRESS', 'NO_SHOW', 'COMPLETED'], IN_PROGRESS: ['COMPLETED'], NO_SHOW: ['CONFIRMED'], COMPLETED: [], CANCELLED: [] };
    if (!allowed[b.status].includes(next)) fail(400, `${b.status} holatidan ${next} holatiga o'tib bo'lmaydi`);
    if (next === 'CONFIRMED') ensureFree(d, b.barberId, b.startsAt, b.endsAt, b.id);
    b.status = next;
    if (next === 'COMPLETED') {
      const c = d.customers.find((x) => x.id === b.customerId)!;
      c.visitsCount += 1;
      c.lastVisitAt = new Date().toISOString();
    }
    return view(d, b);
  }

  /* ----- waitlist ----- */
  if (method === 'POST' && path === '/waitlist') {
    const s = d.services.find((x) => x.id === body.serviceId && x.barberId === body.barberId) ?? fail(404, 'Xizmat topilmadi');
    const fromMin = body.fromMin ?? 0;
    const toMin = body.toMin ?? 1440;
    let w = d.waitlist.find((x) => x.userId === u.id && x.barberId === body.barberId && x.dateKey === body.date && x.status === 'ACTIVE');
    if (w) Object.assign(w, { serviceId: s.id, fromMin, toMin });
    else {
      if (d.waitlist.filter((x) => x.userId === u.id && x.status === 'ACTIVE').length >= 3) fail(400, "Bir vaqtda 3 tadan ortiq kutish ro'yxatida turib bo'lmaydi");
      w = { id: uid('w'), barberId: body.barberId, userId: u.id, serviceId: s.id, dateKey: body.date, fromMin, toMin, status: 'ACTIVE', createdAt: new Date().toISOString() };
      d.waitlist.push(w);
    }
    return waitView(d, w);
  }
  if (method === 'GET' && path === '/waitlist/me') {
    const today = dateKeyOf(new Date());
    return d.waitlist.filter((w) => w.userId === u.id && w.status === 'ACTIVE' && w.dateKey >= today).map((w) => waitView(d, w));
  }
  if ((mm = m(/^\/waitlist\/([^/]+)$/)) && method === 'DELETE') {
    const w = d.waitlist.find((x) => x.id === mm![1] && x.userId === u.id) ?? fail(404, 'Topilmadi');
    w.status = 'CANCELLED';
    return undefined;
  }

  /* ----- shop ----- */
  if (path.startsWith('/me/shop')) return shopRoute(d, u, method, path, q, body);

  /* ----- barber side ----- */
  if (path.startsWith('/me/barber')) return barberRoute(d, u, method, path, q, body);

  return fail(404, "Demo: bu manzil yo'q");
}

function waitView(d: Db, w: Wait) {
  const b = d.barbers.find((x) => x.id === w.barberId)!;
  const s = d.services.find((x) => x.id === w.serviceId)!;
  return { id: w.id, date: w.dateKey, fromMin: w.fromMin, toMin: w.toMin, notifiedAt: null, barber: { id: b.id, displayName: b.displayName }, service: { id: s.id, name: s.name, durationMin: s.durationMin } };
}

function barberRoute(d: Db, u: User, method: string, path: string, q: URLSearchParams, body: Body): unknown {
  const as = q.get('barberId');
  let mm: RegExpMatchArray | null;
  if (path === '/me/barber' && method === 'GET') return barberSelf(d, actingBarber(d, u, as));
  const b = actingBarber(d, u, as);
  if (path === '/me/barber' && method === 'PATCH') {
    Object.assign(b, body);
    return barberSelf(d, b);
  }
  if (path === '/me/barber/working-hours' && method === 'PUT') {
    for (const day of body.days as { weekday: number; ranges: { startMin: number; endMin: number }[] }[]) {
      d.hours = d.hours.filter((h) => !(h.barberId === b.id && h.weekday === day.weekday));
      for (const r of day.ranges) {
        if (r.endMin <= r.startMin) fail(400, "Tugash vaqti boshlanishidan keyin bo'lishi kerak");
        d.hours.push({ barberId: b.id, weekday: day.weekday, ...r });
      }
    }
    const now = new Date().toISOString();
    const outsideHours = d.bookings
      .filter((x) => x.barberId === b.id && x.startsAt >= now && (x.status === 'CONFIRMED' || x.status === 'PENDING'))
      .filter((x) => {
        const k = dateKeyOf(x.startsAt);
        return !d.hours.some((h) => h.barberId === b.id && h.weekday === isoWeekday(k) && h.startMin <= minutesOf(x.startsAt) && minutesOf(x.endsAt) <= h.endMin);
      })
      .slice(0, 20)
      .map((x) => ({ id: x.id, startsAt: x.startsAt, customer: d.customers.find((c) => c.id === x.customerId)!.name }));
    return { ...barberSelf(d, b), outsideHours };
  }
  if (path === '/me/barber/time-off' && method === 'POST') {
    const clash = d.bookings.filter((x) => x.barberId === b.id && (x.status === 'CONFIRMED' || x.status === 'PENDING' || x.status === 'IN_PROGRESS') && x.startsAt < body.endsAt && x.endsAt > body.startsAt);
    if (clash.length) fail(409, "Bu vaqtda navbatlar bor. Avval ularni ko'chiring yoki bekor qiling.", 'HAS_BOOKINGS', { bookings: clash.map((x) => ({ id: x.id, startsAt: x.startsAt, customer: d.customers.find((c) => c.id === x.customerId)!.name })) });
    const t: TimeOff = { id: uid('t'), barberId: b.id, startsAt: body.startsAt, endsAt: body.endsAt, reason: body.reason ?? null };
    d.timeOff.push(t);
    return { id: t.id, startsAt: t.startsAt, endsAt: t.endsAt, reason: t.reason };
  }
  if ((mm = path.match(/^\/me\/barber\/time-off\/([^/]+)$/)) && method === 'DELETE') {
    d.timeOff = d.timeOff.filter((t) => !(t.id === mm![1] && t.barberId === b.id));
    return undefined;
  }
  if (path === '/me/barber/services' && method === 'POST') {
    const s: Service = { id: uid('s'), barberId: b.id, name: body.name, durationMin: body.durationMin, priceUzs: body.priceUzs, active: true };
    d.services.push(s);
    return s;
  }
  if ((mm = path.match(/^\/me\/barber\/services\/([^/]+)$/)) && method === 'DELETE') {
    const s = d.services.find((x) => x.id === mm![1] && x.barberId === b.id);
    if (s) s.active = false;
    return undefined;
  }
  if (path === '/me/barber/bookings' && method === 'GET') {
    const k = q.get('date')!;
    const rows = d.bookings.filter((x) => x.barberId === b.id && x.status !== 'CANCELLED' && dateKeyOf(x.startsAt) === k).sort((x, y) => (x.startsAt < y.startsAt ? -1 : 1));
    const live = rows.filter((x) => x.status !== 'NO_SHOW');
    return { date: k, bookings: rows.map((x) => view(d, x)), summary: { count: live.length, incomeUzs: live.reduce((s, x) => s + x.priceUzs, 0), waiting: d.waitlist.filter((w) => w.barberId === b.id && w.dateKey === k && w.status === 'ACTIVE').length } };
  }
  if ((path === '/me/barber/bookings' || path === '/me/barber/walk-in') && method === 'POST') {
    const walk = path.endsWith('walk-in');
    const s = d.services.find((x) => x.id === body.serviceId && x.barberId === b.id && x.active) ?? fail(404, 'Xizmat topilmadi');
    const phone = normPhone(body.phone);
    let startsAt: string = body.startsAt;
    if (walk) {
      const k = dateKeyOf(new Date());
      const now = Math.ceil(minutesOf(new Date()) / 5) * 5;
      const r = dayLoad(d, b.id, k).free.map((x) => ({ start: Math.max(x.start, now), end: x.end })).find((x) => x.end - x.start >= s.durationMin);
      if (!r) fail(409, "Bugun bo'sh vaqt qolmagan", 'NO_FREE_SLOT');
      startsAt = localToIso(k, r!.start);
    }
    const endsAt = new Date(Date.parse(startsAt) + s.durationMin * 60000).toISOString();
    if (dateKeyOf(startsAt) < dateKeyOf(new Date())) fail(400, "O'tgan kunga navbat qo'shib bo'lmaydi");
    ensureFree(d, b.id, startsAt, endsAt);
    let c = phone ? d.customers.find((x) => x.barberId === b.id && x.phone === phone) : undefined;
    if (!c) {
      c = { id: uid('c'), barberId: b.id, userId: null, name: (body.customerName || 'Ismsiz mijoz').trim(), phone, notes: null, preferredStyle: null, visitsCount: 0, lastVisitAt: null, createdAt: new Date().toISOString() };
      d.customers.push(c);
    }
    const bk: Booking = { id: uid('bk'), barberId: b.id, customerId: c.id, serviceId: s.id, startsAt, endsAt, status: 'CONFIRMED', source: walk ? 'WALK_IN' : body.source, priceUzs: s.priceUzs, notes: body.notes ?? null, rating: null };
    d.bookings.push(bk);
    return view(d, bk);
  }
  if (path === '/me/barber/week' && method === 'GET') return weekView(d, b.id, q.get('from') || dateKeyOf(new Date()));
  if (path === '/me/barber/digest' && method === 'GET') {
    const self = barberSelf(d, b);
    const nowMin = minutesOf(new Date());
    return { text: digestText(d, b.id, self.digestMin != null ? Math.min(self.digestMin, nowMin) : nowMin), linked: self.telegramLinked, digestMin: self.digestMin, notifyNew: self.notifyNew, notifyCancel: self.notifyCancel };
  }
  if (path === '/me/barber/digest/test' && method === 'POST') {
    if (!d.users.find((x) => x.id === b.userId)?.telegram) fail(400, "Avval Telegram'ni ulang");
    return { sent: true };
  }
  if (path === '/me/barber/customers/due' && method === 'GET') {
    const today = dateKeyOf(new Date());
    const nowIso = new Date().toISOString();
    return d.customers
      .filter((c) => c.barberId === b.id)
      .map((c) => ({ c, habit: habitOf(doneVisits(d, c.id), today) }))
      .filter(({ c, habit }) => habit.dueInDays != null && habit.dueInDays <= 3 && habit.dueInDays >= -Math.max(30, 2 * (habit.intervalDays ?? 0))
        && !d.bookings.some((x) => x.customerId === c.id && (x.status === 'CONFIRMED' || x.status === 'PENDING') && x.startsAt >= nowIso))
      .sort((x, y) => x.habit.dueInDays! - y.habit.dueInDays!)
      .slice(0, 30)
      .map(({ c, habit }) => ({ id: c.id, name: c.name, phone: c.phone, telegram: !!c.userId, lastVisitAt: c.lastVisitAt, visitsCount: c.visitsCount, habit, suggestOn: habit.nextDueOn && habit.nextDueOn > today ? habit.nextDueOn : today }));
  }
  if (path === '/me/barber/customers' && method === 'GET') {
    const term = (q.get('q') ?? '').trim().toLowerCase();
    const dg = digits(term);
    return d.customers
      .filter((c) => c.barberId === b.id && (!term || c.name.toLowerCase().includes(term) || (dg.length >= 3 && (c.phone ?? '').includes(dg))))
      .sort((x, y) => y.visitsCount - x.visitsCount || x.name.localeCompare(y.name))
      .slice(0, 100)
      .map((c) => customerRow(d, c));
  }
  if ((mm = path.match(/^\/me\/barber\/customers\/([^/]+)$/))) {
    const c = d.customers.find((x) => x.id === mm![1] && x.barberId === b.id) ?? fail(404, 'Mijoz topilmadi');
    if (method === 'PATCH') Object.assign(c, Object.fromEntries(Object.entries(body).filter(([k]) => ['name', 'notes', 'preferredStyle'].includes(k))));
    const history = d.bookings
      .filter((x) => x.customerId === c.id && x.status === 'COMPLETED')
      .sort((x, y) => (x.startsAt < y.startsAt ? 1 : -1))
      .slice(0, 5)
      .map((x) => ({ id: x.id, startsAt: x.startsAt, service: d.services.find((s) => s.id === x.serviceId)!.name, serviceId: x.serviceId }));
    const visits = d.bookings
      .filter((x) => x.customerId === c.id && x.status !== 'CANCELLED')
      .sort((x, y) => (x.startsAt < y.startsAt ? 1 : -1))
      .slice(0, 12)
      .map((x) => ({ id: x.id, startsAt: x.startsAt, status: x.status, source: x.source, service: d.services.find((s) => s.id === x.serviceId)!.name, serviceId: x.serviceId }));
    return { ...customerRow(d, c), telegram: !!c.userId, habit: habitOf(doneVisits(d, c.id), dateKeyOf(new Date())), history, visits };
  }
  return fail(404, "Demo: bu manzil yo'q");
}

function shopRoute(d: Db, u: User, method: string, path: string, q: URLSearchParams, body: Body): unknown {
  const me = d.barbers.find((b) => b.userId === u.id) ?? fail(403, 'Sartarosh profili topilmadi');
  if (path === '/me/shop' && method === 'GET') return shopView(d, u);
  if (path === '/me/shop' && method === 'POST') {
    if (me.shopId) fail(409, "Siz allaqachon sartaroshxonaga a'zosiz", 'ALREADY_IN_SHOP');
    const id = uid('sh');
    d.shops.push({ id, name: body.name, city: body.city ?? 'Toshkent', address: body.address ?? null, ownerId: u.id, inviteCode: newCode() });
    startTrial(d, id);
    me.shopId = id;
    return shopView(d, u);
  }
  if (path === '/me/shop/join' && method === 'POST') {
    if (me.shopId) fail(409, 'Avval hozirgi sartaroshxonadan chiqing', 'ALREADY_IN_SHOP');
    const shop = d.shops.find((s) => s.inviteCode === String(body.code).toUpperCase()) ?? fail(404, "Kod noto'g'ri yoki eskirgan. Egasidan yangi kod so'rang.", 'BAD_CODE');
    assertPro(d, shop.id, "Bu sartaroshxonaning Pro obunasi tugagan. Egasidan obunani yangilashni so'rang.");
    me.shopId = shop.id;
    return shopView(d, u);
  }
  if (path === '/me/shop/leave' && method === 'POST') {
    const shop = d.shops.find((s) => s.id === me.shopId) ?? fail(404, "Siz sartaroshxonaga a'zo emassiz");
    if (shop.ownerId === u.id && d.barbers.some((b) => b.shopId === shop.id && b.id !== me.id)) fail(400, 'Egasi jamoada boshqa ustalar bor ekan chiqa olmaydi. Avval ularni chiqaring.');
    me.shopId = null;
    return undefined;
  }
  if (path === '/me/shop/subscription' && method === 'GET') {
    const mine = d.shops.find((s) => s.id === me.shopId) ?? fail(404, "Siz hali sartaroshxonaga a'zo emassiz");
    const p = proOf(d, mine.id);
    const owner = mine.ownerId === u.id;
    const barbers = d.barbers.filter((b) => b.shopId === mine.id).length;
    return {
      status: p.status, activeUntil: p.activeUntil, daysLeft: p.daysLeft, trialEndsAt: p.sub?.trialEndsAt ?? null, paidUntil: p.sub?.paidUntil ?? null, isOwner: owner,
      ...(owner ? { barbers, pricePerSeatUzs: PRICE } : {}),
      options: owner ? [1, 3, 6, 12].map((m) => quoteOf(barbers, m)) : [],
      payments: owner ? d.payments.filter((x) => x.shopId === mine.id).slice().reverse().map((x) => ({ ...x, provider: (x as { provider?: string }).provider ?? 'PAYME' })) : [],
      paymentsEnabled: owner,
      providers: owner ? ['PAYME', 'CLICK'] : [],
    };
  }
  const shop = ownedShop(d, u);
  if (path === '/me/shop/subscription/checkout' && method === 'POST') {
    // Demo: the payment succeeds at once. The real server returns a Payme checkout link.
    const q = quoteOf(d.barbers.filter((b) => b.shopId === shop.id).length, Number(body.months));
    let sub = d.subs.find((s) => s.shopId === shop.id);
    if (!sub) d.subs.push((sub = { shopId: shop.id, trialEndsAt: null, paidUntil: null }));
    const start = Math.max(Date.now(), sub.paidUntil ? Date.parse(sub.paidUntil) : 0, sub.trialEndsAt ? Date.parse(sub.trialEndsAt) : 0);
    sub.paidUntil = new Date(start + q.months * 30 * 864e5).toISOString();
    const pay = { id: uid('pay'), shopId: shop.id, months: q.months, seats: q.seats, amountUzs: q.amountUzs, paidAt: new Date().toISOString(), provider: body.provider === 'CLICK' ? 'CLICK' : 'PAYME' };
    d.payments.push(pay);
    return { paymentId: pay.id, amountUzs: q.amountUzs, months: q.months, seats: q.seats, checkoutUrl: null, paid: true };
  }
  if (path.startsWith('/me/shop/subscription/payments/') && method === 'GET') {
    const pay = d.payments.find((x) => x.id === path.split('/').pop()) ?? fail(404, 'Topilmadi');
    return { id: pay.id, status: 'PAID', months: pay.months, amountUzs: pay.amountUzs, paidAt: pay.paidAt };
  }
  if (path === '/me/shop' && method === 'PATCH') {
    Object.assign(shop, body);
    return shopView(d, u);
  }
  if (path === '/me/shop/invite' && method === 'POST') {
    assertPro(d, shop.id, 'Ustalarni taklif qilish Pro obunada ishlaydi. Obunani yangilang.');
    shop.inviteCode = newCode();
    return shopView(d, u);
  }
  const rm = path.match(/^\/me\/shop\/barbers\/([^/]+)$/);
  if (rm && method === 'DELETE') {
    const b = d.barbers.find((x) => x.id === rm[1] && x.shopId === shop.id) ?? fail(404, 'Usta topilmadi');
    if (b.userId === shop.ownerId) fail(400, "O'zingizni chiqara olmaysiz");
    b.shopId = null;
    return undefined;
  }
  if (path === '/me/shop/day' && method === 'GET') {
    assertPro(d, shop.id);
    const k = q.get('date')!;
    const isToday = k === dateKeyOf(new Date());
    const nowMin = isToday ? minutesOf(new Date()) : 0;
    const rows = d.barbers.filter((b) => b.shopId === shop.id).map((b) => {
      const load = dayLoad(d, b.id, k);
      const freeMin = load.free.map((r) => ({ start: Math.max(r.start, nowMin), end: r.end })).filter((r) => r.end > r.start).reduce((s, r) => s + r.end - r.start, 0);
      const bks = d.bookings.filter((x) => x.barberId === b.id && x.status !== 'CANCELLED' && dateKeyOf(x.startsAt) === k).sort((x, y) => (x.startsAt < y.startsAt ? -1 : 1));
      const live = bks.filter((x) => x.status !== 'NO_SHOW');
      return {
        barber: { id: b.id, displayName: b.displayName }, working: load.working, freeMin,
        summary: { count: live.length, done: live.filter((x) => x.status === 'COMPLETED').length, noShow: bks.length - live.length, incomeUzs: live.reduce((s, x) => s + x.priceUzs, 0) },
        bookings: bks.map((x) => ({ id: x.id, startMin: minutesOf(x.startsAt), endMin: minutesOf(x.endsAt), status: x.status, source: x.source, customer: d.customers.find((c) => c.id === x.customerId)!.name, service: d.services.find((s) => s.id === x.serviceId)!.name })),
      };
    });
    return { date: k, totals: { count: rows.reduce((s, r) => s + r.summary.count, 0), incomeUzs: rows.reduce((s, r) => s + r.summary.incomeUzs, 0), freeMin: rows.reduce((s, r) => s + r.freeMin, 0) }, barbers: rows };
  }
  if (path === '/me/shop/stats' && method === 'GET') {
    assertPro(d, shop.id);
    const from = q.get('from')!;
    const to = q.get('to')!;
    const inRange = (iso: string) => { const k = dateKeyOf(iso); return k >= from && k <= to; };
    const rows = d.barbers.filter((b) => b.shopId === shop.id).map((b) => {
      const bks = d.bookings.filter((x) => x.barberId === b.id && inRange(x.startsAt));
      const done = bks.filter((x) => x.status === 'COMPLETED');
      const booked = bks.filter((x) => x.status !== 'CANCELLED');
      return {
        barber: { id: b.id, displayName: b.displayName, ...ratingOf(d, b.id) },
        completed: done.length, incomeUzs: done.reduce((s, x) => s + x.priceUzs, 0), noShow: bks.filter((x) => x.status === 'NO_SHOW').length,
        cancelled: bks.length - booked.length, booked: booked.length, onlineShare: booked.length ? booked.filter((x) => x.source === 'ONLINE').length / booked.length : 0,
        newCustomers: d.customers.filter((c) => c.barberId === b.id && inRange(c.createdAt)).length,
      };
    });
    const sum = (k: 'completed' | 'incomeUzs' | 'noShow' | 'cancelled' | 'booked' | 'newCustomers') => rows.reduce((s, r) => s + r[k], 0);
    return { from, to, totals: { completed: sum('completed'), incomeUzs: sum('incomeUzs'), noShow: sum('noShow'), cancelled: sum('cancelled'), booked: sum('booked'), newCustomers: sum('newCustomers'), avgTicketUzs: sum('completed') ? Math.round(sum('incomeUzs') / sum('completed')) : 0 }, barbers: rows.sort((a, b) => b.incomeUzs - a.incomeUzs) };
  }
  return fail(404, "Demo: bu manzil yo'q");
}

/** Same contract as fetch-based req(): resolves with JSON or throws { status, body }. */
export async function demoRequest(method: string, fullPath: string, body: unknown, token: string | null): Promise<{ status: number; json: unknown }> {
  await new Promise((r) => setTimeout(r, 120)); // let loading states show, as on a real network
  const d = load();
  const [path, query = ''] = fullPath.split('?');
  try {
    const json = route(d, method, path, new URLSearchParams(query), (body ?? {}) as Body, token);
    save();
    return { status: json === undefined ? 204 : 200, json: json ?? null };
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status, json: { message: e.message, code: e.code, ...e.extra } };
    return { status: 500, json: { message: `Demo xatosi: ${(e as Error).message}` } };
  }
}
