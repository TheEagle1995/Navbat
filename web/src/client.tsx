import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, BarberListItem, BookingView, errMsg, WaitlistEntryView } from './api';
import { useAuth } from './auth';
import { addDays, dateKeyOf, dayName, dayShort, durLabel, hm, isoWeekday, minutesOf, money } from './lib';
import { haptic, openBot } from './telegram';
import { Avatar, DayStrip, Empty, Icon, QueryError, Skeletons, useUi } from './ui';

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
        toast('Raqam tasdiqlandi. Endi navbat olishingiz mumkin.');
      } else setMsg("Raqam hali tasdiqlanmagan. Botda \"Raqamni yuborish\" tugmasini bosing.");
    } catch (e) {
      setMsg(errMsg(e));
    }
  };
  return (
    <>
      <h2>Raqamni tasdiqlang</h2>
      <p className="muted" style={{ marginBottom: 14 }}>
        Navbat olish uchun telefon raqamingiz kerak. Botga o'ting va "Raqamni yuborish" tugmasini bosing, shundan keyin shu yerga qayting.
      </p>
      {msg && <p className="err" role="alert">{msg}</p>}
      <div className="stack">
        <button type="button" className="cta center" onClick={() => openBot('phone')}>
          Botga o'tish
        </button>
        <button type="button" className="cta ghost center" onClick={check}>
          Tasdiqladim, tekshirish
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
      toast('Sartarosh profili yaratildi. Ish vaqtini sozlang.');
    },
  });
  return (
    <>
      <h2>Sartarosh profili</h2>
      {hint && <p className="muted" style={{ marginBottom: 12 }}>{hint}</p>}
      <label className="fld">
        <span>Ismingiz</span>
        <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Masalan: Jasur aka" />
      </label>
      <label className="fld">
        <span>Sartaroshxona nomi (ixtiyoriy)</span>
        <input value={shopName} onChange={(e) => setShopName(e.target.value)} />
      </label>
      <label className="fld">
        <span>Shahar</span>
        <input value={city} onChange={(e) => setCity(e.target.value)} />
      </label>
      {m.error && <p className="err" role="alert">{errMsg(m.error)}</p>}
      <button type="button" className="cta center" disabled={displayName.trim().length < 2 || m.isPending} onClick={() => m.mutate()}>
        Profil yaratish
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
      <h1 className="display">Sartarosh toping</h1>
      <p className="sub">Bo'sh vaqtni ko'ring va 2 tap bilan yoziling.</p>
      <label className="search">
        <Icon name="search" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ism yoki sartaroshxona" inputMode="search" aria-label="Sartarosh qidirish" />
      </label>
      {list.isLoading && <Skeletons />}
      {list.error && <QueryError error={list.error} retry={() => list.refetch()} />}
      {list.data?.length === 0 && (
        <Empty title="Sartarosh topilmadi">Boshqa ism yoki hudud bilan qidirib ko'ring.</Empty>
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
            {b.minPriceUzs != null && <small className="num">{money(b.minPriceUzs)} dan</small>}
          </span>
        </button>
      ))}
      {canRegister && (
        <p className="muted" style={{ marginTop: 18 }}>
          Siz sartaroshmisiz?{' '}
          <button type="button" className="link" onClick={() => openSheet((close) => <RegisterBarberSheet close={close} />)}>
            Profil yarating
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
      toast(move ? "Navbat ko'chirildi" : 'Navbat olindi. Talon tayyor.');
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
        <h2>{move ? "Ko'chirishni tasdiqlang" : 'Navbatni tasdiqlang'}</h2>
        <div className="sum">
          <div className="r"><span>Sartarosh</span><b>{barber.data!.displayName}</b></div>
          <div className="r"><span>Xizmat</span><b>{svc.name}</b></div>
          <div className="r"><span>Vaqt</span><b className="num">{dayName(date, today)}, {hm(minutesOf(slot))}</b></div>
          <div className="r"><span>Narx</span><b className="num">{money(svc.priceUzs)}</b></div>
        </div>
        <p className="note"><Icon name="bell" className="sm" /><span>Navbat avtomatik tasdiqlanadi. Eslatma 24 soat va 2 soat oldin Telegramga keladi.</span></p>
        <button type="button" className="cta center" disabled={book.isPending} onClick={() => book.mutate(slot)}>
          {move ? "Ko'chirish" : 'Navbat olish'}
        </button>
      </>
    ));
  };

  const groups: [string, { startMin: number; startsAt: string }[]][] = [
    ['Ertalab', []],
    ['Kunduzi', []],
    ['Kechqurun', []],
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
        {move ? 'Navbatlarim' : 'Sartaroshlar'}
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
                  <span className="muted" style={{ fontWeight: 500 }}>{barber.data.ratingCount} sharh</span>
                </p>
              )}
            </div>
          </div>
          {barber.data.bio && <p className="muted">{barber.data.bio}</p>}

          {lastDone && !move && barber.data.services.some((s) => s.id === lastDone.service.id) && (
            <>
              <div className="sect">Avvalgidek</div>
              <div className="again">
                <Icon name="repeat" />
                <span className="grow">
                  <strong>{lastDone.service.name}</strong>
                  <small>Oxirgi marta {dayShort(dateKeyOf(lastDone.startsAt))}</small>
                </span>
                <button type="button" className="mini" onClick={() => { setSvcId(lastDone.service.id); setSlot(null); }}>
                  Shuni tanlash
                </button>
              </div>
            </>
          )}

          <div className="sect">Xizmat</div>
          {barber.data.services.map((s) => (
            <button key={s.id} type="button" className="svc" aria-pressed={s.id === svcId} onClick={() => { setSvcId(s.id); setSlot(null); }}>
              <span>
                <strong>{s.name}</strong>
                <small>{durLabel(s.durationMin)}</small>
              </span>
              <b>{money(s.priceUzs)}</b>
            </button>
          ))}

          <div className="sect">Kun</div>
          <DayStrip selected={date} today={today} onSelect={(k) => { setDate(k); setSlot(null); }} isOff={(k) => !workDays.has(isoWeekday(k))} disableOff />

          <div className="sect" style={{ marginTop: 6 }}>Bo'sh vaqt</div>
          {slots.isLoading && <Skeletons n={1} />}
          {slots.error && <QueryError error={slots.error} retry={() => slots.refetch()} />}
          {slots.data && slots.data.slots.length === 0 && (
            <Empty title={`${dayName(date, today)} bo'sh vaqt yo'q`}>
              {nextOpenDay() ? (
                <>
                  Boshqa kunni tanlang.
                  <br />
                  <button type="button" className="mini" onClick={() => { setDate(nextOpenDay()!); setSlot(null); }}>
                    {dayName(nextOpenDay()!, today)}ga o'tish
                  </button>
                </>
              ) : (
                'Boshqa kunni tanlang.'
              )}
            </Empty>
          )}
          {!move && svc && slots.data && slots.data.slots.length < 3 && (
            waiting ? (
              <p className="note"><Icon name="bell" className="sm" /><span>Siz bu kun uchun kutish ro'yxatidasiz ({windowLabel(waiting).toLowerCase()}). Vaqt bo'shasa Telegramga xabar keladi.</span></p>
            ) : (
              <button
                type="button"
                className="cta ghost center"
                style={{ marginBottom: 12 }}
                onClick={() => openSheet((close) => <WaitlistSheet barberId={id} barberName={barber.data!.displayName} serviceId={svc.id} serviceName={svc.name} date={date} close={close} />)}
              >
                <Icon name="bell" className="sm" />Mos vaqt yo'qmi? Bo'shasa xabar bering
              </button>
            )
          )}
          {groups.map(([name, arr]) =>
            arr.length ? (
              <div key={name}>
                <div className="grp">{name}</div>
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
                <span>{move ? "Ko'chirish" : 'Navbat olish'}, <span className="num">{hm(minutesOf(slot))}</span></span>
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
  { label: 'Istalgan vaqt', from: 0, to: 1440 },
  { label: 'Ertalab', from: 0, to: 720 },
  { label: 'Kunduzi', from: 720, to: 1020 },
  { label: 'Kechqurun', from: 1020, to: 1440 },
];
const windowLabel = (e: Pick<WaitlistEntryView, 'fromMin' | 'toMin'>) =>
  WINDOWS.find((w) => w.from === e.fromMin && w.to === e.toMin)?.label ?? `${hm(e.fromMin)}–${hm(Math.min(e.toMin, 1439))}`;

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
      toast("Kutish ro'yxatiga yozildingiz");
    },
  });
  return (
    <>
      <h2>Vaqt bo'shasa xabar beramiz</h2>
      <p className="muted" style={{ marginBottom: 12 }}>
        {barberName}, {dayName(date, today).toLowerCase()}, {serviceName}. Kimdir navbatini bekor qilsa, Telegramga xabar keladi. Birinchi yozilgan mijoz vaqtni oladi.
      </p>
      <fieldset>
        <legend>Qaysi vaqt mos?</legend>
        <div className="chips">
          {WINDOWS.map((x, i) => (
            <button key={x.label} type="button" className="chip" aria-pressed={w === i} onClick={() => setW(i)}>{x.label}</button>
          ))}
        </div>
      </fieldset>
      {m.error && <p className="err" role="alert">{errMsg(m.error)}</p>}
      <button type="button" className="cta center" disabled={m.isPending} onClick={() => m.mutate()}>Kutish ro'yxatiga yozilish</button>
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
      toast('Bahoingiz uchun rahmat');
    },
  });
  return (
    <>
      <h2>{b.barber.displayName}ni baholang</h2>
      <p className="muted" style={{ marginBottom: 12 }}>{b.service.name}, {dayShort(dateKeyOf(b.startsAt))}</p>
      <div className="chips" role="radiogroup" aria-label="Baho" style={{ marginBottom: 14 }}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" role="radio" aria-checked={rating === n} className="chip" aria-pressed={rating === n} onClick={() => setRating(n)}>{n} ★</button>
        ))}
      </div>
      <label className="fld"><span>Izoh (ixtiyoriy)</span><textarea value={comment} maxLength={500} onChange={(e) => setComment(e.target.value)} placeholder="Nima yoqdi yoki nimani yaxshilash mumkin?" /></label>
      {m.error && <p className="err" role="alert">{errMsg(m.error)}</p>}
      <button type="button" className="cta center" disabled={!rating || m.isPending} onClick={() => m.mutate()}>Yuborish</button>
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
      toast("Kutish ro'yxatidan chiqdingiz");
    },
    onError: (e) => toast(errMsg(e)),
  });
  const cancel = useMutation({
    mutationFn: (id: string) => api.bookings.cancel(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['myBookings'] });
      qc.invalidateQueries({ queryKey: ['slots'] });
      closeSheet();
      toast('Navbat bekor qilindi');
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
        <h2>Navbatni bekor qilasizmi?</h2>
        <div className="sum">
          <div className="r"><span>Sartarosh</span><b>{b.barber.displayName}</b></div>
          <div className="r"><span>Vaqt</span><b className="num">{dayName(dateKeyOf(b.startsAt), today)}, {hm(minutesOf(b.startsAt))}</b></div>
        </div>
        <div className="stack">
          <button type="button" className="cta danger center" disabled={cancel.isPending} onClick={() => cancel.mutate(b.id)}>Bekor qilish</button>
          <button type="button" className="cta ghost center" onClick={closeSheet}>Qoldirish</button>
        </div>
      </>
    ));

  return (
    <section className="pad">
      <h1 className="display">Navbatlarim</h1>
      <p className="sub">Talon bilan sartaroshga boring.</p>
      {list.isLoading && <Skeletons n={2} />}
      {list.error && <QueryError error={list.error} retry={() => list.refetch()} />}
      {list.data && up.length === 0 && (
        <Empty title="Faol navbat yo'q">
          Sartarosh tanlab, bo'sh vaqtga yoziling.
          <br />
          <button type="button" className="mini" onClick={onFind}>Sartarosh topish</button>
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
                <span className="code" aria-label={`Talon kodi ${b.code}`}>{b.code}</span>
                <span className="acts">
                  <button type="button" onClick={() => onMove(b)}>Ko'chirish</button>
                  <button type="button" className="del" onClick={() => askCancel(b)}>Bekor</button>
                </span>
              </div>
            </div>
          </div>
        );
      })}
      {up.length > 0 && <p className="note"><Icon name="bell" className="sm" /><span>Eslatma 24 soat va 2 soat oldin Telegramga keladi.</span></p>}
      {(waits.data?.length ?? 0) > 0 && (
        <>
          <div className="sect">Kutish ro'yxati</div>
          <div className="past">
            {waits.data!.map((e) => (
              <div className="row-c" key={e.id}>
                <span className="grow">
                  <strong>{e.barber.displayName}</strong>
                  <small>{dayName(e.date, today)}, {windowLabel(e).toLowerCase()}, {e.service.name}</small>
                </span>
                <button type="button" className="mini" disabled={leave.isPending} onClick={() => leave.mutate(e.id)}>Chiqish</button>
              </div>
            ))}
          </div>
        </>
      )}
      {past.length > 0 && (
        <>
          <div className="sect">Oldingi navbatlar</div>
          <div className="past">
            {past.map((b) => (
              <div className="row-c" key={b.id}>
                <span className="grow">
                  <strong>{b.service.name}</strong>
                  <small>{b.barber.displayName}, {dayShort(dateKeyOf(b.startsAt))}{b.status === 'CANCELLED' ? ', bekor qilingan' : ''}</small>
                </span>
                {b.status === 'COMPLETED' && (b.myRating ? (
                  <span className="tag" aria-label={`Bahongiz: ${b.myRating} yulduz`}>{'★'.repeat(b.myRating)}</span>
                ) : (
                  <button type="button" className="mini" onClick={() => openSheet((close) => <ReviewSheet booking={b} close={close} />)}>Baholash</button>
                ))}
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
