import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, BookingView } from './api';
import { ProfileScreen } from './account';
import { useAuth } from './auth';
import { BarberList, BarberProfile, MyBookings, RegisterBarberSheet } from './client';
import { ProBadge, ShopTab } from './shop';
import { Customers, Plan, Settings, Week } from './barber';
import { Icon, QueryError, Skeletons, UiProvider, useUi } from './ui';
import { t } from './i18n';
import { onBack } from './native';

type Mode = 'client' | 'barber';
type ClientTab = 'find' | 'mine' | 'profile';
type BarberTab = 'plan' | 'week' | 'customers' | 'team' | 'settings';

function BarberApp({ tab, go, joinCode, onJoinHandled }: { tab: BarberTab; go: (t: BarberTab) => void; joinCode?: string; onJoinHandled: () => void }) {
  if (tab === 'team') return <ShopTab joinCode={joinCode} onJoinHandled={onJoinHandled} />;
  return <BarberWork tab={tab} go={go} />;
}

function BarberWork({ tab, go }: { tab: Exclude<BarberTab, 'team'>; go: (t: BarberTab) => void }) {
  const me = useQuery({ queryKey: ['meBarber'], queryFn: () => api.barber.self() });
  if (me.isLoading) return <section className="pad"><Skeletons n={3} /></section>;
  if (me.error || !me.data) return <section className="pad"><QueryError error={me.error} retry={() => me.refetch()} /></section>;
  if (tab === 'plan') return <Plan me={me.data} />;
  if (tab === 'week') return <Week me={me.data} onOpenDay={() => go('plan')} />;
  if (tab === 'customers') return <Customers me={me.data} />;
  return <Settings me={me.data} onOpenTeam={() => go('team')} />;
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

/** Where the user was, so a language switch (which remounts the screens) keeps the same tab. */
const kept: { userId?: string; mode?: Mode; cTab?: ClientTab; bTab?: BarberTab } = {};

function Shell() {
  const { user } = useAuth();
  const back = kept.userId === user.id ? kept : null;
  const isBarber = user.role === 'BARBER';
  const { openSheet } = useUi();
  const [link] = useState(() => (back ? null : readDeepLink()));
  const [joinCode, setJoinCode] = useState<string | undefined>(link?.join);
  const [mode, setMode] = useState<Mode>(back?.mode ?? (isBarber && !link?.barber ? 'barber' : 'client'));
  const [cTab, setCTab] = useState<ClientTab>(back?.cTab ?? 'find');
  const [bTab, setBTab] = useState<BarberTab>(back?.bTab ?? (joinCode ? 'team' : 'plan'));
  useEffect(() => {
    Object.assign(kept, { userId: user.id, mode, cTab, bTab });
  }, [user.id, mode, cTab, bTab]);
  const [openId, setOpenId] = useState<string | null>(link?.barber ?? null);
  const joinHandled = useCallback(() => setJoinCode(undefined), []);

  // Becoming a barber (e.g. from the register sheet) switches straight to the barber side.
  useEffect(() => {
    if (isBarber) setMode('barber');
  }, [isBarber]);

  // An invite link opened by someone who is not a barber yet: create the profile first, then join.
  useEffect(() => {
    if (joinCode && !isBarber) {
      openSheet((close) => <RegisterBarberSheet close={close} hint={t("Sizni sartaroshxona jamoasiga taklif qilishdi. Avval sartarosh profilingizni yarating.")} />);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [move, setMove] = useState<BookingView | undefined>();

  const goFind = () => { setOpenId(null); setMove(undefined); setCTab('find'); };
  const asClient = mode === 'client';

  // Android back: a barber profile returns to the list, any other tab returns to the first one.
  const nav = useRef({ asClient, openId, cTab, bTab });
  nav.current = { asClient, openId, cTab, bTab };
  useEffect(
    () =>
      onBack(() => {
        const n = nav.current;
        if (n.asClient && n.openId) { setOpenId(null); setMove(undefined); return true; }
        if (n.asClient && n.cTab !== 'find') { setCTab('find'); return true; }
        if (!n.asClient && n.bTab !== 'plan') { setBTab('plan'); return true; }
        return false;
      }),
    [],
  );

  // The team tab is also a way into Pro, so it always carries a small PRO tag.
  const tabs: { id: string; label: string; icon: string; pro?: boolean }[] = asClient
    ? [{ id: 'find', label: t("Sartaroshlar"), icon: 'search' }, { id: 'mine', label: t("Navbatlarim"), icon: 'ticket' }, { id: 'profile', label: t("Profil"), icon: 'user' }]
    : [
        { id: 'plan', label: t("Bugun"), icon: 'clock' },
        { id: 'week', label: t("Hafta"), icon: 'calendar' },
        { id: 'customers', label: t("Mijozlar"), icon: 'users' },
        { id: 'team', label: t("Jamoa"), icon: 'store', pro: true },
        { id: 'settings', label: t("Sozlamalar"), icon: 'cog' },
      ];
  const current = asClient ? cTab : bTab;
  const select = (id: string) => {
    if (asClient) { setOpenId(null); setMove(undefined); setCTab(id as ClientTab); }
    else setBTab(id as BarberTab);
  };

  return (
    <>
      <header className="top">
        <div className="brand">
          <div className="logo"><i aria-hidden="true" />Navbat</div>
          {isBarber && !asClient && <ProBadge />}
        </div>
        {isBarber && (
          <div className="seg" role="group" aria-label={t("Rejim")}>
            <button type="button" aria-pressed={mode === 'barber'} onClick={() => setMode('barber')}>{t("Sartarosh")}</button>
            <button type="button" aria-pressed={mode === 'client'} onClick={() => setMode('client')}>{t("Mijoz")}</button>
          </div>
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
          ) : cTab === 'profile' ? (
            <ProfileScreen />
          ) : (
            <MyBookings onFind={goFind} onMove={(b) => { setMove(b); setOpenId(b.barber.id); setCTab('find'); }} />
          )
        ) : (
          <BarberApp tab={bTab} go={setBTab} joinCode={joinCode} onJoinHandled={joinHandled} />
        )}
      </main>
      <nav id="tabs" aria-label={t("Asosiy menyu")}>
        {tabs.map((t) => (
          <button key={t.id} type="button" aria-current={current === t.id ? 'page' : undefined} onClick={() => select(t.id)}>
            <span className="tabic"><Icon name={t.icon} />{t.pro && <em>PRO</em>}</span><span>{t.label}</span>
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
