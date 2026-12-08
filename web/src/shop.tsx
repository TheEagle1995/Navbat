import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errMsg, ShopDay, ShopView } from './api';
import { addDays, dateKeyOf, dayShort, durLabel, hm, minutesOf, money } from './lib';
import { haptic, tg } from './telegram';
import { Avatar, DayStrip, Empty, Icon, QueryError, Skeletons, useUi } from './ui';
import { Plan } from './barber';

const num = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const pct = (x: number) => `${Math.round(x * 100)}%`;

/** Link a barber opens to join: the Mini App itself with ?join=CODE. */
function inviteLink(code: string) {
  const u = new URL(window.location.href);
  u.search = '';
  u.hash = '';
  u.searchParams.set('join', code);
  return u.toString();
}

/* ====================== entry ====================== */
export function ShopTab({ joinCode, onJoinHandled }: { joinCode?: string; onJoinHandled: () => void }) {
  const { openSheet } = useUi();
  const shop = useQuery({ queryKey: ['shop'], queryFn: api.shop.mine });
  const asked = useRef(false);

  useEffect(() => {
    if (!joinCode || asked.current || !shop.isSuccess) return;
    asked.current = true;
    if (!shop.data) openSheet((close) => <JoinSheet initial={joinCode} close={close} />);
    onJoinHandled();
  }, [joinCode, shop.isSuccess, shop.data, openSheet, onJoinHandled]);

  if (shop.isLoading) return <section className="pad"><Skeletons n={3} /></section>;
  if (shop.error) return <section className="pad"><QueryError error={shop.error} retry={() => shop.refetch()} /></section>;
  if (!shop.data) return <NoShop />;
  return shop.data.role === 'owner' ? <OwnerView shop={shop.data} /> : <MemberView shop={shop.data} />;
}

/* ====================== no shop yet ====================== */
function NoShop() {
  const { openSheet } = useUi();
  return (
    <section className="pad">
      <h1 className="display">Jamoa</h1>
      <p className="sub">Bir nechta usta bitta sartaroshxonada ishlasa, egasi hammaning kunini va tushumini bir joyda ko'radi.</p>
      <div className="card choice">
        <Icon name="store" />
        <div className="grow">
          <strong>Sartaroshxonam bor</strong>
          <small>Yarating va ustalarni kod orqali taklif qiling.</small>
        </div>
      </div>
      <button type="button" className="cta center" onClick={() => openSheet((close) => <CreateShopSheet close={close} />)}>Sartaroshxona yaratish</button>
      <div className="card choice" style={{ marginTop: 18 }}>
        <Icon name="users" />
        <div className="grow">
          <strong>Men ustaman</strong>
          <small>Egasi bergan kodni kiriting. Mijozlaringiz va rejangiz o'zingizda qoladi.</small>
        </div>
      </div>
      <button type="button" className="cta ghost center" onClick={() => openSheet((close) => <JoinSheet close={close} />)}>Kod bilan qo'shilish</button>
    </section>
  );
}

function CreateShopSheet({ close }: { close: () => void }) {
  const { toast } = useUi();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const m = useMutation({
    mutationFn: () => api.shop.create({ name: name.trim(), address: address.trim() || undefined }),
    onSuccess: (s) => {
      haptic('success');
      qc.setQueryData(['shop'], s);
      qc.invalidateQueries({ queryKey: ['meBarber'] });
      close();
      toast('Sartaroshxona yaratildi. Endi ustalarni taklif qiling.');
    },
  });
  return (
    <>
      <h2>Sartaroshxona yaratish</h2>
      <label className="fld"><span>Nomi</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Masalan: Usta Barbershop" /></label>
      <label className="fld"><span>Manzil (ixtiyoriy)</span><input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Ko'cha, mo'ljal" /></label>
      {m.error && <p className="err" role="alert">{errMsg(m.error)}</p>}
      <button type="button" className="cta center" disabled={name.trim().length < 2 || m.isPending} onClick={() => m.mutate()}>Yaratish</button>
    </>
  );
}

function JoinSheet({ initial = '', close }: { initial?: string; close: () => void }) {
  const { toast } = useUi();
  const qc = useQueryClient();
  const [code, setCode] = useState(initial.toUpperCase());
  const clean = code.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const m = useMutation({
    mutationFn: () => api.shop.join(clean),
    onSuccess: (s) => {
      haptic('success');
      qc.setQueryData(['shop'], s);
      close();
      toast(`${s.name} jamoasiga qo'shildingiz`);
    },
  });
  return (
    <>
      <h2>Kod bilan qo'shilish</h2>
      <p className="muted" style={{ marginBottom: 12 }}>Egasi sizga ulashgan 8 belgili kodni kiriting. Mijozlaringiz, xizmatlaringiz va ish vaqtingiz o'zgarmaydi.</p>
      <label className="fld">
        <span>Kod</span>
        <input className="code-in" value={code} maxLength={12} autoCapitalize="characters" autoComplete="off" onChange={(e) => setCode(e.target.value)} placeholder="ABCD2345" />
      </label>
      {m.error && <p className="err" role="alert">{errMsg(m.error)}</p>}
      <button type="button" className="cta center" disabled={clean.length < 6 || m.isPending} onClick={() => m.mutate()}>Qo'shilish</button>
    </>
  );
}

/* ====================== member ====================== */
function MemberView({ shop }: { shop: ShopView }) {
  const { openSheet } = useUi();
  return (
    <section className="pad">
      <h1 className="display">{shop.name}</h1>
      <p className="sub">{shop.address || shop.city}</p>
      <div className="sect">Jamoa</div>
      <TeamList shop={shop} />
      <button type="button" className="cta ghost center" style={{ marginTop: 16, color: 'var(--red)' }} onClick={() => openSheet((close) => <LeaveSheet shop={shop} close={close} />)}>
        Sartaroshxonadan chiqish
      </button>
    </section>
  );
}

function LeaveSheet({ shop, close }: { shop: ShopView; close: () => void }) {
  const { toast } = useUi();
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: api.shop.leave,
    onSuccess: () => {
      qc.setQueryData(['shop'], null);
      close();
      toast('Sartaroshxonadan chiqdingiz');
    },
  });
  return (
    <>
      <h2>{shop.name}dan chiqasizmi?</h2>
      <p className="muted" style={{ marginBottom: 12 }}>Mijozlaringiz, navbatlaringiz va sozlamalaringiz o'zingizda qoladi. Egasi endi ularni ko'rmaydi.</p>
      {m.error && <p className="err" role="alert">{errMsg(m.error)}</p>}
      <div className="stack">
        <button type="button" className="cta danger center" disabled={m.isPending} onClick={() => m.mutate()}>Chiqish</button>
        <button type="button" className="cta ghost center" onClick={close}>Qolish</button>
      </div>
    </>
  );
}

function TeamList({ shop, onRemove }: { shop: ShopView; onRemove?: (id: string, name: string) => void }) {
  return (
    <div className="card">
      {shop.barbers.map((b) => (
        <div className="row-c" key={b.id}>
          <Avatar name={b.displayName} />
          <span className="grow">
            <strong>{b.displayName}{b.isMe ? ' (siz)' : ''}</strong>
            <small>
              {b.isOwner ? 'Egasi' : 'Usta'}
              {b.ratingAvg != null ? `, ${Number(b.ratingAvg).toFixed(1)} reyting` : ''}
              {b.servicesCount === 0 ? ', xizmat qo\'shilmagan' : ''}
            </small>
          </span>
          {onRemove && !b.isOwner && <button type="button" className="mini" onClick={() => onRemove(b.id, b.displayName)}>Chiqarish</button>}
        </div>
      ))}
    </div>
  );
}

/* ====================== owner ====================== */
type OwnerPane = 'day' | 'stats' | 'team';

function OwnerView({ shop }: { shop: ShopView }) {
  const [pane, setPane] = useState<OwnerPane>('day');
  const [focus, setFocus] = useState<{ id: string; name: string } | null>(null);
  if (focus) return <TeamMemberPlan id={focus.id} name={focus.name} onBack={() => setFocus(null)} />;
  return (
    <section className="pad">
      <h1 className="display">{shop.name}</h1>
      <p className="sub">{shop.barbers.length} usta{shop.address ? `, ${shop.address}` : ''}</p>
      <div className="seg wide" role="group" aria-label="Bo'lim">
        {([['day', 'Bugungi kun'], ['stats', 'Statistika'], ['team', 'Jamoa']] as [OwnerPane, string][]).map(([k, l]) => (
          <button key={k} type="button" aria-pressed={pane === k} onClick={() => setPane(k)}>{l}</button>
        ))}
      </div>
      {pane === 'day' ? <ShopDayPane onOpen={(id, name) => setFocus({ id, name })} /> : pane === 'stats' ? <StatsPane /> : <TeamPane shop={shop} />}
    </section>
  );
}

function ShopDayPane({ onOpen }: { onOpen: (id: string, name: string) => void }) {
  const today = dateKeyOf(new Date());
  const [date, setDate] = useState(today);
  const day = useQuery({ queryKey: ['shopDay', date], queryFn: () => api.shop.day(date), refetchInterval: 60_000 });
  const [now, setNow] = useState(() => minutesOf(new Date()));
  useEffect(() => {
    const t = window.setInterval(() => setNow(minutesOf(new Date())), 30_000);
    return () => window.clearInterval(t);
  }, []);
  const isToday = date === today;

  const all = day.data?.barbers.flatMap((b) => b.working) ?? [];
  const START = all.length ? Math.floor(Math.min(...all.map((r) => r.start)) / 60) * 60 : 540;
  const END = all.length ? Math.ceil(Math.max(...all.map((r) => r.end)) / 60) * 60 : 1260;
  const span = Math.max(60, END - START);
  const x = (m: number) => `${((Math.min(Math.max(m, START), END) - START) / span) * 100}%`;
  const w = (a: number, b: number) => `${((Math.min(b, END) - Math.max(a, START)) / span) * 100}%`;

  return (
    <>
      <DayStrip selected={date} today={today} onSelect={setDate} />
      {day.isLoading && <Skeletons n={3} />}
      {day.error && <QueryError error={day.error} retry={() => day.refetch()} />}
      {day.data && (
        <>
          <div className="stats">
            <div><b className="num">{day.data.totals.count}</b><span>navbat</span></div>
            <div><b className="num">{num(day.data.totals.incomeUzs)}</b><span>so'm</span></div>
            <div><b className="num">{durLabel(day.data.totals.freeMin)}</b><span>bo'sh vaqt</span></div>
          </div>
          {day.data.barbers.length === 0 && <Empty title="Faol usta yo'q">Jamoa bo'limidan ustalarni taklif qiling.</Empty>}
          {day.data.barbers.map((r) => (
            <BarberDayCard key={r.barber.id} row={r} isToday={isToday} now={now} x={x} w={w} start={START} end={END} onOpen={() => onOpen(r.barber.id, r.barber.displayName)} />
          ))}
        </>
      )}
    </>
  );
}

function BarberDayCard({
  row,
  isToday,
  now,
  x,
  w,
  start,
  end,
  onOpen,
}: {
  onOpen: () => void;
  row: ShopDay['barbers'][number];
  isToday: boolean;
  now: number;
  x: (m: number) => string;
  w: (a: number, b: number) => string;
  start: number;
  end: number;
}) {
  const live = row.bookings.filter((b) => b.status !== 'NO_SHOW');
  const inChair = isToday ? live.find((b) => b.status === 'IN_PROGRESS') : undefined;
  const next = isToday ? live.find((b) => (b.status === 'CONFIRMED' || b.status === 'PENDING') && b.startMin >= now - 5) : undefined;
  const off = row.working.length === 0;
  let status: { text: string; tone: '' | 'busy' | 'free' | 'off' };
  if (off) status = { text: 'Dam olish kuni', tone: 'off' };
  else if (!isToday) status = { text: `${row.summary.count} navbat`, tone: '' };
  else if (inChair) status = { text: `Stulda, ${hm(inChair.endMin)} gacha`, tone: 'busy' };
  else if (next && next.startMin - now <= 10) status = { text: `${hm(next.startMin)} da mijoz`, tone: 'busy' };
  else if (row.working.some((r) => r.start <= now && now < r.end)) status = { text: next ? `Bo'sh, keyingisi ${hm(next.startMin)}` : "Bo'sh", tone: 'free' };
  else status = { text: 'Ish vaqtidan tashqari', tone: 'off' };

  return (
    <button type="button" className="scard" onClick={onOpen} aria-label={`${row.barber.displayName} kunini ochish`}>
      <div className="scard-top">
        <strong>{row.barber.displayName}</strong>
        <span className={`pill ${status.tone}`}>{status.text}</span>
      </div>
      {!off && (
        <div className="tbar" role="img" aria-label={`${row.barber.displayName}: ${row.summary.count} navbat, ${durLabel(row.freeMin)} bo'sh`}>
          {row.working.map((r) => <i key={`w${r.start}`} className="work" style={{ left: x(r.start), width: w(r.start, r.end) }} />)}
          {row.bookings.map((b) => (
            <i
              key={b.id}
              className={`seg-bk ${b.status === "COMPLETED" ? "done" : b.status === "IN_PROGRESS" ? "prog" : b.status === "NO_SHOW" ? "miss" : ""}`}
              style={{ left: x(b.startMin), width: w(b.startMin, b.endMin) }}
              title={`${hm(b.startMin)} ${b.customer}, ${b.service}`}
            />
          ))}
          {isToday && now > start && now < end && <i className="nowmark" style={{ left: x(now) }} />}
        </div>
      )}
      {!off && (
        <div className="tbar-scale num" aria-hidden="true"><span>{hm(start)}</span><span>{hm(end)}</span></div>
      )}
      {!off && <div className="scard-foot">
        <span><b className="num">{row.summary.count}</b> navbat</span>
        <span><b className="num">{num(row.summary.incomeUzs)}</b> so'm</span>
        <span><b className="num">{durLabel(row.freeMin)}</b> bo'sh</span>
        {row.summary.noShow > 0 && <span className="bad"><b className="num">{row.summary.noShow}</b> kelmadi</span>}
      </div>}
    </button>
  );
}

/** The owner works one team member's day: same plan screen, bookings go into that barber's calendar. */
function TeamMemberPlan({ id, name, onBack }: { id: string; name: string; onBack: () => void }) {
  const qc = useQueryClient();
  const self = useQuery({ queryKey: ['meBarber', id], queryFn: () => api.barber.self(id) });
  const back = () => {
    qc.invalidateQueries({ queryKey: ['shopDay'] });
    onBack();
  };
  return (
    <>
      <div className="pad" style={{ paddingBottom: 0 }}>
        <button type="button" className="back" onClick={back}><Icon name="back" className="sm" />Sartaroshxona</button>
        <p className="scope-note">Siz <b>{name}</b> rejasida ishlayapsiz. Qo'shgan navbatlaringiz uning kalendariga tushadi va unga xabar boradi.</p>
      </div>
      {self.isLoading && <section className="pad"><Skeletons n={3} /></section>}
      {self.error && <section className="pad"><QueryError error={self.error} retry={() => self.refetch()} /></section>}
      {self.data && <Plan me={self.data} asBarberId={id} />}
    </>
  );
}

const PERIODS: { label: string; days: number }[] = [
  { label: 'Bugun', days: 1 },
  { label: '7 kun', days: 7 },
  { label: '30 kun', days: 30 },
];

function StatsPane() {
  const today = dateKeyOf(new Date());
  const [p, setP] = useState(1);
  const from = addDays(today, -(PERIODS[p].days - 1));
  const st = useQuery({ queryKey: ['shopStats', from, today], queryFn: () => api.shop.stats(from, today) });
  const max = Math.max(1, ...(st.data?.barbers.map((b) => b.incomeUzs) ?? [1]));
  const t = st.data?.totals;
  return (
    <>
      <div className="chips" style={{ marginBottom: 14 }}>
        {PERIODS.map((x, i) => (
          <button key={x.label} type="button" className="chip" aria-pressed={p === i} onClick={() => setP(i)}>{x.label}</button>
        ))}
      </div>
      <p className="muted" style={{ marginTop: -6, marginBottom: 12 }}>
        {PERIODS[p].days === 1 ? dayShort(today) : `${dayShort(from)} – ${dayShort(today)}`}. Tushum faqat tugagan navbatlardan.
      </p>
      {st.isLoading && <Skeletons n={3} />}
      {st.error && <QueryError error={st.error} retry={() => st.refetch()} />}
      {t && st.data && (
        <>
          <div className="kpis">
            <div className="kpi main"><span>Tushum</span><b className="num">{num(t.incomeUzs)}</b><small>so'm</small></div>
            <div className="kpi"><span>Tugagan</span><b className="num">{t.completed}</b></div>
            <div className="kpi"><span>O'rtacha chek</span><b className="num">{num(t.avgTicketUzs)}</b></div>
            <div className="kpi"><span>Kelmagan</span><b className="num">{t.booked ? pct(t.noShow / t.booked) : '0%'}</b></div>
            <div className="kpi"><span>Yangi mijoz</span><b className="num">{t.newCustomers}</b></div>
          </div>
          <div className="sect">Ustalar</div>
          {st.data.barbers.map((r) => (
            <div className="srow" key={r.barber.id}>
              <div className="srow-top">
                <strong>{r.barber.displayName}</strong>
                <b className="num">{money(r.incomeUzs)}</b>
              </div>
              <div className="sbar"><i style={{ width: `${(r.incomeUzs / max) * 100}%` }} /></div>
              <small className="muted">
                {r.completed} ta tugagan, {r.booked ? pct(r.noShow / r.booked) : '0%'} kelmagan, online {pct(r.onlineShare)}, {r.newCustomers} yangi mijoz
                {r.barber.ratingAvg != null ? `, ${Number(r.barber.ratingAvg).toFixed(1)} reyting` : ''}
              </small>
            </div>
          ))}
        </>
      )}
    </>
  );
}

function TeamPane({ shop }: { shop: ShopView }) {
  const { openSheet, toast } = useUi();
  const qc = useQueryClient();
  const code = shop.inviteCode;
  const rotate = useMutation({
    mutationFn: api.shop.rotateInvite,
    onSuccess: (s) => {
      qc.setQueryData(['shop'], s);
      toast('Yangi kod tayyor. Eski havola endi ishlamaydi.');
    },
    onError: (e) => toast(errMsg(e)),
  });
  const share = () => {
    if (!code) return;
    const text = `${shop.name} jamoasiga qo'shiling. Kod: ${code}`;
    const url = `https://t.me/share/url?url=${encodeURIComponent(inviteLink(code))}&text=${encodeURIComponent(text)}`;
    const w = tg();
    if (w?.openTelegramLink) w.openTelegramLink(url);
    else window.open(url, '_blank', 'noopener');
  };
  const copy = async () => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      toast('Kod nusxalandi');
    } catch {
      toast(`Kod: ${code}`);
    }
  };
  const askRemove = (id: string, name: string) =>
    openSheet((close) => <RemoveSheet id={id} name={name} close={close} />);

  return (
    <>
      <div className="invite">
        <small>Ustalarni taklif qilish kodi</small>
        {code ? <b className="code">{code}</b> : <b className="code muted">yo'q</b>}
        <div className="invite-acts">
          <button type="button" className="cta center" disabled={!code} onClick={share}><Icon name="share" className="sm" />Telegramda ulashish</button>
          <div className="row2">
            <button type="button" className="mini" disabled={!code} onClick={copy}>Nusxa olish</button>
            <button type="button" className="mini" disabled={rotate.isPending} onClick={() => rotate.mutate()}>{code ? 'Yangi kod' : 'Kod yaratish'}</button>
          </div>
        </div>
      </div>
      <p className="note"><Icon name="bell" className="sm" /><span>Usta havolani ochsa yoki kodni kiritsa, jamoaga qo'shiladi. Kodni almashtirsangiz, eski havola ishlamay qoladi.</span></p>
      <div className="sect">Jamoa</div>
      <TeamList shop={shop} onRemove={askRemove} />
    </>
  );
}

function RemoveSheet({ id, name, close }: { id: string; name: string; close: () => void }) {
  const { toast } = useUi();
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: () => api.shop.removeBarber(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['shop'] });
      qc.invalidateQueries({ queryKey: ['shopDay'] });
      qc.invalidateQueries({ queryKey: ['shopStats'] });
      close();
      toast(`${name} jamoadan chiqarildi`);
    },
  });
  return (
    <>
      <h2>{name}ni jamoadan chiqarasizmi?</h2>
      <p className="muted" style={{ marginBottom: 12 }}>Uning profili, mijozlari va navbatlari o'zida qoladi. Siz endi uning rejasi va tushumini ko'rmaysiz.</p>
      {m.error && <p className="err" role="alert">{errMsg(m.error)}</p>}
      <div className="stack">
        <button type="button" className="cta danger center" disabled={m.isPending} onClick={() => m.mutate()}>Chiqarish</button>
        <button type="button" className="cta ghost center" onClick={close}>Bekor qilish</button>
      </div>
    </>
  );
}

