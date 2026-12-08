import { useCallback, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, BookingView, DEMO, errMsg } from './api';
import { useAuth } from './auth';
import { BarberList, BarberProfile, MyBookings, RegisterBarberSheet } from './client';
import { ShopTab } from './shop';
import { Customers, Plan, Settings } from './barber';
import { Icon, QueryError, Skeletons, UiProvider, useUi } from './ui';

type Mode = 'client' | 'barber';
type ClientTab = 'find' | 'mine';
type BarberTab = 'plan' | 'customers' | 'team' | 'settings';

function BarberApp({ tab, joinCode, onJoinHandled }: { tab: BarberTab; joinCode?: string; onJoinHandled: () => void }) {
  if (tab === 'team') return <ShopTab joinCode={joinCode} onJoinHandled={onJoinHandled} />;
  return <BarberWork tab={tab} />;
}

function BarberWork({ tab }: { tab: Exclude<BarberTab, 'team'> }) {
  const me = useQuery({ queryKey: ['meBarber'], queryFn: () => api.barber.self() });
  if (me.isLoading) return <section className="pad"><Skeletons n={3} /></section>;
  if (me.error || !me.data) return <section className="pad"><QueryError error={me.error} retry={() => me.refetch()} /></section>;
  return tab === 'plan' ? <Plan me={me.data} /> : tab === 'customers' ? <Customers me={me.data} /> : <Settings me={me.data} />;
}

/** Links from the bot (waitlist alerts) open a barber's day: ?barber=&date=&service= */
function readDeepLink() {
  const p = new URLSearchParams(window.location.search);
  const uuid = /^[0-9a-f-]{36}$/i;
  const join = p.get('join');
  if (join && /^[A-Za-z0-9]{6,12}$/.test(join)) return { join: join.toUpperCase() } as const;
  const barber = p.get('barber');
  if (!barber || !uuid.test(barber)) return null;
  const date = p.get('date');
  const service = p.get('service');
  return {
    join: undefined,
    barber,
    date: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined,
    service: service && uuid.test(service) ? service : undefined,
  };
}

function SignOutSheet({ close }: { close: () => void }) {
  const { signOut, user } = useAuth();
  return (
    <>
      <h2>Hisobdan chiqasizmi?</h2>
      <p className="muted" style={{ marginBottom: 12 }}>
        {DEMO ? 'Boshqa rol bilan kirish uchun chiqing. Demo ma\'lumotlar saqlanib qoladi.' : `${user.name}, keyingi safar Telegram yoki SMS kod bilan qayta kirasiz. Navbatlaringiz saqlanib qoladi.`}
      </p>
      <div className="stack">
        <button type="button" className="cta center" onClick={() => { close(); void signOut(); }}>Chiqish</button>
        <button type="button" className="cta ghost center" onClick={close}>Qolish</button>
      </div>
    </>
  );
}

function NameSheet({ close }: { close: () => void }) {
  const { refresh } = useAuth();
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const save = async () => {
    try {
      await api.updateMe({ name: name.trim() });
      await refresh();
      close();
    } catch (e) {
      setErr(errMsg(e));
    }
  };
  return (
    <>
      <h2>Ismingiz qanday?</h2>
      <p className="muted" style={{ marginBottom: 12 }}>Sartarosh navbatingizni shu ism bilan ko'radi.</p>
      <label className="fld"><span>Ism</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Masalan: Ali Valiyev" autoFocus /></label>
      {err && <p className="err" role="alert">{err}</p>}
      <button type="button" className="cta center" disabled={name.trim().length < 2} onClick={save}>Saqlash</button>
    </>
  );
}

function Shell() {
  const { user, inTelegram } = useAuth();
  const isBarber = user.role === 'BARBER';
  const { openSheet } = useUi();
  const [link] = useState(readDeepLink);
  const [joinCode, setJoinCode] = useState<string | undefined>(link?.join);
  const [mode, setMode] = useState<Mode>(isBarber && !link?.barber ? 'barber' : 'client');
  const [cTab, setCTab] = useState<ClientTab>('find');
  const [bTab, setBTab] = useState<BarberTab>(joinCode ? 'team' : 'plan');
  const [openId, setOpenId] = useState<string | null>(link?.barber ?? null);
  const joinHandled = useCallback(() => setJoinCode(undefined), []);

  // Becoming a barber (e.g. from the register sheet) switches straight to the barber side.
  useEffect(() => {
    if (isBarber) setMode('barber');
  }, [isBarber]);

  // SMS sign-in knows only the phone: ask for a name once, barbers see it on every booking.
  useEffect(() => {
    if (user.name === 'Mijoz') openSheet((close) => <NameSheet close={close} />);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.id]);

  // An invite link opened by someone who is not a barber yet: create the profile first, then join.
  useEffect(() => {
    if (joinCode && !isBarber) {
      openSheet((close) => <RegisterBarberSheet close={close} hint="Sizni sartaroshxona jamoasiga taklif qilishdi. Avval sartarosh profilingizni yarating." />);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [move, setMove] = useState<BookingView | undefined>();

  const goFind = () => { setOpenId(null); setMove(undefined); setCTab('find'); };
  const asClient = mode === 'client';

  const tabs: { id: string; label: string; icon: 'calendar' | 'users' | 'sliders' | 'search' | 'ticket' | 'store' }[] = asClient
    ? [{ id: 'find', label: 'Sartaroshlar', icon: 'search' }, { id: 'mine', label: 'Navbatlarim', icon: 'ticket' }]
    : [{ id: 'plan', label: 'Reja', icon: 'calendar' }, { id: 'customers', label: 'Mijozlar', icon: 'users' }, { id: 'team', label: 'Jamoa', icon: 'store' }, { id: 'settings', label: 'Sozlamalar', icon: 'sliders' }];
  const current = asClient ? cTab : bTab;
  const select = (id: string) => {
    if (asClient) { setOpenId(null); setMove(undefined); setCTab(id as ClientTab); }
    else setBTab(id as BarberTab);
  };

  return (
    <>
      <header className="top">
        <div className="logo"><i aria-hidden="true" />Navbat</div>
        {isBarber && (
          <div className="seg" role="group" aria-label="Rejim">
            <button type="button" aria-pressed={mode === 'barber'} onClick={() => setMode('barber')}>Sartarosh</button>
            <button type="button" aria-pressed={mode === 'client'} onClick={() => setMode('client')}>Mijoz</button>
          </div>
        )}
        {!inTelegram && (
          <button type="button" className="mini" onClick={() => openSheet((close) => <SignOutSheet close={close} />)} aria-label="Hisobdan chiqish">Chiqish</button>
        )}
      </header>
      <main id="view">
        {asClient ? (
          cTab === 'find' ? (
            openId ? (
              <BarberProfile id={openId} move={move} initialDate={openId === link?.barber ? link?.date : undefined} initialServiceId={openId === link?.barber ? link?.service : undefined} onBack={() => { setOpenId(null); setMove(undefined); }} onDone={() => { setOpenId(null); setMove(undefined); setCTab('mine'); }} />
            ) : (
              <BarberList onOpen={setOpenId} canRegister={!isBarber} />
            )
          ) : (
            <MyBookings onFind={goFind} onMove={(b) => { setMove(b); setOpenId(b.barber.id); setCTab('find'); }} />
          )
        ) : (
          <BarberApp tab={bTab} joinCode={joinCode} onJoinHandled={joinHandled} />
        )}
      </main>
      <nav id="tabs" aria-label="Asosiy menyu">
        {tabs.map((t) => (
          <button key={t.id} type="button" aria-current={current === t.id ? 'page' : undefined} onClick={() => select(t.id)}>
            <Icon name={t.icon} />{t.label}
          </button>
        ))}
      </nav>
    </>
  );
}

export default function App() {
  return (
    <div className="stage">
      <div className="phone">
        <UiProvider>
          <Shell />
        </UiProvider>
      </div>
    </div>
  );
}
