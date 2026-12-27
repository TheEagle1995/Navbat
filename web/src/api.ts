import { acceptLanguage, Lang, t, trError } from './i18n';
import { getItem, removeItem, setItem } from './storage';

const BASE = (import.meta.env.VITE_API_URL as string | undefined) || '/api/v1';
/** Test builds (VITE_DEMO=true) answer every call from an in-app demo backend, no server needed. */
export const DEMO = import.meta.env.VITE_DEMO === 'true';

/**
 * Public pages the API serves without the /api/v1 prefix (/privacy, /terms, /delete-account), as
 * absolute URLs to open in the browser. Null when the API has no public address (demo build).
 */
export function legalUrl(path: string, lang?: string): string | null {
  let origin: string;
  try {
    origin = new URL(BASE, window.location.href).origin;
  } catch {
    return null;
  }
  if (DEMO || /^https?:\/\/localhost(:|$)/.test(origin) || origin.startsWith('capacitor:')) return null;
  const u = new URL(path, origin);
  if (lang) u.searchParams.set('lang', lang.startsWith('ru') ? 'ru' : lang.startsWith('en') ? 'en' : 'uz');
  return u.toString();
}

export type Role = 'CLIENT' | 'BARBER' | 'OWNER' | 'ADMIN';
export type BookingStatus = 'PENDING' | 'CONFIRMED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';
export type BookingSource = 'ONLINE' | 'MANUAL' | 'WALK_IN';

export interface SessionUser {
  id: string;
  name: string;
  role: Role;
  phone: string | null;
  phoneVerified: boolean;
}
export interface AuthResult {
  token: string;
  /** Long-lived, rotating. Kept on the device so the app stays signed in. */
  refreshToken?: string;
  user: SessionUser;
}
export interface Me extends SessionUser {
  barberId: string | null;
  telegramLinked?: boolean;
}
export type PayProvider = 'PAYME' | 'CLICK';
export type ProStatus = 'TRIALING' | 'ACTIVE' | 'EXPIRED' | 'NONE';
export interface ProQuote {
  months: 1 | 3 | 6 | 12;
  seats: number;
  discountPct: number;
  amountUzs: number;
  monthlyUzs: number;
}
export interface SubscriptionView {
  status: ProStatus;
  activeUntil: string | null;
  daysLeft: number;
  trialEndsAt: string | null;
  paidUntil: string | null;
  isOwner: boolean;
  barbers?: number;
  pricePerSeatUzs?: number;
  options: ProQuote[];
  payments: { id: string; months: number; seats: number; amountUzs: number; paidAt: string | null; provider: 'PAYME' | 'CLICK' | 'MANUAL' | 'GOOGLE_PLAY' }[];
  paymentsEnabled: boolean;
  providers: PayProvider[];
  /** Team size the current Play plan covers; null when paid per seat. */
  seatsLimit?: number | null;
  play?: {
    enabled: boolean;
    accountId: string;
    products: { productId: string; seats: number; fits: boolean }[];
    suggested: string;
    current: { productId: string | null; state: string | null; purchaseToken: string } | null;
  };
}
export interface Shop {
  name: string;
  city?: string;
  address?: string | null;
}
export interface BarberListItem {
  id: string;
  displayName: string;
  bio: string | null;
  avatarUrl: string | null;
  ratingAvg: string | number | null;
  ratingCount: number;
  shop: Shop | null;
  minPriceUzs: number | null;
}
export interface ServiceDto {
  id: string;
  name: string;
  durationMin: number;
  priceUzs: number;
}
export interface HoursRow {
  weekday: number;
  startMin: number;
  endMin: number;
}
export interface BarberPublic extends Omit<BarberListItem, 'minPriceUzs'> {
  services: ServiceDto[];
  hours: HoursRow[];
}
export interface SlotsResponse {
  date: string;
  durationMin: number;
  stepMin: number;
  slots: { startMin: number; startsAt: string }[];
}
export interface BookingView {
  id: string;
  code: string;
  startsAt: string;
  endsAt: string;
  status: BookingStatus;
  source: BookingSource;
  priceUzs: number;
  notes: string | null;
  service: { id: string; name: string; durationMin: number };
  customer: { id: string; name: string; phone: string | null };
  barber: { id: string; displayName: string; shop: { name: string; address: string | null } | null };
  myRating?: number | null;
}
export interface DayPlan {
  date: string;
  bookings: BookingView[];
  summary: { count: number; incomeUzs: number; waiting?: number };
}
export interface TimeOffRow {
  id: string;
  startsAt: string;
  endsAt: string;
  reason: string | null;
}
export interface BarberSelf {
  id: string;
  displayName: string;
  bio: string | null;
  smsFallback: boolean;
  slotStepMin: number;
  bufferMin: number;
  services: ServiceDto[];
  hours: HoursRow[];
  timeOff: TimeOffRow[];
  /** Morning Telegram summary time (local minutes), null = off. */
  digestMin: number | null;
  notifyNew: boolean;
  notifyCancel: boolean;
  telegramLinked: boolean;
}
export interface CustomerRow {
  id: string;
  name: string;
  phone: string | null;
  notes: string | null;
  preferredStyle: string | null;
  visitsCount: number;
  noShowCount: number;
  lastVisitAt: string | null;
  reminderChannel: 'TELEGRAM' | 'SMS' | null;
}
export interface Habit {
  intervalDays: number | null;
  favorite: { serviceId: string; name: string; count: number } | null;
  nextDueOn: string | null;
  dueInDays: number | null;
}
export interface CustomerDetail extends CustomerRow {
  telegram: boolean;
  habit: Habit;
  history: { id: string; startsAt: string; service: string; serviceId: string }[];
  visits: { id: string; startsAt: string; status: BookingStatus; source: BookingSource; service: string; serviceId: string }[];
}
export interface DueCustomer {
  id: string;
  name: string;
  phone: string | null;
  telegram: boolean;
  lastVisitAt: string | null;
  visitsCount: number;
  habit: Habit;
  suggestOn: string;
}
export interface WeekView {
  from: string;
  to: string;
  days: {
    date: string;
    working: { start: number; end: number }[];
    off: { start: number; end: number }[];
    bookings: { startMin: number; endMin: number; status: BookingStatus }[];
    count: number;
    incomeUzs: number;
    freeMin: number;
    gaps: number;
  }[];
  totals: { count: number; gaps: number; daysOff: number; freeMin: number };
}
export interface DigestView {
  text: string;
  linked: boolean;
  digestMin: number | null;
  notifyNew: boolean;
  notifyCancel: boolean;
}

export interface WaitlistEntryView {
  id: string;
  date: string;
  fromMin: number;
  toMin: number;
  notifiedAt: string | null;
  barber: { id: string; displayName: string };
  service: { id: string; name: string; durationMin: number };
}

export interface ShopView {
  id: string;
  name: string;
  city: string;
  address: string | null;
  pro: { status: ProStatus; activeUntil: string | null; daysLeft: number };
  role: 'owner' | 'member';
  inviteCode: string | null;
  barbers: {
    id: string;
    displayName: string;
    isMe: boolean;
    isOwner: boolean;
    active: boolean;
    servicesCount: number;
    ratingAvg: string | number | null;
    ratingCount: number;
  }[];
}
export interface ShopDay {
  date: string;
  totals: { count: number; incomeUzs: number; freeMin: number };
  barbers: {
    barber: { id: string; displayName: string };
    working: { start: number; end: number }[];
    freeMin: number;
    summary: { count: number; done: number; noShow: number; incomeUzs: number };
    bookings: { id: string; startMin: number; endMin: number; status: BookingStatus; source: BookingSource; customer: string; service: string }[];
  }[];
}
export interface ShopStats {
  from: string;
  to: string;
  totals: { completed: number; incomeUzs: number; noShow: number; cancelled: number; booked: number; newCustomers: number; avgTicketUzs: number };
  barbers: {
    barber: { id: string; displayName: string; ratingAvg: string | number | null; ratingCount: number };
    completed: number;
    incomeUzs: number;
    noShow: number;
    cancelled: number;
    booked: number;
    onlineShare: number;
    newCustomers: number;
  }[];
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public body?: Record<string, unknown>,
  ) {
    super(message);
  }
  get suggestedStartsAt(): string | null {
    const s = this.body?.suggestedStartsAt;
    return typeof s === 'string' ? s : null;
  }
}

export const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : t("Tarmoq xatosi. Qayta urinib ko'ring."));

/* ---------- session ---------- */
let token: string | null = null;
let refreshToken: string | null = null;
let onSignedOut: (() => void) | null = null;
const RT_KEY = 'navbat.rt';
const ACCOUNT_KEY = 'navbat.account';

export const setToken = (t: string | null) => {
  token = t;
};
/** Reads the saved refresh token from durable storage; call once before the first request. */
export async function loadSession(): Promise<string | null> {
  refreshToken = await getItem(RT_KEY);
  return refreshToken;
}
/** Stores both tokens; the refresh token survives app restarts (durable storage on Android). */
export function setSession(r: { token: string; refreshToken?: string } | null) {
  token = r?.token ?? null;
  if (r?.refreshToken !== undefined || r === null) {
    refreshToken = r?.refreshToken ?? null;
    void (refreshToken ? setItem(RT_KEY, refreshToken) : removeItem(RT_KEY));
  }
}
export function storedRefreshToken(): string | null {
  return refreshToken;
}

/** The last account used on this phone, for the "welcome back" screen after signing out. */
export interface RememberedAccount {
  name: string;
  phone: string;
}
export async function rememberedAccount(): Promise<RememberedAccount | null> {
  try {
    const v = await getItem(ACCOUNT_KEY);
    const a = v ? (JSON.parse(v) as RememberedAccount) : null;
    return a?.phone ? a : null;
  } catch {
    return null;
  }
}
export const rememberAccount = (a: RememberedAccount) => setItem(ACCOUNT_KEY, JSON.stringify(a));
export const forgetAccount = () => removeItem(ACCOUNT_KEY);
/** Called when the session cannot be renewed (revoked, expired): the app shows the sign-in screen. */
export const onSessionLost = (fn: (() => void) | null) => {
  onSignedOut = fn;
};

let refreshing: Promise<boolean> | null = null;
/** One refresh at a time; parallel 401s wait for the same result. */
function renewSession(): Promise<boolean> {
  const rt = storedRefreshToken();
  if (!rt) return Promise.resolve(false);
  refreshing ??= (async () => {
    try {
      const res = await fetch(BASE + '/auth/refresh', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'accept-language': acceptLanguage() },
        body: JSON.stringify({ refreshToken: rt }),
      });
      if (!res.ok) {
        if (res.status === 401) setSession(null);
        return false;
      }
      setSession((await res.json()) as AuthResult);
      return true;
    } catch {
      return false; // offline: keep the refresh token for next time
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

function toError(status: number, json: Record<string, unknown> | null): ApiError {
  const m = json?.message;
  const message = Array.isArray(m) ? m.map((x) => trError(String(x))).join('. ') : typeof m === 'string' ? trError(m) : t('Xato {status}', { status });
  return new ApiError(status, message, typeof json?.code === 'string' ? json.code : undefined, json ?? undefined);
}

async function req<T>(method: string, path: string, body?: unknown, retried = false): Promise<T> {
  if (DEMO) {
    const { demoRequest } = await import('./demo');
    const r = await demoRequest(method, path, body, token);
    if (r.status === 204) return undefined as T;
    if (r.status >= 400) throw toError(r.status, r.json as Record<string, unknown>);
    return r.json as T;
  }
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', 'accept-language': acceptLanguage(), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401 && !retried && !path.startsWith('/auth/') && storedRefreshToken()) {
    if (await renewSession()) return req<T>(method, path, body, true);
    if (!storedRefreshToken()) onSignedOut?.();
  }
  if (res.status === 204) return undefined as T;
  let json: Record<string, unknown> | null = null;
  try {
    json = (await res.json()) as Record<string, unknown>;
  } catch {
    /* empty body */
  }
  if (!res.ok) throw toError(res.status, json);
  return json as T;
}

const qs = (o: Record<string, string | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const api = {
  auth: {
    telegram: (initData: string) => req<AuthResult>('POST', '/auth/telegram', { initData }),
    dev: (b: { phone: string; name: string; role?: Role }) => req<AuthResult>('POST', '/auth/dev', b),
    refresh: (rt: string) => req<AuthResult>('POST', '/auth/refresh', { refreshToken: rt }),
    logout: (rt: string) => req<void>('POST', '/auth/logout', { refreshToken: rt }),
    otpSend: (phone: string, purpose?: 'login' | 'register') =>
      req<{ sent: true; retryAfterSec: number; devCode?: string }>('POST', '/auth/otp/send', { phone, purpose }),
    otpVerify: (phone: string, code: string, name?: string) =>
      req<AuthResult & { isNew?: boolean }>('POST', '/auth/otp/verify', { phone, code, name }),
    /** Which sign-in methods the server offers (SMS needs a paid provider; Telegram is free). */
    methods: () => req<{ telegram: boolean; sms: boolean }>('GET', '/auth/methods'),
    /** Free sign-in: opens the bot, which sends a 6-digit code. */
    telegramLoginStart: () => req<{ id: string; url: string; expiresAt: string }>('POST', '/auth/telegram-login'),
    telegramLoginVerify: (id: string, code: string) =>
      req<AuthResult & { isNew?: boolean }>('POST', '/auth/telegram-login/verify', { id, code }),
  },
  me: () => req<Me>('GET', '/me'),
  updateMe: (b: { name?: string; locale?: Lang }) => req<Me>('PATCH', '/me', b),
  deleteMe: () => req<void>('DELETE', '/me'),
  /** Opens the bot so Telegram becomes the user's notification channel. */
  telegramLink: () => req<{ url: string | null; expiresAt?: string; linked?: boolean }>('POST', '/me/telegram-link'),
  unlinkTelegram: () => req<Me>('DELETE', '/me/telegram'),
  subscription: {
    get: () => req<SubscriptionView>('GET', '/me/shop/subscription'),
    checkout: (months: number, provider: PayProvider) =>
      req<{ paymentId: string; amountUzs: number; months: number; seats: number; checkoutUrl: string | null; paid?: boolean }>('POST', '/me/shop/subscription/checkout', { months, provider }),
    payment: (id: string) => req<{ id: string; status: 'PENDING' | 'PAID' | 'CANCELLED' }>('GET', `/me/shop/subscription/payments/${id}`),
    google: (productId: string, purchaseToken: string) => req<SubscriptionView>('POST', '/me/shop/subscription/google', { productId, purchaseToken }),
  },
  barbers: {
    list: (q?: string) => req<BarberListItem[]>('GET', `/barbers${qs({ q })}`),
    get: (id: string) => req<BarberPublic>('GET', `/barbers/${id}`),
    slots: (id: string, date: string, serviceId: string) =>
      req<SlotsResponse>('GET', `/barbers/${id}/slots${qs({ date, serviceId })}`),
    register: (b: { displayName: string; shopName?: string; city?: string; address?: string }) =>
      req<AuthResult>('POST', '/barbers/register', b),
  },
  bookings: {
    create: (b: { barberId: string; serviceId: string; startsAt: string }) => req<BookingView>('POST', '/bookings', b),
    mine: () => req<BookingView[]>('GET', '/bookings/me'),
    review: (id: string, b: { rating: number; comment?: string }) => req<BookingView>('POST', `/bookings/${id}/review`, b),
    cancel: (id: string) => req<BookingView>('POST', `/bookings/${id}/cancel`),
    reschedule: (id: string, startsAt: string) => req<BookingView>('POST', `/bookings/${id}/reschedule`, { startsAt }),
    status: (id: string, status: BookingStatus) => req<BookingView>('PATCH', `/bookings/${id}/status`, { status }),
  },
  shop: {
    mine: () => req<ShopView | null>('GET', '/me/shop'),
    create: (b: { name: string; city?: string; address?: string }) => req<ShopView>('POST', '/me/shop', b),
    update: (b: { name?: string; city?: string; address?: string }) => req<ShopView>('PATCH', '/me/shop', b),
    rotateInvite: () => req<ShopView>('POST', '/me/shop/invite'),
    join: (code: string) => req<ShopView>('POST', '/me/shop/join', { code }),
    leave: () => req<void>('POST', '/me/shop/leave'),
    removeBarber: (id: string) => req<void>('DELETE', `/me/shop/barbers/${id}`),
    day: (date: string) => req<ShopDay>('GET', `/me/shop/day${qs({ date })}`),
    stats: (from: string, to: string) => req<ShopStats>('GET', `/me/shop/stats${qs({ from, to })}`),
  },
  waitlist: {
    join: (b: { barberId: string; serviceId: string; date: string; fromMin?: number; toMin?: number }) =>
      req<WaitlistEntryView>('POST', '/waitlist', b),
    mine: () => req<WaitlistEntryView[]>('GET', '/waitlist/me'),
    leave: (id: string) => req<void>('DELETE', `/waitlist/${id}`),
  },
  barber: {
    /** `as`: a team member's id, for the shop owner working their day. */
    self: (as?: string) => req<BarberSelf>('GET', `/me/barber${qs({ barberId: as })}`),
    update: (b: Partial<Pick<BarberSelf, 'displayName' | 'bio' | 'slotStepMin' | 'bufferMin' | 'smsFallback' | 'digestMin' | 'notifyNew' | 'notifyCancel'>>) =>
      req<BarberSelf>('PATCH', '/me/barber', b),
    putHours: (days: { weekday: number; ranges: { startMin: number; endMin: number }[] }[]) =>
      req<BarberSelf & { outsideHours: { id: string; startsAt: string; customer: string }[] }>('PUT', '/me/barber/working-hours', { days }),
    addTimeOff: (b: { startsAt: string; endsAt: string; reason?: string }) => req<TimeOffRow>('POST', '/me/barber/time-off', b),
    delTimeOff: (id: string) => req<void>('DELETE', `/me/barber/time-off/${id}`),
    addService: (b: { name: string; durationMin: number; priceUzs: number }) => req<ServiceDto>('POST', '/me/barber/services', b),
    delService: (id: string) => req<void>('DELETE', `/me/barber/services/${id}`),
    day: (date: string, as?: string) => req<DayPlan>('GET', `/me/barber/bookings${qs({ date, barberId: as })}`),
    addManual: (b: {
      customerName?: string;
      phone?: string;
      serviceId: string;
      startsAt: string;
      source: 'MANUAL' | 'WALK_IN';
      notes?: string;
    }, as?: string) => req<BookingView>('POST', `/me/barber/bookings${qs({ barberId: as })}`, b),
    walkIn: (b: { serviceId: string; customerName?: string; phone?: string }, as?: string) =>
      req<BookingView>('POST', `/me/barber/walk-in${qs({ barberId: as })}`, b),
    week: (from?: string, as?: string) => req<WeekView>('GET', `/me/barber/week${qs({ from, barberId: as })}`),
    digest: () => req<DigestView>('GET', '/me/barber/digest'),
    digestTest: () => req<{ sent: true }>('POST', '/me/barber/digest/test'),
    due: (as?: string) => req<DueCustomer[]>('GET', `/me/barber/customers/due${qs({ barberId: as })}`),
    customers: (q?: string, as?: string) => req<CustomerRow[]>('GET', `/me/barber/customers${qs({ q, barberId: as })}`),
    customer: (id: string, as?: string) => req<CustomerDetail>('GET', `/me/barber/customers/${id}${qs({ barberId: as })}`),
    updateCustomer: (id: string, b: { notes?: string; preferredStyle?: string; name?: string }) =>
      req<CustomerDetail>('PATCH', `/me/barber/customers/${id}`, b),
  },
};
