import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, BarberListItem, BookingView, errMsg, WaitlistEntryView } from './api';
import { useAuth } from './auth';
import { addDays, dateKeyOf, dayName, dayShort, durLabel, hm, isoWeekday, minutesOf, money } from './lib';
import { haptic, openBot } from './telegram';
import { Avatar, DayStrip, Empty, Icon, QueryError, Skeletons, useUi } from './ui';
import { t, tk } from './i18n';

const rating = (r: BarberListItem['ratingAvg']) => (r == null ? null : Number(r).toFixed(1));

/* ---------- sheets ---------- */
export function VerifyPhoneSheet({ close }: { close: () => void }) {
  const { refresh } = useAuth();
  const { toast } = useUi();
  const [msg, setMsg] = useState('');
  const check = async () => {
    try {
      const u = await refresh();
      if (u.phoneVerified) {
        close();
        toast(t("Raqam tasdiqlandi. Endi navbat olishingiz mumkin."));
      } else setMsg(t("Raqam hali tasdiqlanmagan. Botda \"Raqamni yuborish\" tugmasini bosing."));
    } catch (e) {
      setMsg(errMsg(e));
    }
  };
  return (
    <>
      <h2>{t("Raqamni tasdiqlang")}</h2>
      <p className="muted" style={{ marginBottom: 14 }}>
        {t("Navbat olish uchun telefon raqamingiz kerak. Botga o'ting va \"Raqamni yuborish\" tugmasini bosing, shundan keyin shu yerga qayting.")}
      </p>
      {msg && <p className="err" role="alert">{msg}</p>}
      <div className="stack">
        <button type="button" className="cta center" onClick={() => openBot('phone')}>
          {t("Botga o'tish")}
        </button>
        <button type="button" className="cta ghost center" onClick={check}>
          {t("Tasdiqladim, tekshirish")}
        </button>
      </div>
    </>
  );
}

export function RegisterBarberSheet({ close, hint }: { close: () => void; hint?: string }) {
  const { apply } = useAuth();
  const { toast } = useUi();
  const qc = useQueryClient();
  const [displayName, setDisplayName] = useState('');
  const [shopName, setShopName] = useState('');
  const [city, setCity] = useState('Toshkent');
  const m = useMutation({
    mutationFn: () => api.barbers.register({ displayName: displayName.trim(), shopName: shopName.trim() || undefined, city: city.trim() || undefined }),
    onSuccess: (r) => {
      apply(r);
      qc.invalidateQueries();
      close();
      toast(t("Sartarosh profili yaratildi. Ish vaqtini sozlang."));
    },
  });
  return (
    <>
      <h2>{t("Sartarosh profili")}</h2>
      {hint && <p className="muted" style={{ marginBottom: 12 }}>{hint}</p>}
      <label className="fld">
        <span>{t("Ismingiz")}</span>
        <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder={t("Masalan: Jasur aka")} />
      </label>
      <label className="fld">
        <span>{t("Sartaroshxona nomi (ixtiyoriy)")}</span>
        <input value={shopName} onChange={(e) => setShopName(e.target.value)} />
      </label>
      <label className="fld">
        <span>{t("Shahar")}</span>
        <input value={city} onChange={(e) => setCity(e.target.value)} />
      </label>
      {m.error && <p className="err" role="alert">{errMsg(m.error)}</p>}
      <button type="button" className="cta center" disabled={displayName.trim().length < 2 || m.isPending} onClick={() => m.mutate()}>
        {t("Profil yaratish")}
      </button>
    </>
  );
}

/* ---------- barber list ---------- */
export function BarberList({ onOpen, canRegister }: { onOpen: (id: string) => void; canRegister: boolean }) {
  const { openSheet } = useUi();
  const [q, setQ] = useState('');
  const dq = useDeferredValue(q);
  const list = useQuery({ queryKey: ['barbers', dq], queryFn: () => api.barbers.list(dq.trim() || undefined) });
  return (
    <section className="pad">
      <h1 className="display">{t("Sartarosh toping")}</h1>
      <p className="sub">{t("Bo'sh vaqtni ko'ring va 2 tap bilan yoziling.")}</p>
      <label className="search">
        <Icon name="search" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Ism yoki sartaroshxona")} inputMode="search" aria-label={t("Sartarosh qidirish")} />
      </label>
      {list.isLoading && <Skeletons />}
      {list.error && <QueryError error={list.error} retry={() => list.refetch()} />}
      {list.data?.length === 0 && (
        <Empty title={t("Sartarosh topilmadi")}>{t("Boshqa ism yoki hudud bilan qidirib ko'ring.")}</Empty>
      )}
      {list.data?.map((b) => (
        <button key={b.id} type="button" className="bcard" onClick={() => onOpen(b.id)}>
          <Avatar name={b.displayName} />
          <span className="grow">
            <strong>{b.displayName}</strong>
            {b.shop && <small>{b.shop.name}{b.shop.city ? `, ${b.shop.city}` : ''}</small>}
            {rating(b.ratingAvg) && (
              <span className="stars">
                <Icon name="star" className="fill sm" />
                <span className="num">{rating(b.ratingAvg)}</span>
                <small style={{ display: 'inline' }}>({b.ratingCount})</small>
              </span>
            )}
            {b.minPriceUzs != null && <small className="num">{t('{price} dan', { price: money(b.minPriceUzs) })}</small>}
          </span>
        </button>
      ))}
      {canRegister && (
        <p className="muted" style={{ marginTop: 18 }}>
          {t('Siz sartaroshmisiz?')}{' '}
          <button type="button" className="link" onClick={() => openSheet((close) => <RegisterBarberSheet close={close} />)}>
            {t("Profil yarating")}
          </button>
        </p>
      )}
    </section>
  );
}

/* ---------- barber profile and booking ---------- */
export function BarberProfile({
  id,
  move,
  initialDate,
  initialServiceId,
  onBack,
  onDone,
}: {
  id: string;
  move?: BookingView;
  initialDate?: string;
  initialServiceId?: string;
  onBack: () => void;
  onDone: () => void;
}) {
  const { openSheet, closeSheet, toast } = useUi();
  const qc = useQueryClient();
  const today = dateKeyOf(new Date());
  const barber = useQuery({ queryKey: ['barber', id], queryFn: () => api.barbers.get(id) });
  const mine = useQuery({ queryKey: ['myBookings'], queryFn: api.bookings.mine });
  const [svcId, setSvcId] = useState<string | null>(move?.service.id ?? initialServiceId ?? null);
  const [date, setDate] = useState(() => {
    const k = move ? dateKeyOf(move.startsAt) : initialDate;
    return k && k >= today && k <= addDays(today, 6) ? k : today;
  });
  const waitlist = useQuery({ queryKey: ['waitlist'], queryFn: api.waitlist.mine, enabled: !move });
  const waiting = waitlist.data?.find((e) => e.barber.id === id && e.date === date);
  const [slot, setSlot] = useState<string | null>(null);

  useEffect(() => {
    if (barber.data && (!svcId || !barber.data.services.some((s) => s.id === svcId))) setSvcId(barber.data.services[0]?.id ?? null);
  }, [barber.data, svcId]);

  const slots = useQuery({
    queryKey: ['slots', id, date, svcId],
    queryFn: () => api.barbers.slots(id, date, svcId!),
    enabled: !!svcId,
  });

  const svc = barber.data?.services.find((s) => s.id === svcId);
  const workDays = useMemo(() => new Set((barber.data?.hours ?? []).map((h) => h.weekday)), [barber.data]);
  const lastDone = useMemo(
    () =>
      (mine.data ?? [])
        .filter((b) => b.status === 'COMPLETED' && b.barber.id === id)
        .sort((a, b) => (a.startsAt < b.startsAt ? 1 : -1))[0],
    [mine.data, id],
  );

  const book = useMutation({
    mutationFn: (startsAt: string) =>
      move ? api.bookings.reschedule(move.id, startsAt) : api.bookings.create({ barberId: id, serviceId: svcId!, startsAt }),
    onSuccess: () => {
      haptic('success');
      qc.invalidateQueries({ queryKey: ['myBookings'] });
      qc.invalidateQueries({ queryKey: ['slots'] });
      closeSheet();
      toast(move ? t("Navbat ko'chirildi") : t("Navbat olindi. Talon tayyor."));
      onDone();
    },
    onError: (e) => {
      haptic('error');
      if (e instanceof ApiError && e.code === 'PHONE_REQUIRED') {
        openSheet((close) => <VerifyPhoneSheet close={close} />);
        return;
      }
      if (e instanceof ApiError && (e.code === 'SLOT_TAKEN' || e.code === 'SLOT_UNAVAILABLE')) {
        closeSheet();
        setSlot(null);
        qc.invalidateQueries({ queryKey: ['slots'] });
      }
      toast(errMsg(e));
    },
  });

  const confirm = () => {
    if (!slot || !svc || !barber.data) return;
    openSheet(() => (
      <>
        <h2>{move ? t("Ko'chirishni tasdiqlang") : t("Navbatni tasdiqlang")}</h2>
        <div className="sum">
          <div className="r"><span>{t("Sartarosh")}</span><b>{barber.data!.displayName}</b></div>
          <div className="r"><span>{t("Xizmat")}</span><b>{svc.name}</b></div>
          <div className="r"><span>{t("Vaqt")}</span><b className="num">{dayName(date, today)}, {hm(minutesOf(slot))}</b></div>
          <div className="r"><span>{t("Narx")}</span><b className="num">{money(svc.priceUzs)}</b></div>
        </div>
        <p className="note"><Icon name="bell" className="sm" /><span>{t("Navbat avtomatik tasdiqlanadi. Eslatma 24 soat va 2 soat oldin Telegramga keladi.")}</span></p>
        <button type="button" className="cta center" disabled={book.isPending} onClick={() => book.mutate(slot)}>
          {move ? t("Ko'chirish") : t("Navbat olish")}
        </button>
      </>
    ));
  };

  const groups: [string, { startMin: number; startsAt: string }[]][] = [
    [tk('Ertalab'), []],
    [tk('Kunduzi'), []],
    [tk('Kechqurun'), []],
  ];
  for (const s of slots.data?.slots ?? []) groups[s.startMin < 720 ? 0 : s.startMin < 1020 ? 1 : 2][1].push(s);

  const nextOpenDay = () => {
    for (let i = 1; i < 7; i++) {
      const k = addDays(date, i);
      if (workDays.has(isoWeekday(k)) && k <= addDays(today, 6)) return k;
    }
    return null;
  };

  return (
    <section className="pad">
      <button type="button" className="back" onClick={onBack}>
        <Icon name="back" className="sm" />
        {move ? t("Navbatlarim") : t("Sartaroshlar")}
      </button>
      {barber.isLoading && <Skeletons n={2} />}
      {barber.error && <QueryError error={barber.error} retry={() => barber.refetch()} />}
      {barber.data && (
        <>
          <div className="phead">
            <Avatar name={barber.data.displayName} large />
            <div>
              <h1 className="display" style={{ fontSize: 24, margin: 0 }}>{barber.data.displayName}</h1>
              {barber.data.shop && <p className="muted">{barber.data.shop.name}</p>}
              {rating(barber.data.ratingAvg) && (
                <p style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 4, marginTop: 2 }}>
                  <span style={{ color: '#C98A00', display: 'flex' }}><Icon name="star" className="fill sm" /></span>
                  <span className="num">{rating(barber.data.ratingAvg)}</span>
                  <span className="muted" style={{ fontWeight: 500 }}>{t('{n} sharh', { n: barber.data.ratingCount })}</span>
                </p>
              )}
            </div>
          </div>
          {barber.data.bio && <p className="muted">{barber.data.bio}</p>}

          {lastDone && !move && barber.data.services.some((s) => s.id === lastDone.service.id) && (
            <>
              <div className="sect">{t("Avvalgidek")}</div>
              <div className="again">
                <Icon name="repeat" />
                <span className="grow">
                  <strong>{lastDone.service.name}</strong>
                  <small>{t('Oxirgi marta {date}', { date: dayShort(dateKeyOf(lastDone.startsAt)) })}</small>
                </span>
                <button type="button" className="mini" onClick={() => { setSvcId(lastDone.service.id); setSlot(null); }}>
                  {t("Shuni tanlash")}
                </button>
              </div>
            </>
          )}

          <div className="sect">{t("Xizmat")}</div>
          {barber.data.services.map((s) => (
            <button key={s.id} type="button" className="svc" aria-pressed={s.id === svcId} onClick={() => { setSvcId(s.id); setSlot(null); }}>
              <span>
                <strong>{s.name}</strong>
                <small>{durLabel(s.durationMin)}</small>
              </span>
              <b>{money(s.priceUzs)}</b>
            </button>
          ))}

          <div className="sect">{t("Kun")}</div>
          <DayStrip selected={date} today={today} onSelect={(k) => { setDate(k); setSlot(null); }} isOff={(k) => !workDays.has(isoWeekday(k))} disableOff />

          <div className="sect" style={{ marginTop: 6 }}>{t("Bo'sh vaqt")}</div>
          {slots.isLoading && <Skeletons n={1} />}
          {slots.error && <QueryError error={slots.error} retry={() => slots.refetch()} />}
          {slots.data && slots.data.slots.length === 0 && (
            <Empty title={t("{day} bo'sh vaqt yo'q", { day: dayName(date, today) })}>
              {nextOpenDay() ? (
                <>
                  {t('Boshqa kunni tanlang.')}
                  <br />
                  <button type="button" className="mini" onClick={() => { setDate(nextOpenDay()!); setSlot(null); }}>
                    {t("{day}ga o'tish", { day: dayName(nextOpenDay()!, today) })}
                  </button>
                </>
              ) : (
                t("Boshqa kunni tanlang.")
              )}
            </Empty>
          )}
          {!move && svc && slots.data && slots.data.slots.length < 3 && (
            waiting ? (
              <p className="note"><Icon name="bell" className="sm" /><span>{t("Siz bu kun uchun kutish ro'yxatidasiz ({window}). Vaqt bo'shasa Telegramga xabar keladi.", { window: windowLabel(waiting).toLowerCase() })}</span></p>
            ) : (
              <button
                type="button"
                className="cta ghost center"
                style={{ marginBottom: 12 }}
                onClick={() => openSheet((close) => <WaitlistSheet barberId={id} barberName={barber.data!.displayName} serviceId={svc.id} serviceName={svc.name} date={date} close={close} />)}
              >
                <Icon name="bell" className="sm" />{t("Mos vaqt yo'qmi? Bo'shasa xabar bering")}
              </button>
            )
          )}
          {groups.map(([name, arr]) =>
            arr.length ? (
              <div key={name}>
                <div className="grp">{t(name)}</div>
                <div className="times">
                  {arr.map((s) => (
                    <button key={s.startsAt} type="button" className="chip num" aria-pressed={slot === s.startsAt} onClick={() => setSlot(s.startsAt)}>
                      {hm(s.startMin)}
                    </button>
                  ))}
                </div>
              </div>
            ) : null,
          )}
          {slot && svc && (
            <div className="sticky-cta">
              <button type="button" className="cta" onClick={confirm}>
                <span>{move ? t("Ko'chirish") : t("Navbat olish")}, <span className="num">{hm(minutesOf(slot))}</span></span>
                <span className="num">{money(svc.priceUzs)}</span>
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/* ---------- waitlist ---------- */
const WINDOWS: { label: string; from: number; to: number }[] = [
  { label: tk("Istalgan vaqt"), from: 0, to: 1440 },
  { label: tk("Ertalab"), from: 0, to: 720 },
  { label: tk("Kunduzi"), from: 720, to: 1020 },
  { label: tk("Kechqurun"), from: 1020, to: 1440 },
];
const windowLabel = (e: Pick<WaitlistEntryView, 'fromMin' | 'toMin'>) =>
  WINDOWS.find((w) => w.from === e.fromMin && w.to === e.toMin)?.label ? t(WINDOWS.find((w) => w.from === e.fromMin && w.to === e.toMin)!.label) : `${hm(e.fromMin)}–${hm(Math.min(e.toMin, 1439))}`;

function WaitlistSheet({
  barberId,
  barberName,
  serviceId,
  serviceName,
  date,
  close,
}: {
  barberId: string;
  barberName: string;
  serviceId: string;
  serviceName: string;
  date: string;
  close: () => void;
}) {
  const { toast } = useUi();
  const qc = useQueryClient();
  const today = dateKeyOf(new Date());
  const [w, setW] = useState(0);
  const m = useMutation({
    mutationFn: () => api.waitlist.join({ barberId, serviceId, date, fromMin: WINDOWS[w].from, toMin: WINDOWS[w].to }),
    onSuccess: () => {
      haptic('success');
      qc.invalidateQueries({ queryKey: ['waitlist'] });
      close();
      toast(t("Kutish ro'yxatiga yozildingiz"));
    },
  });
  return (
    <>
      <h2>{t("Vaqt bo'shasa xabar beramiz")}</h2>
      <p className="muted" style={{ marginBottom: 12 }}>
        {barberName}, {dayName(date, today).toLowerCase()}, {serviceName}. {t('Kimdir navbatini bekor qilsa, Telegramga xabar keladi. Birinchi yozilgan mijoz vaqtni oladi.')}
      </p>
      <fieldset>
        <legend>{t("Qaysi vaqt mos?")}</legend>
        <div className="chips">
          {WINDOWS.map((x, i) => (
            <button key={x.label} type="button" className="chip" aria-pressed={w === i} onClick={() => setW(i)}>{t(x.label)}</button>
          ))}
        </div>
      </fieldset>
      {m.error && <p className="err" role="alert">{errMsg(m.error)}</p>}
      <button type="button" className="cta center" disabled={m.isPending} onClick={() => m.mutate()}>{t("Kutish ro'yxatiga yozilish")}</button>
    </>
  );
}

/* ---------- review ---------- */
function ReviewSheet({ booking: b, close }: { booking: BookingView; close: () => void }) {
  const { toast } = useUi();
  const qc = useQueryClient();
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const m = useMutation({
    mutationFn: () => api.bookings.review(b.id, { rating, comment: comment.trim() || undefined }),
    onSuccess: () => {
      haptic('success');
      qc.invalidateQueries({ queryKey: ['myBookings'] });
      qc.invalidateQueries({ queryKey: ['barbers'] });
      close();
      toast(t("Bahoingiz uchun rahmat"));
    },
  });
  return (
    <>
      <h2>{t('{name}ni baholang', { name: b.barber.displayName })}</h2>
      <p className="muted" style={{ marginBottom: 12 }}>{b.service.name}, {dayShort(dateKeyOf(b.startsAt))}</p>
      <div className="chips" role="radiogroup" aria-label={t("Baho")} style={{ marginBottom: 14 }}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" role="radio" aria-checked={rating === n} className="chip" aria-pressed={rating === n} onClick={() => setRating(n)}>{n} ★</button>
        ))}
      </div>
      <label className="fld"><span>{t("Izoh (ixtiyoriy)")}</span><textarea value={comment} maxLength={500} onChange={(e) => setComment(e.target.value)} placeholder={t("Nima yoqdi yoki nimani yaxshilash mumkin?")} /></label>
      {m.error && <p className="err" role="alert">{errMsg(m.error)}</p>}
      <button type="button" className="cta center" disabled={!rating || m.isPending} onClick={() => m.mutate()}>{t("Yuborish")}</button>
    </>
  );
}

/* ---------- my bookings ---------- */
export function MyBookings({ onFind, onMove }: { onFind: () => void; onMove: (b: BookingView) => void }) {
  const { openSheet, closeSheet, toast } = useUi();
  const qc = useQueryClient();
  const today = dateKeyOf(new Date());
  const list = useQuery({ queryKey: ['myBookings'], queryFn: api.bookings.mine, refetchInterval: 60_000 });
  const waits = useQuery({ queryKey: ['waitlist'], queryFn: api.waitlist.mine });
  const leave = useMutation({
    mutationFn: (wid: string) => api.waitlist.leave(wid),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['waitlist'] });
      toast(t("Kutish ro'yxatidan chiqdingiz"));
    },
    onError: (e) => toast(errMsg(e)),
  });
  const cancel = useMutation({
    mutationFn: (id: string) => api.bookings.cancel(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['myBookings'] });
      qc.invalidateQueries({ queryKey: ['slots'] });
      closeSheet();
      toast(t("Navbat bekor qilindi"));
    },
    onError: (e) => toast(errMsg(e)),
  });

  const rows = list.data ?? [];
  const up = rows
    .filter((b) => (b.status === 'CONFIRMED' || b.status === 'PENDING') && new Date(b.endsAt) > new Date())
    .sort((a, b) => (a.startsAt < b.startsAt ? -1 : 1));
  const past = rows.filter((b) => !up.includes(b));

  const askCancel = (b: BookingView) =>
    openSheet(() => (
      <>
        <h2>{t("Navbatni bekor qilasizmi?")}</h2>
        <div className="sum">
          <div className="r"><span>{t("Sartarosh")}</span><b>{b.barber.displayName}</b></div>
          <div className="r"><span>{t("Vaqt")}</span><b className="num">{dayName(dateKeyOf(b.startsAt), today)}, {hm(minutesOf(b.startsAt))}</b></div>
        </div>
        <div className="stack">
          <button type="button" className="cta danger center" disabled={cancel.isPending} onClick={() => cancel.mutate(b.id)}>{t("Bekor qilish")}</button>
          <button type="button" className="cta ghost center" onClick={closeSheet}>{t("Qoldirish")}</button>
        </div>
      </>
    ));

  return (
    <section className="pad">
      <h1 className="display">{t("Navbatlarim")}</h1>
      <p className="sub">{t("Talon bilan sartaroshga boring.")}</p>
      {list.isLoading && <Skeletons n={2} />}
      {list.error && <QueryError error={list.error} retry={() => list.refetch()} />}
      {list.data && up.length === 0 && (
        <Empty title={t("Faol navbat yo'q")}>
          {t("Sartarosh tanlab, bo'sh vaqtga yoziling.")}
          <br />
          <button type="button" className="mini" onClick={onFind}>{t("Sartarosh topish")}</button>
        </Empty>
      )}
      {up.map((b) => {
        const k = dateKeyOf(b.startsAt);
        return (
          <div className="talon-wrap" key={b.id}>
            <div className="talon">
              <div className="main">
                <div className="when">
                  <span className="time num">{hm(minutesOf(b.startsAt))}</span>
                  <span className="day-l">{dayName(k, today)}<small>{dayShort(k)}</small></span>
                </div>
                <div className="who">
                  <strong>{b.barber.displayName}</strong>
                  <br />
                  {b.barber.shop && <><span className="muted">{b.barber.shop.name}</span><br /></>}
                  <span>{b.service.name}, {durLabel(b.service.durationMin)}, <span className="num">{money(b.priceUzs)}</span></span>
                </div>
              </div>
              <div className="stub">
                <span className="code" aria-label={t('Talon kodi {code}', { code: b.code })}>{b.code}</span>
                <span className="acts">
                  <button type="button" onClick={() => onMove(b)}>{t("Ko'chirish")}</button>
                  <button type="button" className="del" onClick={() => askCancel(b)}>{t("Bekor")}</button>
                </span>
              </div>
            </div>
          </div>
        );
      })}
      {up.length > 0 && <p className="note"><Icon name="bell" className="sm" /><span>{t("Eslatma 24 soat va 2 soat oldin Telegramga keladi.")}</span></p>}
      {(waits.data?.length ?? 0) > 0 && (
        <>
          <div className="sect">{t("Kutish ro'yxati")}</div>
          <div className="past">
            {waits.data!.map((e) => (
              <div className="row-c" key={e.id}>
                <span className="grow">
                  <strong>{e.barber.displayName}</strong>
                  <small>{dayName(e.date, today)}, {windowLabel(e).toLowerCase()}, {e.service.name}</small>
                </span>
                <button type="button" className="mini" disabled={leave.isPending} onClick={() => leave.mutate(e.id)}>{t("Chiqish")}</button>
              </div>
            ))}
          </div>
        </>
      )}
      {past.length > 0 && (
        <>
          <div className="sect">{t("Oldingi navbatlar")}</div>
          <div className="past">
            {past.map((b) => (
              <div className="row-c" key={b.id}>
                <span className="grow">
                  <strong>{b.service.name}</strong>
                  <small>{b.barber.displayName}, {dayShort(dateKeyOf(b.startsAt))}{b.status === 'CANCELLED' ? t(", bekor qilingan") : ''}</small>
                </span>
                {b.status === 'COMPLETED' && (b.myRating ? (
                  <span className="tag" aria-label={t('Bahongiz: {n} yulduz', { n: b.myRating })}>{'★'.repeat(b.myRating)}</span>
                ) : (
                  <button type="button" className="mini" onClick={() => openSheet((close) => <ReviewSheet booking={b} close={close} />)}>{t("Baholash")}</button>
                ))}
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
