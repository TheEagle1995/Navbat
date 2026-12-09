import { useDeferredValue, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, BarberSelf, BookingStatus, BookingView, CustomerRow, errMsg } from './api';
import {
  addDays,
  dateKeyOf,
  dayName,
  dayShort,
  digits,
  weekdayName,
  durLabel,
  freeRanges,
  hm,
  isoWeekday,
  localToIso,
  minutesOf,
  money,
  moneyShort,
  formatPhone,
  parseHM,
  Range,
  subtract,
  validPhone,
} from './lib';
import { AccountCard } from './account';
import { haptic } from './telegram';
import { DayStrip, Empty, Icon, QueryError, Skeletons, useUi } from './ui';
import { t, tk } from './i18n';

const PX = 1.8;
const VIA = { call: tk("Qo'ng'iroq"), chat: tk('Yozdi'), walk: tk('Keldi') } as const;
type Via = keyof typeof VIA;
const SOURCE_LABEL = { ONLINE: tk('Online'), MANUAL: tk("Qo'lda"), WALK_IN: tk('Walk-in') } as const;
const STATUS_LABEL: Record<BookingStatus, string> = {
  PENDING: tk('Kutilmoqda'),
  CONFIRMED: tk('Kutilmoqda'),
  IN_PROGRESS: tk('Jarayonda'),
  COMPLETED: tk('Tugadi'),
  CANCELLED: tk('Bekor'),
  NO_SHOW: tk('Kelmadi'),
};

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

/** Stats cell: "6:30" (hours) or "45" (minutes), so it never pushes into the next column. */
const clock = (min: number) => (min >= 60 ? `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}` : String(min));

/** Big countdown on the "now" card: minutes under an hour, otherwise hours:minutes. */
function Countdown({ min }: { min: number }) {
  const m = Math.max(0, min);
  return m < 60 ? (
    <div className="big num">{m}<small> {t('daq')}</small></div>
  ) : (
    <div className="big num">{clock(m)}<small> {t('soat')}</small></div>
  );
}

/* ====================== daily plan ====================== */
/** `asBarberId`: the shop owner is working a team member's day (owner-only on the server). */
export function Plan({ me, asBarberId }: { me: BarberSelf; asBarberId?: string }) {
  const { openSheet, toast } = useUi();
  const qc = useQueryClient();
  const today = dateKeyOf(new Date());
  const [date, setDate] = useState(today);
  const now = useNowMin();
  const day = useQuery({ queryKey: ['plan', asBarberId ?? 'me', date], queryFn: () => api.barber.day(date, asBarberId), refetchInterval: 30_000 });
  const tlRef = useRef<HTMLDivElement>(null);
  // The action dock floats in the app shell above the tab bar, outside the scrolling view.
  const [dockHost, setDockHost] = useState<Element | null>(null);
  useEffect(() => setDockHost(document.querySelector('.phone')), []);
  const scrolled = useRef<string | null>(null);

  const isToday = date === today;
  const wd = isoWeekday(date);
  const bookings = (day.data?.bookings ?? []).filter((b) => b.status !== 'CANCELLED');
  const live = bookings.filter((b) => b.status !== 'NO_SHOW');
  const hours: Range[] = me.hours.filter((h) => h.weekday === wd).map((h) => ({ start: h.startMin, end: h.endMin }));
  const off = me.timeOff
    .filter((t) => dateKeyOf(t.startsAt) <= date && dateKeyOf(t.endsAt) >= date)
    .map((t) => ({
      start: dateKeyOf(t.startsAt) < date ? 0 : minutesOf(t.startsAt),
      end: dateKeyOf(t.endsAt) > date ? 1440 : minutesOf(t.endsAt),
      reason: t.reason,
    }));
  const busy: Range[] = [...off, ...live.map((b) => ({ start: minutesOf(b.startsAt), end: minutesOf(b.endsAt) }))];
  const free = freeRanges(hours, busy)
    .map((r) => ({ start: isToday ? Math.max(r.start, now) : r.start, end: r.end }))
    .filter((r) => r.end > r.start);
  const freeMin = free.reduce((s, r) => s + (r.end - r.start), 0);

  const allHours = me.hours.length ? me.hours : [{ weekday: 1, startMin: 540, endMin: 1080 }];
  const START = Math.floor(Math.min(...allHours.map((h) => h.startMin)) / 60) * 60;
  const END = Math.ceil(Math.max(...allHours.map((h) => h.endMin)) / 60) * 60;

  useEffect(() => {
    if (!isToday || !day.isSuccess || scrolled.current === date || !tlRef.current) return;
    scrolled.current = date;
    document.getElementById('view')?.scrollTo({ top: Math.max(0, tlRef.current.offsetTop + (now - START) * PX - 230) });
  }, [isToday, day.isSuccess, date, now, START]);

  const setStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: BookingStatus }) => api.bookings.status(id, status),
    onSuccess: (_r, v) => {
      qc.invalidateQueries({ queryKey: ['plan'] });
      qc.invalidateQueries({ queryKey: ['customers'] });
      const done = { IN_PROGRESS: tk('Boshlandi'), COMPLETED: tk('Tugadi'), NO_SHOW: tk('Kelmadi deb belgilandi'), CONFIRMED: tk('Navbat qaytarildi'), PENDING: '', CANCELLED: tk('Navbat bekor qilindi') }[v.status];
      if (done) toast(t(done));
    },
    onError: (e) => toast(errMsg(e)),
  });

  const prog = isToday ? bookings.find((b) => b.status === 'IN_PROGRESS') : undefined;
  const next = isToday
    ? bookings
        .filter((b) => (b.status === 'CONFIRMED' || b.status === 'PENDING') && minutesOf(b.startsAt) >= now - 5)
        .sort((a, b) => (a.startsAt < b.startsAt ? -1 : 1))[0]
    : undefined;

  const openAdd = (initial?: { timeMin?: number; phone?: string; name?: string }) =>
    openSheet((close) => <AddSheet me={me} asBarberId={asBarberId} initialDate={date < today ? today : date} initial={initial} close={close} />);

  let closed: Range[] = [{ start: START, end: END }];
  for (const h of hours) closed = subtract(closed, h);

  const hasHoursToday = hours.length > 0;
  return (
    <>
      <section className="pad">
        <h1 className="display">{dayName(date, today)}</h1>
        <p className="sub">{dayShort(date)}</p>
        <DayStrip selected={date} today={today} onSelect={setDate} isOff={(k) => !me.hours.some((h) => h.weekday === isoWeekday(k))} />
        <div className="stats">
          <div><b className="num">{day.data?.summary.count ?? '-'}</b><span>{t('navbat')}</span></div>
          <div><b className="num">{hasHoursToday ? clock(freeMin) : '-'}</b><span>{freeMin >= 60 ? t("soat bo'sh") : t("daq bo'sh")}</span></div>
          <div><b className="num">{moneyShort(day.data?.summary.incomeUzs ?? 0)}</b><span>{t("so'm tushum")}</span></div>
        </div>

        {(day.data?.summary.waiting ?? 0) > 0 && (
          <p className="note"><Icon name="bell" className="sm" /><span>{t("{n} mijoz bu kunga kutish ro'yxatida. Navbat bekor qilinsa, ularga avtomatik xabar boradi.", { n: day.data!.summary.waiting ?? 0 })}</span></p>
        )}
        {(prog || next) && (
          <div className="now">
            {prog && (
              <>
                <div className="row">
                  <div>
                    <small>{t("Hozir stulda")}</small>
                    <strong>{prog.customer.name}</strong>
                    <span style={{ color: '#C8D0E6' }}>{prog.service.name}, {t('{time} gacha', { time: hm(minutesOf(prog.endsAt)) })}</span>
                  </div>
                  <Countdown min={minutesOf(prog.endsAt) - now} />
                </div>
                <div className="btns">
                  <button type="button" className="btn" onClick={() => setStatus.mutate({ id: prog.id, status: 'COMPLETED' })}>{t("Tugatdim")}</button>
                </div>
              </>
            )}
            {next && (
              <>
                <div className="row">
                  <div>
                    <small>{t("Keyingi mijoz")}</small>
                    <strong>{next.customer.name}</strong>
                    <span style={{ color: '#C8D0E6' }}>{next.service.name}, {hm(minutesOf(next.startsAt))}</span>
                  </div>
                  <Countdown min={minutesOf(next.startsAt) - now} />
                </div>
                <div className="btns">
                  <button type="button" className="btn" onClick={() => setStatus.mutate({ id: next.id, status: 'IN_PROGRESS' })}>{t("Keldi, boshlayman")}</button>
                  <button type="button" className="btn o" onClick={() => setStatus.mutate({ id: next.id, status: 'NO_SHOW' })}>{t("Kelmadi")}</button>
                </div>
              </>
            )}
          </div>
        )}
        {day.isLoading && <Skeletons n={2} />}
        {day.error && <QueryError error={day.error} retry={() => day.refetch()} />}
        {!hasHoursToday && bookings.length === 0 && day.isSuccess && (
          <Empty title={t("Bu kun dam olish kuni")}>{t("Ish vaqtini Sozlamalar bo'limida o'zgartirishingiz mumkin.")}</Empty>
        )}
      </section>

      {(hasHoursToday || bookings.length > 0) && (
        <div className="tl" ref={tlRef} style={{ height: (END - START) * PX }}>
          {Array.from({ length: (END - START) / 60 + 1 }, (_, i) => START + i * 60).map((t) => (
            <div key={t} className="hr" style={{ top: (t - START) * PX }}><span>{hm(t)}</span></div>
          ))}
          {closed.map((r) => (
            <div key={`c${r.start}`} className="closed" style={{ top: (r.start - START) * PX, height: (r.end - r.start) * PX }}>
              {!hasHoursToday ? t("Dam olish kuni") : r.start > START && r.end < END ? t("Tanaffus") : ''}
            </div>
          ))}
          {off.map((r, i) => (
            <div key={`o${i}`} className="closed" style={{ top: (r.start - START) * PX, height: (r.end - r.start) * PX }}>{r.reason || t("Band vaqt")}</div>
          ))}
          {free.map((r) => {
            const s0 = Math.ceil(r.start / 15) * 15;
            if (r.end - r.start < 20 || r.end - s0 < 20) return null;
            return (
              <button key={`g${r.start}`} type="button" className="gap" style={{ top: (r.start - START) * PX + 2, height: (r.end - r.start) * PX - 4 }} onClick={() => openAdd({ timeMin: s0 })} aria-label={t("Bo'sh vaqt {time} dan, navbat qo'shish", { time: hm(r.start) })}>
                <Icon name="plus" className="sm" />{t("Bo'sh")}, {durLabel(r.end - r.start)}
              </button>
            );
          })}
          {bookings.map((b) => {
            const s = minutesOf(b.startsAt);
            const e = minutesOf(b.endsAt);
            const cls = b.status === 'IN_PROGRESS' ? 'prog' : b.status === 'COMPLETED' ? 'done' : b.status === 'NO_SHOW' ? 'miss' : '';
            const tight = e - s < 30;
            return (
              <button key={b.id} type="button" className={`bk ${cls} ${tight ? 'tight' : ''}`} style={{ top: (s - START) * PX + 1, height: (e - s) * PX - 2 }} onClick={() => openSheet((close) => <BookingSheet booking={b} close={close} />)}>
                <strong>{b.customer.name}</strong>
                <span className="num">{tight ? hm(s) : `${hm(s)}–${hm(e)}, ${b.service.name}`}</span>
              </button>
            );
          })}
          {isToday && now >= START && now <= END && (
            <div className="nowline" style={{ top: (now - START) * PX }}><i /><span>{hm(now)}</span></div>
          )}
        </div>
      )}

      {dockHost &&
        createPortal(
          <div className="fabs">
            <div className="dock" role="group" aria-label={t("Navbat qo'shish")}>
              <button type="button" className="fab alt" onClick={() => openSheet((close) => <WalkInSheet me={me} asBarberId={asBarberId} close={close} />)}>
                <Icon name="walk" />{t("Hozir keldi")}
              </button>
              <button type="button" className="fab main" onClick={() => openAdd()}>
                <Icon name="plus" />{t("Navbat")}
              </button>
            </div>
          </div>,
          dockHost,
        )}
    </>
  );
}

/* ====================== sheets ====================== */
function BookingSheet({ booking: b, close }: { booking: BookingView; close: () => void }) {
  const { toast } = useUi();
  const qc = useQueryClient();
  const today = dateKeyOf(new Date());
  const m = useMutation({
    mutationFn: (status: BookingStatus) => api.bookings.status(b.id, status),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['plan'] });
      qc.invalidateQueries({ queryKey: ['customers'] });
      close();
    },
    onError: (e) => toast(errMsg(e)),
  });
  const act = (label: string, status: BookingStatus, kind: 'main' | 'ghost' | 'danger' = 'ghost') => (
    <button type="button" key={status} className={`cta ${kind === 'main' ? '' : kind === 'danger' ? 'ghost' : 'ghost'} center`} style={kind === 'danger' ? { color: 'var(--red)' } : undefined} disabled={m.isPending} onClick={() => m.mutate(status)}>
      {label}
    </button>
  );
  return (
    <>
      <h2>{b.customer.name}</h2>
      <div className="sum">
        <div className="r"><span>{t("Vaqt")}</span><b className="num">{dayName(dateKeyOf(b.startsAt), today)}, {hm(minutesOf(b.startsAt))}–{hm(minutesOf(b.endsAt))}</b></div>
        <div className="r"><span>{t("Xizmat")}</span><b>{b.service.name}</b></div>
        <div className="r"><span>{t("Narx")}</span><b className="num">{money(b.priceUzs)}</b></div>
        <div className="r"><span>{t("Holat")}</span><b>{t(STATUS_LABEL[b.status])}</b></div>
        <div className="r"><span>{t("Qanday yozilgan")}</span><b>{t(SOURCE_LABEL[b.source])}</b></div>
        {b.notes && <div className="r"><span>{t("Izoh")}</span><b>{b.notes}</b></div>}
      </div>
      <div className="stack">
        {b.customer.phone && (
          <a className="cta ghost center" style={{ textDecoration: 'none' }} href={`tel:${b.customer.phone}`}>
            <Icon name="phone" className="sm" />{t("Qo'ng'iroq qilish")}
          </a>
        )}
        {(b.status === 'CONFIRMED' || b.status === 'PENDING') && (
          <>
            <button type="button" className="cta center" disabled={m.isPending} onClick={() => m.mutate('IN_PROGRESS')}>{t("Boshlash")}</button>
            {act(t('Kelmadi'), 'NO_SHOW')}
            {act(t('Navbatni bekor qilish'), 'CANCELLED', 'danger')}
          </>
        )}
        {b.status === 'IN_PROGRESS' && <button type="button" className="cta center" disabled={m.isPending} onClick={() => m.mutate('COMPLETED')}>{t("Tugatdim")}</button>}
        {b.status === 'NO_SHOW' && act(t('Navbatni qaytarish'), 'CONFIRMED')}
      </div>
    </>
  );
}

function ServiceChips({ me, value, onChange }: { me: BarberSelf; value: string; onChange: (id: string) => void }) {
  return (
    <div className="chips">
      {me.services.map((s) => (
        <button key={s.id} type="button" className="chip" aria-pressed={s.id === value} onClick={() => onChange(s.id)}>
          {s.name} <small className="num">{t('{n} daq', { n: s.durationMin })}</small>
        </button>
      ))}
    </div>
  );
}

function AddSheet({
  me,
  asBarberId,
  initialDate,
  initial,
  close,
}: {
  me: BarberSelf;
  asBarberId?: string;
  initialDate: string;
  initial?: { timeMin?: number; phone?: string; name?: string };
  close: () => void;
}) {
  const { toast } = useUi();
  const qc = useQueryClient();
  const today = dateKeyOf(new Date());
  const [phone, setPhone] = useState(initial?.phone ?? '');
  const [name, setName] = useState(initial?.name ?? '');
  const [svcId, setSvcId] = useState(me.services[0]?.id ?? '');
  const [date, setDate] = useState(initialDate);
  const [time, setTime] = useState<number | null>(initial?.timeMin ?? null);
  const [via, setVia] = useState<Via>('call');
  const [err, setErr] = useState('');
  const [suggest, setSuggest] = useState<string | null>(null);

  const slots = useQuery({ queryKey: ['slots', me.id, date, svcId], queryFn: () => api.barbers.slots(me.id, date, svcId), enabled: !!svcId });

  const d9 = digits(phone).length >= 9 ? digits(phone).slice(-9) : '';
  const found = useQuery({ queryKey: ['customers', asBarberId ?? 'me', d9], queryFn: () => api.barber.customers(d9, asBarberId), enabled: d9.length === 9 });
  const match: CustomerRow | undefined = found.data?.find((c) => c.phone && digits(c.phone).endsWith(d9));
  const detail = useQuery({ queryKey: ['customer', match?.id], queryFn: () => api.barber.customer(match!.id, asBarberId), enabled: !!match });
  const lastSvc = detail.data?.history[0];
  useEffect(() => {
    if (match && !name.trim()) setName(match.name);
  }, [match, name]);

  const save = useMutation({
    mutationFn: () =>
      api.barber.addManual({
        customerName: name.trim() || undefined,
        phone: phone.trim() || undefined,
        serviceId: svcId,
        startsAt: localToIso(date, time!),
        source: via === 'walk' ? 'WALK_IN' : 'MANUAL',
      }, asBarberId),
    onSuccess: (b) => {
      haptic('success');
      qc.invalidateQueries({ queryKey: ['plan'] });
      qc.invalidateQueries({ queryKey: ['customers'] });
      qc.invalidateQueries({ queryKey: ['slots'] });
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
    if (phone.trim() && !validPhone(phone)) return setErr(t("Telefon raqami noto'g'ri. 9 ta raqam kerak, masalan +998 90 123 45 67."));
    if (time == null) return setErr(t("Vaqtni tanlang yoki boshqa vaqt kiriting."));
    save.mutate();
  };

  return (
    <>
      <h2>{t("Yangi navbat")}</h2>
      <label className="fld">
        <span>{t("Telefon (ixtiyoriy)")}</span>
        <input type="tel" inputMode="tel" autoComplete="off" placeholder="+998 90 123 45 67" value={phone} onChange={(e) => setPhone(e.target.value)} />
      </label>
      {match && (
        <div className="hint">
          <span><strong>{match.name}</strong>, {t('{n} tashrif', { n: match.visitsCount })}{match.preferredStyle ? `. ${match.preferredStyle}` : ''}{match.noShowCount > 0 ? `. ${t('{n} marta kelmagan', { n: match.noShowCount })}` : ''}</span>
          {lastSvc && me.services.some((s) => s.id === lastSvc.serviceId) && (
            <button type="button" className="mini" onClick={() => setSvcId(lastSvc.serviceId)}>{t('Avvalgidek')}: {lastSvc.service}</button>
          )}
        </div>
      )}
      <label className="fld">
        <span>{t("Ism (ixtiyoriy)")}</span>
        <input autoComplete="off" placeholder={t("Mijoz ismi")} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      {!phone.trim() && <p className="muted" style={{ margin: '-4px 0 12px', fontSize: 14 }}>{t("Telefonsiz navbatga eslatma bormaydi va u mijoz kartasiga bog'lanmaydi.")}</p>}
      <fieldset><legend>{t("Xizmat")}</legend><ServiceChips me={me} value={svcId} onChange={(id) => { setSvcId(id); setTime(null); }} /></fieldset>
      <fieldset>
        <legend>{t("Kun")}</legend>
        <DayStrip selected={date} today={today} onSelect={(k) => { setDate(k); setTime(null); }} isOff={(k) => !me.hours.some((h) => h.weekday === isoWeekday(k))} disableOff />
      </fieldset>
      <fieldset>
        <legend>{t("Vaqt")}</legend>
        <div className="times">
          {slots.data?.slots.map((s) => (
            <button key={s.startMin} type="button" className="chip num" aria-pressed={time === s.startMin} onClick={() => setTime(s.startMin)}>{hm(s.startMin)}</button>
          ))}
          {slots.data && slots.data.slots.length === 0 && <div className="muted" style={{ gridColumn: '1/-1' }}>{t("Bu kunda bo'sh vaqt yo'q. Boshqa kun yoki vaqt tanlang.")}</div>}
        </div>
        <label className="inl">
          {t('Boshqa vaqt')}
          <input type="time" step={300} value={time != null ? hm(time) : ''} onChange={(e) => e.target.value && setTime(parseHM(e.target.value))} />
        </label>
      </fieldset>
      <fieldset>
        <legend>{t("Qanday bog'landi")}</legend>
        <div className="seg3">
          {(Object.keys(VIA) as Via[]).map((k) => (
            <button key={k} type="button" className="chip" aria-pressed={via === k} onClick={() => setVia(k)}>{t(VIA[k])}</button>
          ))}
        </div>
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
      <button type="button" className="cta center" disabled={save.isPending} onClick={submit}>{t("Navbatni saqlash")}</button>
    </>
  );
}

function WalkInSheet({ me, asBarberId, close }: { me: BarberSelf; asBarberId?: string; close: () => void }) {
  const { toast } = useUi();
  const qc = useQueryClient();
  const [svcId, setSvcId] = useState(me.services[0]?.id ?? '');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const m = useMutation({
    mutationFn: () => api.barber.walkIn({ serviceId: svcId, customerName: name.trim() || undefined, phone: phone.trim() || undefined }, asBarberId),
    onSuccess: (b) => {
      haptic('success');
      qc.invalidateQueries({ queryKey: ['plan'] });
      qc.invalidateQueries({ queryKey: ['customers'] });
      close();
      toast(t("Navbatga qo'yildi: {time}", { time: hm(minutesOf(b.startsAt)) }));
    },
  });
  return (
    <>
      <h2>{t("Hozir keldi")}</h2>
      <p className="muted" style={{ marginBottom: 12 }}>{t("Mijoz eng yaqin bo'sh vaqtga qo'yiladi.")}</p>
      <label className="fld"><span>{t("Telefon (ixtiyoriy)")}</span><input type="tel" inputMode="tel" placeholder="+998 90 123 45 67" value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
      <label className="fld"><span>{t("Ism (ixtiyoriy)")}</span><input placeholder={t("Mijoz ismi")} value={name} onChange={(e) => setName(e.target.value)} /></label>
      <fieldset><legend>{t("Xizmat")}</legend><ServiceChips me={me} value={svcId} onChange={setSvcId} /></fieldset>
      {m.error && <p className="err" role="alert">{errMsg(m.error)}</p>}
      <button type="button" className="cta center" disabled={m.isPending || !svcId} onClick={() => m.mutate()}>{t("Navbatga qo'yish")}</button>
    </>
  );
}

/* ====================== customers ====================== */
export function Customers({ me }: { me: BarberSelf }) {
  const { openSheet } = useUi();
  const [q, setQ] = useState('');
  const dq = useDeferredValue(q);
  const list = useQuery({ queryKey: ['customers', dq], queryFn: () => api.barber.customers(dq.trim() || undefined) });
  const ago = (iso: string | null) => {
    if (!iso) return t('hali kelmagan');
    const n = Math.round((new Date(dateKeyOf(new Date())).getTime() - new Date(dateKeyOf(iso)).getTime()) / 864e5);
    return n <= 0 ? t('bugun') : n === 1 ? t('kecha') : t('{n} kun oldin', { n });
  };
  return (
    <section className="pad">
      <h1 className="display">{t("Mijozlar")}</h1>
      <p className="sub">{t("Sizning mijozlar bazangiz")}</p>
      <label className="search">
        <Icon name="search" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Ism yoki telefon")} inputMode="search" aria-label={t("Mijoz qidirish")} />
      </label>
      {list.isLoading && <Skeletons />}
      {list.error && <QueryError error={list.error} retry={() => list.refetch()} />}
      {list.data?.length === 0 && <Empty title={t("Mijoz topilmadi")}>{t("Yangi mijozni navbat qo'shganda kiritasiz.")}</Empty>}
      {list.data?.map((c) => (
        <button key={c.id} type="button" className="row-c" onClick={() => openSheet((close) => <CustomerSheet me={me} id={c.id} close={close} />)}>
          <span className="av">{c.name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}</span>
          <span className="grow">
            <strong>{c.name}</strong>
            <small className="num">{c.phone ? formatPhone(c.phone) : t('telefonsiz')}</small>
            <small>{t('{n} tashrif', { n: c.visitsCount })}, {t('oxirgisi')} {ago(c.lastVisitAt)}{c.noShowCount > 0 ? `, ${t('{n} marta kelmagan', { n: c.noShowCount })}` : ''}</small>
          </span>
          {c.reminderChannel && <span className={`tag ${c.reminderChannel === 'SMS' ? 'sms' : ''}`}>{c.reminderChannel === 'SMS' ? 'SMS' : t("Telegram")}</span>}
        </button>
      ))}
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
      close();
      toast(t("Mijoz kartasi saqlandi"));
    },
    onError: (e) => toast(errMsg(e)),
  });
  if (d.isLoading) return <Skeletons n={2} />;
  if (d.error || !d.data) return <QueryError error={d.error} retry={() => d.refetch()} />;
  const c = d.data;
  return (
    <>
      <h2>{c.name}</h2>
      <div className="sum">
        <div className="r"><span>{t("Telefon")}</span><b className="num">{c.phone ? formatPhone(c.phone) : t("yo'q")}</b></div>
        <div className="r"><span>{t("Tashriflar")}</span><b>{t('{n} ta', { n: c.visitsCount })}</b></div>
        {c.noShowCount > 0 && <div className="r"><span>{t("Kelmagan")}</span><b style={{ color: 'var(--red)' }}>{t('{n} marta', { n: c.noShowCount })}</b></div>}
        <div className="r"><span>{t("Eslatma kanali")}</span><b>{c.reminderChannel === 'TELEGRAM' ? t("Telegram") : c.reminderChannel === 'SMS' ? 'SMS' : t("Yo'q")}</b></div>
      </div>
      <label className="fld"><span>{t("Soch turi")}</span><input value={style ?? c.preferredStyle ?? ''} onChange={(e) => setStyle(e.target.value)} placeholder={t("Masalan: Fade 2")} /></label>
      <label className="fld"><span>{t("Izoh")}</span><textarea value={notes ?? c.notes ?? ''} onChange={(e) => setNotes(e.target.value)} placeholder={t("Mijoz haqida eslatma")} /></label>
      {c.history.length > 0 && (
        <>
          <div className="grp">{t("Oxirgi xizmatlar")}</div>
          <div className="sum">{c.history.map((h) => <div className="r" key={h.id}><span>{dayShort(dateKeyOf(h.startsAt))}</span><b>{h.service}</b></div>)}</div>
        </>
      )}
      <div className="stack">
        <button type="button" className="cta center" disabled={save.isPending} onClick={() => save.mutate()}>{t("Saqlash")}</button>
        <button type="button" className="cta ghost center" onClick={() => openSheet((cl) => <AddSheet me={me} initialDate={dateKeyOf(new Date())} initial={{ phone: c.phone ?? '', name: c.name }} close={cl} />)}>
          <Icon name="plus" className="sm" />{t("Navbat qo'shish")}
        </button>
      </div>
    </>
  );
}

/* ====================== settings ====================== */
export function Settings({ me }: { me: BarberSelf }) {
  const { openSheet, toast } = useUi();
  const qc = useQueryClient();
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['meBarber'] });
    qc.invalidateQueries({ queryKey: ['plan'] });
    qc.invalidateQueries({ queryKey: ['slots'] });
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
  const today = dateKeyOf(new Date());

  return (
    <section className="pad">
      <h1 className="display">{t("Sozlamalar")}</h1>
      <p className="sub">{me.displayName}</p>

      <div className="sect" style={{ marginTop: 6 }}>{t("Hisob")}</div>
      <AccountCard />

      <div className="sect">{t("Ish vaqti")}</div>
      <div className="card">
        {[1, 2, 3, 4, 5, 6, 7].map((wd) => {
          const rows = me.hours.filter((h) => h.weekday === wd).sort((a, b) => a.startMin - b.startMin);
          return (
            <div className="row-c" key={wd}>
              <button type="button" className="grow" style={{ textAlign: 'left' }} onClick={() => openSheet((close) => <DayHoursSheet weekday={wd} rows={rows} close={close} onSaved={refresh} />)} aria-label={t("{day} ish vaqtini o'zgartirish", { day: weekdayName(wd) })}>
                <strong>{weekdayName(wd)}</strong>
                <small className="num">{rows.length ? rows.map((r) => `${hm(r.startMin)}–${hm(r.endMin)}`).join(', ') : t("Dam olish")}</small>
              </button>
              <button type="button" className="sw" role="switch" aria-checked={rows.length > 0} aria-label={t('{day} ish kuni', { day: weekdayName(wd) })} onClick={() => hours.mutate({ weekday: wd, ranges: rows.length ? [] : [{ startMin: 540, endMin: 1080 }] })} />
            </div>
          );
        })}
      </div>
      <button type="button" className="cta ghost center" onClick={() => openSheet((close) => <TimeOffSheet close={close} onSaved={refresh} />)}>
        <Icon name="plus" className="sm" />{t("Tanaffus yoki band vaqt qo'shish")}
      </button>
      {me.timeOff.length > 0 && (
        <div className="card" style={{ marginTop: 14 }}>
          {me.timeOff.map((off) => (
            <div className="row-c" key={off.id}>
              <span className="grow">
                <strong>{off.reason || t('Band vaqt')}</strong>
                <small className="num">{dayName(dateKeyOf(off.startsAt), today)}, {hm(minutesOf(off.startsAt))}–{hm(minutesOf(off.endsAt))}</small>
              </span>
              <button type="button" className="mini" onClick={() => delOff.mutate(off.id)}>{t("O'chirish")}</button>
            </div>
          ))}
        </div>
      )}

      <div className="sect">{t("Xizmatlar")}</div>
      <div className="card">
        {me.services.length === 0 && <p className="muted" style={{ padding: '12px 0' }}>{t("Hali xizmat yo'q. Mijozlar yozila olishi uchun kamida bitta xizmat qo'shing.")}</p>}
        {me.services.map((s) => (
          <div className="row-c" key={s.id}>
            <span className="grow"><strong>{s.name}</strong><small>{durLabel(s.durationMin)}, <span className="num">{money(s.priceUzs)}</span></small></span>
            <button type="button" className="mini" onClick={() => delSvc.mutate(s.id)}>{t("O'chirish")}</button>
          </div>
        ))}
      </div>
      <button type="button" className="cta ghost center" onClick={() => openSheet((close) => <ServiceSheet close={close} onSaved={refresh} />)}>
        <Icon name="plus" className="sm" />{t("Xizmat qo'shish")}
      </button>

      <div className="sect">{t("Eslatmalar")}</div>
      <div className="card">
        <div className="row-c">
          <span className="grow"><strong>{t("Telegramsiz mijozlarga SMS")}</strong><small>{t("Eslatma 24 soat va 2 soat oldin boradi")}</small></span>
          <button type="button" className="sw" role="switch" aria-checked={me.smsFallback} aria-label={t("SMS zaxira kanali")} onClick={() => sms.mutate(!me.smsFallback)} />
        </div>
      </div>
    </section>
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
        toast(t("Ish vaqti saqlandi"));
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
          <TimeInput label={t("Dan")} value={r.startMin} onChange={(m) => set(i, { startMin: m })} />
          <TimeInput label={t("Gacha")} value={r.endMin} onChange={(m) => set(i, { endMin: m })} />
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
      <button type="button" className="cta center" disabled={invalid || save.isPending} onClick={() => save.mutate()}>{t("Saqlash")}</button>
    </>
  );
}

function OutsideHoursSheet({ rows, close }: { rows: { id: string; startsAt: string; customer: string }[]; close: () => void }) {
  const today = dateKeyOf(new Date());
  return (
    <>
      <h2>{t("Ish vaqtidan tashqarida navbatlar bor")}</h2>
      <p className="muted" style={{ marginBottom: 12 }}>{t("Yangi ish vaqti saqlandi, lekin bu navbatlar unga tushmaydi. Mijozlar bilan kelishib oling yoki navbatni o'zingiz bekor qiling.")}</p>
      <div className="sum">
        {rows.map((r) => (
          <div className="r" key={r.id}><span>{dayName(dateKeyOf(r.startsAt), today)}, <span className="num">{hm(minutesOf(r.startsAt))}</span></span><b>{r.customer}</b></div>
        ))}
      </div>
      <button type="button" className="cta center" onClick={close}>{t("Tushunarli")}</button>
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
      <h2>{t("Tanaffus yoki band vaqt")}</h2>
      <fieldset><legend>{t("Kun")}</legend><DayStrip selected={date} today={today} onSelect={setDate} /></fieldset>
      <div style={{ display: 'flex', gap: 10, marginBottom: 12 }}>
        <TimeInput label={t("Dan")} value={from} onChange={setFrom} />
        <TimeInput label={t("Gacha")} value={to} onChange={setTo} />
      </div>
      <label className="fld"><span>{t("Sabab (ixtiyoriy)")}</span><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("Masalan: tushlik")} /></label>
      {to <= from && <p className="err" role="alert">{t("Tugash vaqti boshlanishidan keyin bo'lishi kerak.")}</p>}
      {save.error && (
        <p className="err" role="alert">
          {errMsg(save.error)}
          {clash.map((c) => <span key={c.id} style={{ display: 'block' }}>{hm(minutesOf(c.startsAt))}, {c.customer}</span>)}
        </p>
      )}
      <button type="button" className="cta center" disabled={to <= from || save.isPending} onClick={() => save.mutate()}>{t("Saqlash")}</button>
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
      <h2>{t("Yangi xizmat")}</h2>
      <label className="fld"><span>{t("Nomi")}</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("Masalan: Soch olish")} /></label>
      <fieldset>
        <legend>{t("Davomiyligi")}</legend>
        <div className="chips">
          {[15, 20, 30, 40, 45, 60, 90].map((d) => (
            <button key={d} type="button" className="chip num" aria-pressed={dur === d} onClick={() => setDur(d)}>{t('{n} daq', { n: d })}</button>
          ))}
        </div>
      </fieldset>
      <label className="fld"><span>{t("Narxi (so'm)")}</span><input inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="60000" /></label>
      {save.error && <p className="err" role="alert">{errMsg(save.error)}</p>}
      <button type="button" className="cta center" disabled={name.trim().length < 2 || !digits(price) || save.isPending} onClick={() => save.mutate()}>{t("Saqlash")}</button>
    </>
  );
}

export { useBusy };
