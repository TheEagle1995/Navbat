import { ReactNode, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, BarberSelf, BookingSource, BookingStatus, BookingView, CustomerRow, DueCustomer, errMsg, Habit } from './api';
import {
  addDays,
  dateKeyOf,
  dayName,
  dayNum,
  dayShort,
  digits,
  dowFull,
  dowShort,
  durLabel,
  formatPhone,
  freeRanges,
  hm,
  initials,
  isoWeekday,
  localToIso,
  minutesOf,
  money,
  moneyShort,
  parseHM,
  Range,
  validPhone,
  weekdayName,
} from './lib';
import { AccountCard, openExternal, UnlinkSheet } from './account';
import { haptic } from './telegram';
import { DayStrip, Empty, Icon, QueryError, Skeletons, useUi } from './ui';
import { t, tk } from './i18n';

const SOURCE_LABEL: Record<BookingSource, string> = { ONLINE: tk('Ilovadan'), MANUAL: tk("Qo'lda"), WALK_IN: tk("O'zi keldi") };
const SOURCE_ICON: Record<BookingSource, string> = { ONLINE: 'ticket', MANUAL: 'phone', WALK_IN: 'person' };
const STATUS_LABEL: Record<BookingStatus, string> = {
  PENDING: tk('Kutilmoqda'),
  CONFIRMED: tk('Kutilmoqda'),
  IN_PROGRESS: tk('Hozir'),
  COMPLETED: tk('Bajarildi'),
  CANCELLED: tk('Bekor'),
  NO_SHOW: tk('Kelmadi'),
};
type Via = 'call' | 'chat' | 'walk';
const VIA: { id: Via; label: string; icon: string }[] = [
  { id: 'call', label: tk("Qo'ng'iroq"), icon: 'phone' },
  { id: 'chat', label: tk('Yozdi'), icon: 'chat' },
  { id: 'walk', label: tk("O'zi keldi"), icon: 'person' },
];
/** Free time shorter than this is not offered as a window. */
const MIN_GAP = 20;

function useNowMin() {
  const [n, setN] = useState(() => minutesOf(new Date()));
  useEffect(() => {
    const timer = window.setInterval(() => setN(minutesOf(new Date())), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return n;
}

/** Runs an async action once at a time; used by sheets whose render closure may be stale. */
function useBusy() {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

/** "Seshanba, 9-dekabr" */
const longDate = (k: string) => `${dowFull(k)}, ${dayShort(k)}`;
const invalidateDay = (qc: ReturnType<typeof useQueryClient>) => {
  for (const k of ['plan', 'week', 'customers', 'customer', 'due', 'slots', 'digest']) qc.invalidateQueries({ queryKey: [k] });
};

/** "~2 hafta" / "10 kunda" — how often a client comes. */
function rhythm(days: number) {
  if (days >= 12 && days % 7 <= 2) return t('~{n} hafta', { n: Math.round(days / 7) });
  if (days >= 12 && days % 7 >= 5) return t('~{n} hafta', { n: Math.round(days / 7) });
  return t('{n} kunda', { n: days });
}
/** "3 kun kechikdi" / "bugun" / "2 kundan keyin" */
function dueLabel(h: Habit) {
  if (h.dueInDays == null) return '';
  if (h.dueInDays < 0) return t('{n} kun kechikdi', { n: -h.dueInDays });
  if (h.dueInDays === 0) return t('bugun kelishi kerak');
  return t('{n} kundan keyin', { n: h.dueInDays });
}

/* Week → day: the week screen picks a day, the day screen opens on it. */
let pendingDate: string | null = null;

/* ====================== today ====================== */
type Entry =
  | { kind: 'booking'; at: number; b: BookingView }
  | { kind: 'gap'; at: number; end: number }
  | { kind: 'break'; at: number; end: number; label: string }
  | { kind: 'end'; at: number };

/** `asBarberId`: the shop owner is working a team member's day (owner-only on the server). */
export function Plan({ me, asBarberId }: { me: BarberSelf; asBarberId?: string }) {
  const { openSheet, toast } = useUi();
  const qc = useQueryClient();
  const today = dateKeyOf(new Date());
  const [date, setDate] = useState(() => {
    const d = pendingDate;
    pendingDate = null;
    return d && d >= today ? d : today;
  });
  const now = useNowMin();
  const day = useQuery({ queryKey: ['plan', asBarberId ?? 'me', date], queryFn: () => api.barber.day(date, asBarberId), refetchInterval: 30_000 });
  const due = useQuery({ queryKey: ['due', asBarberId ?? 'me'], queryFn: () => api.barber.due(asBarberId), staleTime: 120_000 });
  // The action button floats in the app shell above the tab bar, outside the scrolling view.
  const [fabHost, setFabHost] = useState<Element | null>(null);
  useEffect(() => setFabHost(document.querySelector('.phone')), []);

  const isToday = date === today;
  const wd = isoWeekday(date);
  const bookings = (day.data?.bookings ?? []).filter((b) => b.status !== 'CANCELLED').sort((a, b) => (a.startsAt < b.startsAt ? -1 : 1));
  const live = bookings.filter((b) => b.status !== 'NO_SHOW');
  const hours: Range[] = me.hours.filter((h) => h.weekday === wd).map((h) => ({ start: h.startMin, end: h.endMin })).sort((a, b) => a.start - b.start);
  const off = me.timeOff
    .filter((x) => dateKeyOf(x.startsAt) <= date && dateKeyOf(x.endsAt) >= date)
    .map((x) => ({
      start: dateKeyOf(x.startsAt) < date ? 0 : minutesOf(x.startsAt),
      end: dateKeyOf(x.endsAt) > date ? 1440 : minutesOf(x.endsAt),
      reason: x.reason,
    }));
  const busy: Range[] = [...off, ...live.map((b) => ({ start: minutesOf(b.startsAt), end: minutesOf(b.endsAt) }))];
  const free = freeRanges(hours, busy)
    .map((r) => ({ start: isToday ? Math.max(r.start, Math.ceil(now / 5) * 5) : r.start, end: r.end }))
    .filter((r) => r.end - r.start >= MIN_GAP);
  const left = live.filter((b) => b.status === 'IN_PROGRESS' || ((b.status === 'CONFIRMED' || b.status === 'PENDING') && (!isToday || minutesOf(b.endsAt) > now))).length;
  const income = day.data?.summary.incomeUzs ?? 0;

  const setStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: BookingStatus }) => api.bookings.status(id, status),
    onSuccess: (_r, v) => {
      haptic('success');
      invalidateDay(qc);
      const done = { IN_PROGRESS: tk('Boshlandi'), COMPLETED: tk('Bajarildi'), NO_SHOW: tk('Kelmadi deb belgilandi'), CONFIRMED: tk('Navbat qaytarildi'), PENDING: '', CANCELLED: tk('Navbat bekor qilindi') }[v.status];
      if (done) toast(t(done));
    },
    onError: (e) => toast(errMsg(e)),
  });

  const openAdd = (initial?: AddInitial) =>
    openSheet((close) => <AddSheet me={me} asBarberId={asBarberId} initialDate={date < today ? today : date} initial={initial} close={close} />);

  // One ordered list: bookings, free windows, breaks between working ranges, time off, end of day.
  const entries: Entry[] = [];
  bookings.forEach((b) => entries.push({ kind: 'booking', at: minutesOf(b.startsAt), b }));
  free.forEach((r) => entries.push({ kind: 'gap', at: r.start, end: r.end }));
  hours.slice(1).forEach((h, i) => entries.push({ kind: 'break', at: hours[i].end, end: h.start, label: t('Tanaffus') }));
  off.forEach((r) => entries.push({ kind: 'break', at: r.start, end: r.end, label: r.reason || t('Band vaqt') }));
  if (hours.length) entries.push({ kind: 'end', at: hours[hours.length - 1].end });
  entries.sort((a, b) => a.at - b.at || (a.kind === 'end' ? 1 : b.kind === 'end' ? -1 : 0));

  const prog = isToday ? bookings.find((b) => b.status === 'IN_PROGRESS') : undefined;
  const upcoming = isToday ? live.find((b) => (b.status === 'CONFIRMED' || b.status === 'PENDING') && minutesOf(b.endsAt) > now) : undefined;
  // The next client gets the big card when nobody is in the chair and they are due within 15 minutes (or late).
  const callNext = !prog && upcoming && minutesOf(upcoming.startsAt) - now <= 15 ? upcoming : undefined;
  const dueNames = (due.data ?? []).slice(0, 2).map((c) => c.name.split(' ')[0]);
  // Suggest due clients on the first free window only, so the list does not repeat down the day.
  const firstGap = free[0]?.start;

  const hasHours = hours.length > 0;
  return (
    <>
      <section className="pad">
        <p className="eyebrow">{longDate(date)}{income > 0 ? ` · ${moneyShort(income)} ${t("so'm")}` : ''}</p>
        <h1 className="display">{dayName(date, today)}</h1>
        <div className="stats">
          <div><b className="num">{day.data ? live.length : '–'}</b><span>{t('navbat')}</span></div>
          <div><b className="num">{day.data ? left : '–'}</b><span>{t('qoldi')}</span></div>
          <div className="amber"><b className="num">{hasHours ? free.length : '–'}</b><span>{t("bo'sh oyna")}</span></div>
        </div>
        <DayStrip selected={date} today={today} onSelect={setDate} isOff={(k) => !me.hours.some((h) => h.weekday === isoWeekday(k))} />
        {(day.data?.summary.waiting ?? 0) > 0 && (
          <p className="note"><Icon name="bell" className="sm" /><span>{t("{n} mijoz bu kunga kutish ro'yxatida. Navbat bekor qilinsa, ularga avtomatik xabar boradi.", { n: day.data!.summary.waiting ?? 0 })}</span></p>
        )}
        <div className="sect-row">
          <h2>{t('Jadval')}</h2>
          {hasHours && <span className="num">{hours.map((h) => `${hm(h.start)} – ${hm(h.end)}`).join(', ')}</span>}
        </div>
        {day.isLoading && <Skeletons n={3} />}
        {day.error && <QueryError error={day.error} retry={() => day.refetch()} />}
        {!hasHours && bookings.length === 0 && day.isSuccess && (
          <Empty title={t('Bu kun dam olish kuni')}>{t("Ish vaqtini Sozlamalar bo'limida o'zgartirishingiz mumkin.")}</Empty>
        )}
      </section>

      {day.isSuccess && entries.length > 0 && (
        <ol className="sched">
          {entries.map((e) => {
            if (e.kind === 'end') return (
              <li key="end"><time>{hm(e.at)}</time><div className="endcard">{t('Ish kuni tugaydi')}</div></li>
            );
            if (e.kind === 'break') return (
              <li key={`br${e.at}`}><time>{hm(e.at)}</time><div className="breakcard">{e.label} · {t('{time} gacha', { time: hm(e.end) })}</div></li>
            );
            if (e.kind === 'gap') return (
              <li key={`g${e.at}`} className="is-gap">
                <time>{hm(e.at)}</time>
                <button type="button" className="gapcard" onClick={() => openAdd({ timeMin: e.at })}>
                  <span className="grow">
                    <strong>{t("Bo'sh oyna · {d}", { d: durLabel(e.end - e.at) })}</strong>
                    <small className="num">{hm(e.at)} – {hm(e.end)}</small>
                    {dueNames.length > 0 && e.at === firstGap && <span className="who">{t('Taklif qiling: {names}', { names: dueNames.join(', ') })}</span>}
                  </span>
                  <span className="add"><Icon name="plus" className="xs" />{t("Qo'shish")}</span>
                </button>
              </li>
            );
            const b = e.b;
            const s = minutesOf(b.startsAt);
            const en = minutesOf(b.endsAt);
            const open = () => openSheet((close) => <BookingSheet me={me} booking={b} close={close} />);
            if (b === prog || b === callNext) {
              const inChair = b === prog;
              const pct = inChair ? Math.min(100, Math.max(4, ((now - s) / Math.max(1, en - s)) * 100)) : 0;
              return (
                <li key={b.id} className="is-now">
                  <time>{hm(s)}</time>
                  <div className="nowcard">
                    <div className="top-l">
                      <span className="badge">{inChair ? t('HOZIR') : now >= s ? t('KECHIKMOQDA') : t('KEYINGI')}</span>
                      <span className="when num">{inChair ? `${hm(s)} – ${hm(en)}` : now >= s ? t('{n} daq kechikdi', { n: now - s }) : t('{n} daqiqadan keyin', { n: s - now })}</span>
                      <Icon name={SOURCE_ICON[b.source]} className="via-ic" />
                    </div>
                    <button type="button" onClick={open} style={{ textAlign: 'left', color: 'inherit' }}>
                      <strong>{b.customer.name}</strong>
                      <small>{b.service.name} · {t('{n} daq', { n: en - s })}</small>
                    </button>
                    {inChair && <div className="bar"><i style={{ width: `${pct}%` }} /></div>}
                    <div className="acts">
                      {inChair ? (
                        <button type="button" disabled={setStatus.isPending} onClick={() => setStatus.mutate({ id: b.id, status: 'COMPLETED' })}>{t('Tugatdim')}</button>
                      ) : (
                        <>
                          <button type="button" disabled={setStatus.isPending} onClick={() => setStatus.mutate({ id: b.id, status: 'IN_PROGRESS' })}>{t('Keldi, boshlayman')}</button>
                          <button type="button" className="o" disabled={setStatus.isPending} onClick={() => setStatus.mutate({ id: b.id, status: 'NO_SHOW' })}>{t('Kelmadi')}</button>
                        </>
                      )}
                    </div>
                  </div>
                </li>
              );
            }
            const done = b.status === 'COMPLETED';
            const miss = b.status === 'NO_SHOW';
            const soon = b === upcoming ? s - now : null;
            return (
              <li key={b.id} className={done ? 'done' : ''}>
                <time>{hm(s)}</time>
                <button type="button" className={`slot ${miss ? 'miss' : ''}`} onClick={open}>
                  <span className="grow">
                    <strong>{b.customer.name}</strong>
                    <small>{miss ? t('Kelmadi') : `${b.service.name} · ${t('{n} daq', { n: en - s })}`}</small>
                  </span>
                  {soon != null && soon > 0 && soon <= 60 && <span className="soon num">{t('{n} daq', { n: soon })}</span>}
                  <Icon name={SOURCE_ICON[b.source]} />
                  {done && <Icon name="check" className="ok" />}
                </button>
              </li>
            );
          })}
        </ol>
      )}

      {fabHost &&
        createPortal(
          <div className="fabs">
            <button type="button" className="fab" onClick={() => openAdd()}>
              <Icon name="plus" />{t('Navbat')}
            </button>
          </div>,
          fabHost,
        )}
    </>
  );
}

/* ====================== sheets ====================== */
function BookingSheet({ me, booking: b, close }: { me: BarberSelf; booking: BookingView; close: () => void }) {
  const { toast, openSheet } = useUi();
  const qc = useQueryClient();
  const today = dateKeyOf(new Date());
  const m = useMutation({
    mutationFn: (status: BookingStatus) => api.bookings.status(b.id, status),
    onSuccess: () => {
      invalidateDay(qc);
      close();
    },
    onError: (e) => toast(errMsg(e)),
  });
  const act = (label: string, status: BookingStatus, danger = false) => (
    <button type="button" key={status} className="cta ghost center" style={danger ? { color: 'var(--red)' } : undefined} disabled={m.isPending} onClick={() => m.mutate(status)}>
      {label}
    </button>
  );
  return (
    <>
      <h2>{b.customer.name}</h2>
      <div className="sum">
        <div className="r"><span>{t('Vaqt')}</span><b className="num">{dayName(dateKeyOf(b.startsAt), today)}, {hm(minutesOf(b.startsAt))}–{hm(minutesOf(b.endsAt))}</b></div>
        <div className="r"><span>{t('Xizmat')}</span><b>{b.service.name}</b></div>
        <div className="r"><span>{t('Narx')}</span><b className="num">{money(b.priceUzs)}</b></div>
        <div className="r"><span>{t('Holat')}</span><b>{t(STATUS_LABEL[b.status])}</b></div>
        <div className="r"><span>{t('Qanday yozilgan')}</span><b>{t(SOURCE_LABEL[b.source])}</b></div>
        {b.notes && <div className="r"><span>{t('Izoh')}</span><b>{b.notes}</b></div>}
      </div>
      <div className="stack">
        {(b.status === 'CONFIRMED' || b.status === 'PENDING') && (
          <>
            <button type="button" className="cta accent center" disabled={m.isPending} onClick={() => m.mutate('IN_PROGRESS')}>{t('Keldi, boshlayman')}</button>
            {act(t('Kelmadi'), 'NO_SHOW')}
          </>
        )}
        {b.status === 'IN_PROGRESS' && <button type="button" className="cta accent center" disabled={m.isPending} onClick={() => m.mutate('COMPLETED')}>{t('Tugatdim')}</button>}
        {b.status === 'NO_SHOW' && act(t('Navbatni qaytarish'), 'CONFIRMED')}
        <div className="row2">
          {b.customer.phone ? (
            <a className="cta ghost center" href={`tel:${b.customer.phone}`}><Icon name="phone" className="sm" />{t("Qo'ng'iroq")}</a>
          ) : <span />}
          <button type="button" className="cta ghost center" onClick={() => openSheet((cl) => <CustomerSheet me={me} id={b.customer.id} close={cl} />)}>
            <Icon name="user" className="sm" />{t('Karta')}
          </button>
        </div>
        {(b.status === 'CONFIRMED' || b.status === 'PENDING') && act(t('Navbatni bekor qilish'), 'CANCELLED', true)}
      </div>
    </>
  );
}

interface AddInitial {
  timeMin?: number;
  phone?: string;
  name?: string;
  serviceId?: string;
  date?: string;
}

function AddSheet({ me, asBarberId, initialDate, initial, close }: { me: BarberSelf; asBarberId?: string; initialDate: string; initial?: AddInitial; close: () => void }) {
  const { toast } = useUi();
  const qc = useQueryClient();
  const today = dateKeyOf(new Date());
  const [via, setVia] = useState<Via>('call');
  const [phone, setPhone] = useState(initial?.phone ? digits(initial.phone).slice(-9) : '');
  const [name, setName] = useState(initial?.name ?? '');
  const [svcId, setSvcId] = useState(initial?.serviceId && me.services.some((s) => s.id === initial.serviceId) ? initial.serviceId : me.services[0]?.id ?? '');
  const [date, setDate] = useState(initial?.date ?? initialDate);
  /** null: not picked; 'now': walk-in, the server picks the nearest free start. */
  const [time, setTime] = useState<number | 'now' | null>(initial?.timeMin ?? null);
  const [err, setErr] = useState('');
  const [suggest, setSuggest] = useState<string | null>(null);

  const svc = me.services.find((s) => s.id === svcId);
  const slots = useQuery({ queryKey: ['slots', me.id, date, svcId], queryFn: () => api.barbers.slots(me.id, date, svcId), enabled: !!svcId });
  const due = useQuery({ queryKey: ['due', asBarberId ?? 'me'], queryFn: () => api.barber.due(asBarberId), staleTime: 120_000 });

  const d9 = digits(phone).length >= 9 ? digits(phone).slice(-9) : '';
  const found = useQuery({ queryKey: ['customers', asBarberId ?? 'me', d9], queryFn: () => api.barber.customers(d9, asBarberId), enabled: d9.length === 9 });
  const match: CustomerRow | undefined = found.data?.find((c) => c.phone && digits(c.phone).endsWith(d9));
  const detail = useQuery({ queryKey: ['customer', match?.id], queryFn: () => api.barber.customer(match!.id, asBarberId), enabled: !!match });
  useEffect(() => {
    if (match && !name.trim()) setName(match.name);
  }, [match, name]);
  useEffect(() => {
    // A client who walked in today gets "now" by default.
    if (via === 'walk' && date === today && time == null) setTime('now');
    if (via !== 'walk' && time === 'now') setTime(null);
  }, [via, date, today, time]);

  // Starts of free windows are worth highlighting: booking there leaves no dead minutes.
  const gapStarts = useMemo(() => {
    const out = new Set<number>();
    const list = slots.data?.slots ?? [];
    list.forEach((s, i) => {
      if (i === 0 || s.startMin - list[i - 1].startMin > (slots.data?.stepMin ?? 15)) out.add(s.startMin);
    });
    return out;
  }, [slots.data]);

  const fullPhone = d9 ? `+998${d9}` : '';
  const save = useMutation({
    mutationFn: () =>
      time === 'now'
        ? api.barber.walkIn({ serviceId: svcId, customerName: name.trim() || undefined, phone: fullPhone || undefined }, asBarberId)
        : api.barber.addManual({
            customerName: name.trim() || undefined,
            phone: fullPhone || undefined,
            serviceId: svcId,
            startsAt: localToIso(date, time as number),
            source: via === 'walk' ? 'WALK_IN' : 'MANUAL',
          }, asBarberId),
    onSuccess: (b) => {
      haptic('success');
      invalidateDay(qc);
      close();
      toast(t("{time} ga qo'shildi: {name}", { time: hm(minutesOf(b.startsAt)), name: b.customer.name }));
    },
    onError: (e) => {
      haptic('error');
      setErr(errMsg(e));
      setSuggest(e instanceof ApiError ? e.suggestedStartsAt : null);
    },
  });

  const submit = () => {
    setErr('');
    setSuggest(null);
    if (phone.trim() && !validPhone(`+998${digits(phone)}`)) return setErr(t("Telefon raqami noto'g'ri. 9 ta raqam kerak, masalan +998 90 123 45 67."));
    if (time == null) return setErr(t('Vaqtni tanlang yoki boshqa vaqt kiriting.'));
    save.mutate();
  };
  const range = typeof time === 'number' && svc ? `${hm(time)}–${hm(time + svc.durationMin)}` : time === 'now' ? t('hozir') : '';
  const picks = !name.trim() && !d9 ? (due.data ?? []).filter((c) => c.phone).slice(0, 4) : [];

  return (
    <>
      <h2>{t('Yangi navbat')}</h2>
      <fieldset>
        <legend>{t('Qanday murojaat qildi?')}</legend>
        <div className="via">
          {VIA.map((v) => (
            <button key={v.id} type="button" aria-pressed={via === v.id} onClick={() => setVia(v.id)}>
              <Icon name={v.icon} />{t(v.label)}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend>{t("Vaqt · bo'sh oynalar")}</legend>
        <DayStrip selected={date} today={today} onSelect={(k) => { setDate(k); setTime(null); }} isOff={(k) => !me.hours.some((h) => h.weekday === isoWeekday(k))} disableOff />
        <div className="times" style={{ marginTop: 6 }}>
          {via === 'walk' && date === today && (
            <button type="button" className="chip gapchip" aria-pressed={time === 'now'} onClick={() => setTime('now')}>{t('Hozir')}</button>
          )}
          {slots.data?.slots.map((s) => (
            <button key={s.startMin} type="button" className={`chip num ${gapStarts.has(s.startMin) ? 'gapchip' : ''}`} aria-pressed={time === s.startMin} onClick={() => setTime(s.startMin)}>{hm(s.startMin)}</button>
          ))}
          {slots.data && slots.data.slots.length === 0 && <div className="muted" style={{ gridColumn: '1/-1' }}>{t("Bu kunda bo'sh vaqt yo'q. Boshqa kun yoki vaqt tanlang.")}</div>}
        </div>
        <label className="inl">
          {t('Boshqa vaqt')}
          <input type="time" step={300} value={typeof time === 'number' ? hm(time) : ''} onChange={(e) => e.target.value && setTime(parseHM(e.target.value))} />
        </label>
      </fieldset>

      <fieldset>
        <legend>{t('Xizmat')}</legend>
        <div className="chips">
          {me.services.map((s) => (
            <button key={s.id} type="button" className="chip" aria-pressed={s.id === svcId} onClick={() => setSvcId(s.id)}>
              {s.name} <small className="num">{t('{n} daq', { n: s.durationMin })}</small>
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset style={{ marginBottom: 8 }}>
        <legend>{t('Mijoz · ixtiyoriy')}</legend>
        {picks.length > 0 && (
          <div className="chips" style={{ marginBottom: 10 }}>
            {picks.map((c) => (
              <button key={c.id} type="button" className="chip" onClick={() => { setName(c.name); setPhone(digits(c.phone!).slice(-9)); if (c.habit.favorite) setSvcId(c.habit.favorite.serviceId); }}>
                <Icon name="repeat" className="xs" />{c.name.split(' ')[0]} <small>{dueLabel(c.habit)}</small>
              </button>
            ))}
          </div>
        )}
        <label className="fld"><span>{t('Ism')}</span><input autoComplete="off" placeholder={t('Mijoz ismi')} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="fld">
          <span>{t('Telefon')}</span>
          <div className="prefix"><b>+998</b><input type="tel" inputMode="tel" autoComplete="off" placeholder="90 123 45 67" value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
        </label>
        {match && (
          <div className="hint">
            <span><strong>{match.name}</strong>, {t('{n} tashrif', { n: match.visitsCount })}{match.preferredStyle ? `. ${match.preferredStyle}` : ''}{match.noShowCount > 0 ? `. ${t('{n} marta kelmagan', { n: match.noShowCount })}` : ''}</span>
            {detail.data?.habit.favorite && detail.data.habit.favorite.serviceId !== svcId && me.services.some((s) => s.id === detail.data!.habit.favorite!.serviceId) && (
              <button type="button" className="mini" onClick={() => setSvcId(detail.data!.habit.favorite!.serviceId)}>{t('Avvalgidek')}: {detail.data.habit.favorite.name}</button>
            )}
          </div>
        )}
        {!d9 && <p className="muted small">{t("Telefonsiz navbatga eslatma bormaydi va u mijoz kartasiga bog'lanmaydi.")}</p>}
      </fieldset>

      {err && (
        <p className="err" role="alert">
          {err}
          {suggest && (
            <>
              {' '}{t("Eng yaqin bo'sh vaqt")}:{' '}
              <button type="button" className="mini" onClick={() => { setDate(dateKeyOf(suggest)); setTime(minutesOf(suggest)); setErr(''); setSuggest(null); }}>
                {t('{time} ni tanlash', { time: hm(minutesOf(suggest)) })}
              </button>
            </>
          )}
        </p>
      )}
      <div className="sheet-save">
        <button type="button" className="cta center" disabled={save.isPending || !svcId} onClick={submit}>
          {t('Saqlash')}{range && <small className="num"> · {range}</small>}
        </button>
      </div>
    </>
  );
}

/* ====================== week ====================== */
export function Week({ me, onOpenDay }: { me: BarberSelf; onOpenDay: () => void }) {
  const { openSheet } = useUi();
  const today = dateKeyOf(new Date());
  const [offset, setOffset] = useState(0);
  const from = addDays(today, offset * 7);
  const now = useNowMin();
  const week = useQuery({ queryKey: ['week', from], queryFn: () => api.barber.week(from) });
  const due = useQuery({ queryKey: ['due', 'me'], queryFn: () => api.barber.due(), staleTime: 120_000 });

  const all = me.hours.length ? me.hours : [{ weekday: 1, startMin: 540, endMin: 1080 }];
  const START = Math.floor(Math.min(...all.map((h) => h.startMin)) / 60) * 60;
  const END = Math.ceil(Math.max(...all.map((h) => h.endMin)) / 60) * 60;
  const span = Math.max(60, END - START);
  const x = (m: number) => `${((Math.min(Math.max(m, START), END) - START) / span) * 100}%`;
  const w = (a: number, b: number) => `${((Math.min(b, END) - Math.max(a, START)) / span) * 100}%`;
  const marks = [START, START + Math.round(span / 3 / 60) * 60, START + Math.round((2 * span) / 3 / 60) * 60, END];

  const days = week.data?.days ?? [];
  const quiet = days.filter((d) => d.date >= today && d.working.length > 0 && d.freeMin >= 180).sort((a, b) => b.freeMin - a.freeMin)[0];
  const range = days.length ? `${dayShort(days[0].date)} – ${dayShort(days[6].date)}` : '';

  return (
    <section className="pad">
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 10 }}>
        <div>
          <p className="eyebrow">{range}</p>
          <h1 className="display">{t('Hafta')}</h1>
        </div>
        <div className="wnav">
          <button type="button" aria-label={t('Oldingi hafta')} disabled={offset <= -4} onClick={() => setOffset((o) => o - 1)}><Icon name="chevL" className="sm" /></button>
          <button type="button" aria-label={t('Keyingi hafta')} disabled={offset >= 4} onClick={() => setOffset((o) => o + 1)}><Icon name="chevR" className="sm" /></button>
        </div>
      </div>
      {week.data && (
        <div className="wsum">
          <span><b className="num">{week.data.totals.count}</b> {t('navbat yozilgan')}</span>
          <span className="amber"><b className="num">{week.data.totals.gaps}</b> {t("bo'sh oyna")}</span>
          {week.data.totals.daysOff > 0 && <span><b className="num">{week.data.totals.daysOff}</b> {t('dam olish kuni')}</span>}
        </div>
      )}
      {week.isLoading && <Skeletons n={5} />}
      {week.error && <QueryError error={week.error} retry={() => week.refetch()} />}
      {days.map((d) => {
        const isToday = d.date === today;
        const isOff = d.working.length === 0;
        return (
          <button
            key={d.date}
            type="button"
            className={`wday ${isToday ? 'today' : ''} ${isOff ? 'off' : ''}`}
            onClick={() => {
              if (d.date < today) return;
              pendingDate = d.date;
              onOpenDay();
            }}
          >
            <span className="dname"><span>{dowShort(d.date)}</span><b className="num">{dayNum(d.date)}</b></span>
            <span className="body">
              <span className="meta">
                {isOff && d.count === 0 ? <span>{t('Dam olish kuni')}</span> : <span><b className="num">{d.count}</b> {t('navbat')}</span>}
                {!isOff && d.date >= today && <span className="free num">{d.freeMin > 0 ? t("{d} bo'sh", { d: durLabel(d.freeMin) }) : t("bo'sh joy yo'q")}</span>}
                {d.date < today && d.incomeUzs > 0 && <span className="num">{moneyShort(d.incomeUzs)} {t("so'm")}</span>}
              </span>
              <span className="occ" aria-hidden="true">
                {d.working.map((r) => <i key={`w${r.start}`} className="w" style={{ left: x(r.start), width: w(r.start, r.end) }} />)}
                {d.off.map((r) => <i key={`o${r.start}`} className="o" style={{ left: x(r.start), width: w(r.start, r.end) }} />)}
                {d.bookings.map((b, i) => (
                  <i key={i} className={`b ${b.status === 'COMPLETED' ? 'done' : b.status === 'NO_SHOW' ? 'miss' : ''}`} style={{ left: x(b.startMin), width: w(b.startMin, b.endMin) }} />
                ))}
                {isToday && now > START && now < END && <i className="now" style={{ left: x(now) }} />}
              </span>
            </span>
          </button>
        );
      })}
      {days.length > 0 && <div className="scale num">{marks.map((m) => <span key={m}>{String(Math.floor(m / 60)).padStart(2, '0')}</span>)}</div>}

      {quiet && (
        <div className="tip">
          <Icon name="spark" className="sm" />
          <span className="grow">
            <strong>{t("{day} bo'sh: {d}", { day: dowFull(quiet.date), d: durLabel(quiet.freeMin) })}</strong>
            {(due.data?.length ?? 0) > 0
              ? t("Odatda shu paytda keladigan mijozlarga yozing — bo'sh oyna to'ladi.")
              : t('Doimiy mijozlarga Telegram yoki SMS orqali eslatib qo\'ying.')}
          </span>
        </div>
      )}
      {(due.data?.length ?? 0) > 0 && (
        <>
          <div className="sect-row"><h2>{t('Qaytishi kerak')}</h2><span>{t('odatiga qarab')}</span></div>
          <div className="card"><DueList list={due.data!.slice(0, 5)} me={me} onOpen={(id) => openSheet((close) => <CustomerSheet me={me} id={id} close={close} />)} /></div>
        </>
      )}
    </section>
  );
}

/* ====================== clients ====================== */
function smsText(name: string) {
  return t("Assalomu alaykum, {name}! Soch olish vaqti keldi. Qachon qulay? Sizga vaqt ajratib qo'yaman.", { name: name.split(' ')[0] });
}

function DueList({ list, me, onOpen }: { list: DueCustomer[]; me: BarberSelf; onOpen: (id: string) => void }) {
  const { openSheet } = useUi();
  const today = dateKeyOf(new Date());
  return (
    <>
      {list.map((c) => (
        <div className="duecard" key={c.id}>
          <span className="av">{initials(c.name)}</span>
          <button type="button" className="grow" onClick={() => onOpen(c.id)}>
            <strong>{c.name}</strong>
            <small>
              {c.habit.intervalDays ? t('odatda {r}', { r: rhythm(c.habit.intervalDays) }) : ''}
              {c.habit.dueInDays != null && <> · <span className={c.habit.dueInDays < 0 ? 'late' : ''}>{dueLabel(c.habit)}</span></>}
            </small>
          </button>
          <span className="acts">
            {c.phone && <a href={`tel:${c.phone}`} aria-label={t("Qo'ng'iroq")}><Icon name="phone" className="sm" /></a>}
            {c.phone && <a href={`sms:${c.phone}?body=${encodeURIComponent(smsText(c.name))}`} aria-label="SMS"><Icon name="sms" className="sm" /></a>}
            <button
              type="button"
              aria-label={t("Navbat qo'shish")}
              onClick={() => openSheet((close) => (
                <AddSheet me={me} initialDate={c.suggestOn >= today && c.suggestOn <= addDays(today, 6) ? c.suggestOn : today} initial={{ name: c.name, phone: c.phone ?? '', serviceId: c.habit.favorite?.serviceId }} close={close} />
              ))}
            >
              <Icon name="plus" className="sm" />
            </button>
          </span>
        </div>
      ))}
    </>
  );
}

export function Customers({ me }: { me: BarberSelf }) {
  const { openSheet } = useUi();
  const [q, setQ] = useState('');
  const [pane, setPane] = useState<'all' | 'due'>('all');
  const dq = useDeferredValue(q);
  const list = useQuery({ queryKey: ['customers', dq], queryFn: () => api.barber.customers(dq.trim() || undefined), enabled: pane === 'all' });
  const due = useQuery({ queryKey: ['due', 'me'], queryFn: () => api.barber.due(), staleTime: 120_000 });
  const ago = (iso: string | null) => {
    if (!iso) return t('hali kelmagan');
    const n = Math.round((new Date(dateKeyOf(new Date())).getTime() - new Date(dateKeyOf(iso)).getTime()) / 864e5);
    return n <= 0 ? t('bugun') : n === 1 ? t('kecha') : t('{n} kun oldin', { n });
  };
  const open = (id: string) => openSheet((close) => <CustomerSheet me={me} id={id} close={close} />);
  return (
    <section className="pad">
      <p className="eyebrow">{t('Sizning mijozlar bazangiz')}</p>
      <h1 className="display">{t('Mijozlar')}</h1>
      <div className="seg wide" role="group" aria-label={t("Bo'lim")} style={{ marginTop: 12 }}>
        <button type="button" aria-pressed={pane === 'all'} onClick={() => setPane('all')}>{t('Hammasi')}</button>
        <button type="button" aria-pressed={pane === 'due'} onClick={() => setPane('due')}>
          {t('Qaytishi kerak')}{due.data?.length ? ` · ${due.data.length}` : ''}
        </button>
      </div>
      {pane === 'due' ? (
        <>
          <p className="note"><Icon name="repeat" className="sm" /><span>{t("Har bir doimiy mijoz qancha vaqtda bir kelishini ilova o'zi hisoblaydi. Bu yerda vaqti kelgan va hali yozilmaganlar.")}</span></p>
          {due.isLoading && <Skeletons />}
          {due.data?.length === 0 && <Empty title={t("Hozircha hamma o'z vaqtida")}>{t('Mijoz kamida 3 marta kelgach, uning odati paydo bo\'ladi.')}</Empty>}
          {(due.data?.length ?? 0) > 0 && <div className="card"><DueList list={due.data!} me={me} onOpen={open} /></div>}
        </>
      ) : (
        <>
          <label className="search">
            <Icon name="search" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Ism yoki telefon')} inputMode="search" aria-label={t('Mijoz qidirish')} />
          </label>
          {list.isLoading && <Skeletons />}
          {list.error && <QueryError error={list.error} retry={() => list.refetch()} />}
          {list.data?.length === 0 && <Empty title={t('Mijoz topilmadi')}>{t("Yangi mijozni navbat qo'shganda kiritasiz.")}</Empty>}
          {(list.data?.length ?? 0) > 0 && (
            <div className="card">
              {list.data!.map((c) => (
                <button key={c.id} type="button" className="row-c" onClick={() => open(c.id)}>
                  <span className="av">{initials(c.name)}</span>
                  <span className="grow">
                    <strong>{c.name}</strong>
                    <small>{t('{n} tashrif', { n: c.visitsCount })} · {t('oxirgisi')} {ago(c.lastVisitAt)}{c.noShowCount > 0 ? ` · ${t('{n} marta kelmagan', { n: c.noShowCount })}` : ''}</small>
                  </span>
                  {c.reminderChannel && <span className={`tag ${c.reminderChannel === 'SMS' ? 'sms' : ''}`}>{c.reminderChannel === 'SMS' ? 'SMS' : 'Telegram'}</span>}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function CustomerSheet({ me, id, close }: { me: BarberSelf; id: string; close: () => void }) {
  const { openSheet, toast } = useUi();
  const qc = useQueryClient();
  const d = useQuery({ queryKey: ['customer', id], queryFn: () => api.barber.customer(id) });
  const [style, setStyle] = useState<string | null>(null);
  const [notes, setNotes] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api.barber.updateCustomer(id, { preferredStyle: style ?? d.data?.preferredStyle ?? '', notes: notes ?? d.data?.notes ?? '' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['customers'] });
      qc.invalidateQueries({ queryKey: ['customer', id] });
      toast(t('Mijoz kartasi saqlandi'));
      setStyle(null);
      setNotes(null);
    },
    onError: (e) => toast(errMsg(e)),
  });
  if (d.isLoading) return <Skeletons n={3} />;
  if (d.error || !d.data) return <QueryError error={d.error} retry={() => d.refetch()} />;
  const c = d.data;
  const h = c.habit;
  const today = dateKeyOf(new Date());
  const dirty = (style != null && style !== (c.preferredStyle ?? '')) || (notes != null && notes !== (c.notes ?? ''));
  const nextDate = h.nextDueOn && h.nextDueOn > today && h.nextDueOn <= addDays(today, 6) ? h.nextDueOn : today;
  const phone = c.phone ?? '';
  const ago = c.lastVisitAt ? dayShort(dateKeyOf(c.lastVisitAt)) : '–';
  return (
    <>
      <div className="ccard">
        <span className="av lg">{initials(c.name)}</span>
        <div className="grow">
          <h2>{c.name}</h2>
          <span className="num">{phone ? formatPhone(phone) : t('telefonsiz')}</span>
        </div>
      </div>
      <div className="cacts">
        <a href={phone ? `tel:${phone}` : undefined} aria-disabled={!phone}><Icon name="phone" />{t("Qo'ng'iroq")}</a>
        <a href={phone ? `https://t.me/${phone}` : undefined} target="_blank" rel="noreferrer" aria-disabled={!phone}><Icon name="send" />Telegram</a>
        <a href={phone ? `sms:${phone}?body=${encodeURIComponent(smsText(c.name))}` : undefined} aria-disabled={!phone}><Icon name="sms" />SMS</a>
      </div>
      <div className="habit">
        <div><b className="num">{c.visitsCount}</b><span>{t('tashrif')}</span></div>
        <div><b className="num">{ago}</b><span>{t('oxirgi marta')}</span></div>
        <div className={h.dueInDays != null && h.dueInDays < 0 ? 'due' : ''}>
          <b>{h.intervalDays ? rhythm(h.intervalDays) : '–'}</b>
          <span>{h.intervalDays ? (h.dueInDays != null && h.dueInDays < 0 ? dueLabel(h) : t('odatda keladi')) : t("odati hali noma'lum")}</span>
        </div>
      </div>
      {h.favorite && (
        <div className="box"><span>{t('Sevimli xizmat')}</span><b>{h.favorite.name}</b></div>
      )}
      <label className="box" style={{ display: 'block' }}>
        <span>{t('Soch turi')}</span>
        <input value={style ?? c.preferredStyle ?? ''} onChange={(e) => setStyle(e.target.value)} placeholder={t('Masalan: Fade 2')} />
      </label>
      <label className="box" style={{ display: 'block' }}>
        <span>{t('Usta eslatmasi')}</span>
        <textarea value={notes ?? c.notes ?? ''} onChange={(e) => setNotes(e.target.value)} placeholder={t('Masalan: yon tomonlari 2 mm, tepasi qaychida')} />
      </label>
      {dirty && <button type="button" className="cta ghost center" style={{ marginBottom: 14 }} disabled={save.isPending} onClick={() => save.mutate()}>{t('Saqlash')}</button>}
      {c.visits.length > 0 && (
        <>
          <div className="grp">{t('Tashriflar')}</div>
          <ul className="visits">
            {c.visits.map((v) => (
              <li key={v.id}>
                <span>
                  <strong className="num">{dayName(dateKeyOf(v.startsAt), today)}, {hm(minutesOf(v.startsAt))}</strong>
                  <small>{v.service} · {t(SOURCE_LABEL[v.source])}</small>
                </span>
                <span className={`tag ${v.status === 'COMPLETED' ? '' : v.status === 'NO_SHOW' ? 'red' : v.status === 'IN_PROGRESS' ? 'sms' : 'grey'}`}>{t(STATUS_LABEL[v.status])}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="sheet-save">
        <button
          type="button"
          className="cta center col"
          onClick={() => {
            close();
            openSheet((cl) => <AddSheet me={me} initialDate={nextDate} initial={{ phone, name: c.name, serviceId: h.favorite?.serviceId }} close={cl} />);
          }}
        >
          {t('Keyingi navbatga yozish')}{nextDate !== today && <small>{dayName(nextDate, today)}, {dayShort(nextDate)}</small>}
        </button>
      </div>
    </>
  );
}

/* ====================== settings ====================== */
function Row({ icon, title, sub, onClick, right, id }: { icon: string; title: string; sub?: string; onClick: () => void; right?: ReactNode; id?: string }) {
  return (
    <button type="button" className="account-row" onClick={onClick} id={id}>
      <Icon name={icon} className="sm" />
      <span className="grow"><strong>{title}</strong>{sub && <small>{sub}</small>}</span>
      {right ?? <Icon name="chevR" className="sm chev" />}
    </button>
  );
}

export function Settings({ me, onOpenTeam }: { me: BarberSelf; onOpenTeam: () => void }) {
  const { openSheet, toast } = useUi();
  const qc = useQueryClient();
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['meBarber'] });
    invalidateDay(qc);
  };
  const hours = useMutation({
    mutationFn: (v: { weekday: number; ranges: { startMin: number; endMin: number }[] }) => api.barber.putHours([v]),
    onSuccess: (r) => {
      refresh();
      if (r.outsideHours.length) openSheet((close) => <OutsideHoursSheet rows={r.outsideHours} close={close} />);
    },
    onError: (e) => toast(errMsg(e)),
  });
  const sms = useMutation({ mutationFn: (v: boolean) => api.barber.update({ smsFallback: v }), onSuccess: refresh, onError: (e) => toast(errMsg(e)) });
  const delOff = useMutation({ mutationFn: (id: string) => api.barber.delTimeOff(id), onSuccess: refresh, onError: (e) => toast(errMsg(e)) });
  const delSvc = useMutation({ mutationFn: (id: string) => api.barber.delService(id), onSuccess: refresh, onError: (e) => toast(errMsg(e)) });
  const shop = useQuery({ queryKey: ['shop'], queryFn: api.shop.mine });
  const today = dateKeyOf(new Date());
  const digestSub = me.digestMin != null ? t('Har kuni {time} da kunlik xulosa', { time: hm(me.digestMin) }) : t('Kunlik xulosa o\'chiq');

  return (
    <section className="pad">
      <p className="eyebrow">{me.displayName}</p>
      <h1 className="display">{t('Sozlamalar')}</h1>

      <div className="sect" style={{ marginTop: 12 }}>{t('Hisob')}</div>
      <AccountCard hideTelegram />

      <div className="sect">{t('Xabarlar')}</div>
      <div className="account">
        <Row icon="send" title={t('Telegram eslatmalar')} id="tg-row" sub={me.telegramLinked ? digestSub : t('Bot ulanmagan')} onClick={() => openSheet((close) => <TelegramSheet me={me} close={close} />)} />
        <div className="account-row">
          <Icon name="sms" className="sm" />
          <span className="grow"><strong>{t('Telegramsiz mijozlarga SMS')}</strong><small>{t('Eslatma 24 soat va 2 soat oldin boradi')}</small></span>
          <button type="button" className="sw" role="switch" aria-checked={me.smsFallback} aria-label={t('SMS zaxira kanali')} onClick={() => sms.mutate(!me.smsFallback)} />
        </div>
      </div>

      <div className="sect">{t('Sartaroshxona')}</div>
      <div className="account">
        <Row icon="store" title={shop.data ? shop.data.name : t('Jamoa bilan ishlash')} sub={shop.data ? t('Jamoa, umumiy jadval va Pro obuna') : t("Sartaroshxona yarating yoki kod bilan qo'shiling")} onClick={onOpenTeam} />
      </div>

      <div className="sect">{t('Ish vaqti')}</div>
      <div className="card">
        {[1, 2, 3, 4, 5, 6, 7].map((wd) => {
          const rows = me.hours.filter((h) => h.weekday === wd).sort((a, b) => a.startMin - b.startMin);
          return (
            <div className="row-c" key={wd}>
              <button type="button" className="grow" style={{ textAlign: 'left' }} onClick={() => openSheet((close) => <DayHoursSheet weekday={wd} rows={rows} close={close} onSaved={refresh} />)} aria-label={t("{day} ish vaqtini o'zgartirish", { day: weekdayName(wd) })}>
                <strong>{weekdayName(wd)}</strong>
                <small className="num">{rows.length ? rows.map((r) => `${hm(r.startMin)}–${hm(r.endMin)}`).join(', ') : t('Dam olish')}</small>
              </button>
              <button type="button" className="sw" role="switch" aria-checked={rows.length > 0} aria-label={t('{day} ish kuni', { day: weekdayName(wd) })} onClick={() => hours.mutate({ weekday: wd, ranges: rows.length ? [] : [{ startMin: 540, endMin: 1080 }] })} />
            </div>
          );
        })}
      </div>
      <button type="button" className="cta ghost center" onClick={() => openSheet((close) => <TimeOffSheet close={close} onSaved={refresh} />)}>
        <Icon name="coffee" className="sm" />{t("Tanaffus yoki band vaqt qo'shish")}
      </button>
      {me.timeOff.length > 0 && (
        <div className="card" style={{ marginTop: 14 }}>
          {me.timeOff.map((o) => (
            <div className="row-c" key={o.id}>
              <span className="grow">
                <strong>{o.reason || t('Band vaqt')}</strong>
                <small className="num">{dayName(dateKeyOf(o.startsAt), today)}, {hm(minutesOf(o.startsAt))}–{hm(minutesOf(o.endsAt))}</small>
              </span>
              <button type="button" className="mini" onClick={() => delOff.mutate(o.id)}>{t("O'chirish")}</button>
            </div>
          ))}
        </div>
      )}

      <div className="sect">{t('Xizmatlar')}</div>
      <div className="card">
        {me.services.length === 0 && <p className="muted" style={{ padding: '12px 0' }}>{t("Hali xizmat yo'q. Mijozlar yozila olishi uchun kamida bitta xizmat qo'shing.")}</p>}
        {me.services.map((s) => (
          <div className="row-c" key={s.id}>
            <span className="grow"><strong>{s.name}</strong><small>{durLabel(s.durationMin)} · <span className="num">{money(s.priceUzs)}</span></small></span>
            <button type="button" className="mini" onClick={() => delSvc.mutate(s.id)}>{t("O'chirish")}</button>
          </div>
        ))}
      </div>
      <button type="button" className="cta ghost center" onClick={() => openSheet((close) => <ServiceSheet close={close} onSaved={refresh} />)}>
        <Icon name="plus" className="sm" />{t("Xizmat qo'shish")}
      </button>
    </section>
  );
}

const DIGEST_TIMES = [420, 450, 480, 510, 540];

function TelegramSheet({ me, close }: { me: BarberSelf; close: () => void }) {
  const { toast, openSheet } = useUi();
  const qc = useQueryClient();
  const [waiting, setWaiting] = useState(false);
  const preview = useQuery({ queryKey: ['digest'], queryFn: api.barber.digest, refetchInterval: waiting ? 3000 : false });
  const [digestMin, setDigestMin] = useState<number | null>(me.digestMin);
  const [notifyNew, setNotifyNew] = useState(me.notifyNew);
  const [notifyCancel, setNotifyCancel] = useState(me.notifyCancel);
  const linked = preview.data?.linked ?? me.telegramLinked;

  const save = useMutation({
    mutationFn: (b: Partial<Pick<BarberSelf, 'digestMin' | 'notifyNew' | 'notifyCancel'>>) => api.barber.update(b),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['meBarber'] });
      qc.invalidateQueries({ queryKey: ['digest'] });
    },
    onError: (e) => toast(errMsg(e)),
  });
  const test = useMutation({
    mutationFn: api.barber.digestTest,
    onSuccess: () => toast(t('Xulosa Telegramga yuborildi')),
    onError: (e) => toast(errMsg(e)),
  });
  const link = useMutation({
    mutationFn: api.telegramLink,
    onSuccess: (r) => {
      if (r.linked) {
        qc.invalidateQueries({ queryKey: ['digest'] });
        qc.invalidateQueries({ queryKey: ['meBarber'] });
        qc.invalidateQueries({ queryKey: ['me'] });
        toast(t('Telegram ulandi.'));
      } else if (r.url) {
        setWaiting(true);
        openExternal(r.url);
      }
    },
    onError: (e) => toast(errMsg(e)),
  });
  const set = (b: Partial<Pick<BarberSelf, 'digestMin' | 'notifyNew' | 'notifyCancel'>>) => save.mutate(b);
  useEffect(() => {
    if (waiting && preview.data?.linked) {
      setWaiting(false);
      qc.invalidateQueries({ queryKey: ['meBarber'] });
      qc.invalidateQueries({ queryKey: ['me'] });
      toast(t('Telegram ulandi.'));
    }
  }, [waiting, preview.data?.linked, qc, toast]);

  return (
    <>
      <p className="eyebrow">{t('Sozlamalar')}</p>
      <h2>{t('Telegram eslatmalar')}</h2>
      <div className={`tgcard ${linked ? '' : 'off'}`}>
        <span className="tgic"><Icon name="send" className="sm" /></span>
        <span className="grow">
          <strong>{linked ? t('Navbat boti ulangan') : t('Bot ulanmagan')}</strong>
          <small className="muted">{linked ? t('Eslatmalar shu chatga keladi') : t('Ulang: kunlik jadval va yangi navbatlar Telegramga keladi')}</small>
        </span>
        {linked ? (
          <button type="button" className="mini quiet" onClick={() => openSheet((cl) => <UnlinkSheet close={cl} />)}>{t('Uzish')}</button>
        ) : (
          <button type="button" className="mini strong" disabled={link.isPending} onClick={() => link.mutate()}>{waiting ? t('Qayta ochish') : t('Ulash')}</button>
        )}
      </div>

      <p className="bubble-l">{t('XABAR NAMUNASI')}</p>
      <div className="bubble">
        {preview.data?.text ?? t('Yuklanmoqda...')}
        <time className="num">{hm(digestMin ?? 510)}</time>
      </div>

      <div className="sect" style={{ marginTop: 0 }}>{t('Qachon xabar kelsin')}</div>
      <div className="account">
        <div className="account-row">
          <Icon name="sun" className="sm" />
          <span className="grow"><strong>{t('Ertalabki xulosa')}</strong><small>{t("Bugungi navbatlar va bo'sh oynalar")}</small></span>
          <button type="button" className="sw" role="switch" aria-checked={digestMin != null} aria-label={t('Ertalabki xulosa')} onClick={() => { const v = digestMin == null ? 510 : null; setDigestMin(v); set({ digestMin: v }); }} />
        </div>
        {digestMin != null && (
          <div className="times5" style={{ paddingBottom: 12 }}>
            {DIGEST_TIMES.map((m) => (
              <button key={m} type="button" className="chip num" aria-pressed={digestMin === m} onClick={() => { setDigestMin(m); set({ digestMin: m }); }}>{hm(m)}</button>
            ))}
          </div>
        )}
        <div className="account-row">
          <Icon name="plus" className="sm" />
          <span className="grow"><strong>{t('Yangi navbat')}</strong><small>{t('Mijoz ilovadan yozilsa yoki vaqtni ko\'chirsa')}</small></span>
          <button type="button" className="sw" role="switch" aria-checked={notifyNew} aria-label={t('Yangi navbat')} onClick={() => { setNotifyNew(!notifyNew); set({ notifyNew: !notifyNew }); }} />
        </div>
        <div className="account-row">
          <Icon name="bell" className="sm" />
          <span className="grow"><strong>{t('Bekor qilinganda')}</strong><small>{t("Bo'shagan vaqtni darhol bilasiz")}</small></span>
          <button type="button" className="sw" role="switch" aria-checked={notifyCancel} aria-label={t('Bekor qilinganda')} onClick={() => { setNotifyCancel(!notifyCancel); set({ notifyCancel: !notifyCancel }); }} />
        </div>
      </div>
      <div className="stack" style={{ marginTop: 14 }}>
        <button type="button" className="cta ghost center" disabled={!linked || test.isPending} onClick={() => test.mutate()}>
          <Icon name="send" className="sm" />{t('Hozir yuborib ko\'rish')}
        </button>
        <button type="button" className="cta center" onClick={close}>{t('Tayyor')}</button>
      </div>
    </>
  );
}

function TimeInput({ value, onChange, label }: { value: number; onChange: (m: number) => void; label: string }) {
  return (
    <label className="fld" style={{ flex: 1, margin: 0 }}>
      <span>{label}</span>
      <input type="time" step={300} value={hm(value)} onChange={(e) => e.target.value && onChange(parseHM(e.target.value))} />
    </label>
  );
}

function DayHoursSheet({ weekday, rows, close, onSaved }: { weekday: number; rows: { startMin: number; endMin: number }[]; close: () => void; onSaved: () => void }) {
  const { toast, openSheet } = useUi();
  const [ranges, setRanges] = useState(rows.length ? rows.map((r) => ({ ...r })) : [{ startMin: 540, endMin: 1080 }]);
  const save = useMutation({
    mutationFn: () => api.barber.putHours([{ weekday, ranges }]),
    onSuccess: (r) => {
      onSaved();
      if (r.outsideHours.length) openSheet((c) => <OutsideHoursSheet rows={r.outsideHours} close={c} />);
      else {
        close();
        toast(t('Ish vaqti saqlandi'));
      }
    },
  });
  const set = (i: number, patch: Partial<{ startMin: number; endMin: number }>) => setRanges((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const invalid = ranges.some((r) => r.endMin <= r.startMin);
  return (
    <>
      <h2>{weekdayName(weekday)}</h2>
      <p className="muted" style={{ marginBottom: 12 }}>{t("Tanaffus uchun ish vaqtini ikki qismga bo'ling.")}</p>
      {ranges.map((r, i) => (
        <div key={i} style={{ display: 'flex', gap: 10, alignItems: 'flex-end', marginBottom: 12 }}>
          <TimeInput label={t('Dan')} value={r.startMin} onChange={(m) => set(i, { startMin: m })} />
          <TimeInput label={t('Gacha')} value={r.endMin} onChange={(m) => set(i, { endMin: m })} />
          {ranges.length > 1 && <button type="button" className="mini" onClick={() => setRanges((rs) => rs.filter((_, j) => j !== i))}>{t("O'chirish")}</button>}
        </div>
      ))}
      {ranges.length < 3 && (
        <button type="button" className="mini" style={{ marginBottom: 14 }} onClick={() => setRanges((rs) => [...rs, { startMin: Math.min(rs[rs.length - 1].endMin + 60, 1380), endMin: Math.min(rs[rs.length - 1].endMin + 240, 1440) }])}>
          {t("Yana oraliq qo'shish")}
        </button>
      )}
      {invalid && <p className="err" role="alert">{t("Tugash vaqti boshlanishidan keyin bo'lishi kerak.")}</p>}
      {save.error && <p className="err" role="alert">{errMsg(save.error)}</p>}
      <button type="button" className="cta center" disabled={invalid || save.isPending} onClick={() => save.mutate()}>{t('Saqlash')}</button>
    </>
  );
}

function OutsideHoursSheet({ rows, close }: { rows: { id: string; startsAt: string; customer: string }[]; close: () => void }) {
  const today = dateKeyOf(new Date());
  return (
    <>
      <h2>{t('Ish vaqtidan tashqarida navbatlar bor')}</h2>
      <p className="muted" style={{ marginBottom: 12 }}>{t("Yangi ish vaqti saqlandi, lekin bu navbatlar unga tushmaydi. Mijozlar bilan kelishib oling yoki navbatni o'zingiz bekor qiling.")}</p>
      <div className="sum">
        {rows.map((r) => (
          <div className="r" key={r.id}><span>{dayName(dateKeyOf(r.startsAt), today)}, <span className="num">{hm(minutesOf(r.startsAt))}</span></span><b>{r.customer}</b></div>
        ))}
      </div>
      <button type="button" className="cta center" onClick={close}>{t('Tushunarli')}</button>
    </>
  );
}

function TimeOffSheet({ close, onSaved }: { close: () => void; onSaved: () => void }) {
  const { toast } = useUi();
  const today = dateKeyOf(new Date());
  const [date, setDate] = useState(today);
  const [from, setFrom] = useState(13 * 60);
  const [to, setTo] = useState(14 * 60);
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () => api.barber.addTimeOff({ startsAt: localToIso(date, from), endsAt: localToIso(date, to), reason: reason.trim() || undefined }),
    onSuccess: () => {
      onSaved();
      close();
      toast(t("Band vaqt qo'shildi"));
    },
  });
  const clash = save.error instanceof ApiError && Array.isArray(save.error.body?.bookings) ? (save.error.body!.bookings as { id: string; startsAt: string; customer: string }[]) : [];
  return (
    <>
      <h2>{t('Tanaffus yoki band vaqt')}</h2>
      <fieldset><legend>{t('Kun')}</legend><DayStrip selected={date} today={today} onSelect={setDate} /></fieldset>
      <div style={{ display: 'flex', gap: 10, marginBottom: 12 }}>
        <TimeInput label={t('Dan')} value={from} onChange={setFrom} />
        <TimeInput label={t('Gacha')} value={to} onChange={setTo} />
      </div>
      <label className="fld"><span>{t('Sabab (ixtiyoriy)')}</span><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('Masalan: tushlik')} /></label>
      {to <= from && <p className="err" role="alert">{t("Tugash vaqti boshlanishidan keyin bo'lishi kerak.")}</p>}
      {save.error && (
        <p className="err" role="alert">
          {errMsg(save.error)}
          {clash.map((c) => <span key={c.id} style={{ display: 'block' }}>{hm(minutesOf(c.startsAt))}, {c.customer}</span>)}
        </p>
      )}
      <button type="button" className="cta center" disabled={to <= from || save.isPending} onClick={() => save.mutate()}>{t('Saqlash')}</button>
    </>
  );
}

function ServiceSheet({ close, onSaved }: { close: () => void; onSaved: () => void }) {
  const { toast } = useUi();
  const [name, setName] = useState('');
  const [dur, setDur] = useState(30);
  const [price, setPrice] = useState('');
  const save = useMutation({
    mutationFn: () => api.barber.addService({ name: name.trim(), durationMin: dur, priceUzs: Number(digits(price)) }),
    onSuccess: () => {
      onSaved();
      close();
      toast(t("Xizmat qo'shildi"));
    },
  });
  return (
    <>
      <h2>{t('Yangi xizmat')}</h2>
      <label className="fld"><span>{t('Nomi')}</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('Masalan: Soch olish')} /></label>
      <fieldset>
        <legend>{t('Davomiyligi')}</legend>
        <div className="chips">
          {[15, 20, 30, 40, 45, 60, 90].map((d) => (
            <button key={d} type="button" className="chip num" aria-pressed={dur === d} onClick={() => setDur(d)}>{t('{n} daq', { n: d })}</button>
          ))}
        </div>
      </fieldset>
      <label className="fld"><span>{t("Narxi (so'm)")}</span><input inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="60000" /></label>
      {save.error && <p className="err" role="alert">{errMsg(save.error)}</p>}
      <button type="button" className="cta center" disabled={name.trim().length < 2 || !digits(price) || save.isPending} onClick={() => save.mutate()}>{t('Saqlash')}</button>
    </>
  );
}

export { useBusy };
