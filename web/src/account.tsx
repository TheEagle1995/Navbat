import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, DEMO, errMsg } from './api';
import { useAuth } from './auth';
import { formatPhone } from './lib';
import { tg } from './telegram';
import { Avatar, Icon, useUi } from './ui';

function openExternal(url: string) {
  const w = tg();
  if (w?.openTelegramLink && url.startsWith('https://t.me/')) w.openTelegramLink(url);
  else window.open(url, '_blank', 'noopener');
}

function NameSheet({ current, close }: { current: string; close: () => void }) {
  const { refresh } = useAuth();
  const qc = useQueryClient();
  const [name, setName] = useState(current);
  const m = useMutation({
    mutationFn: () => api.updateMe({ name: name.trim() }),
    onSuccess: async () => {
      await refresh();
      qc.invalidateQueries({ queryKey: ['me'] });
      close();
    },
  });
  return (
    <>
      <h2>Ismingiz</h2>
      <label className="fld"><span>Ism</span><input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></label>
      {m.error && <p className="err" role="alert">{errMsg(m.error)}</p>}
      <button type="button" className="cta center" disabled={name.trim().length < 2 || m.isPending} onClick={() => m.mutate()}>Saqlash</button>
    </>
  );
}

function SignOutSheet({ close }: { close: () => void }) {
  const { signOut } = useAuth();
  return (
    <>
      <h2>Hisobdan chiqasizmi?</h2>
      <p className="muted" style={{ marginBottom: 12 }}>Keyingi safar telefon raqam va SMS kod bilan qayta kirasiz. Navbatlaringiz va mijozlaringiz saqlanib qoladi.</p>
      <div className="stack">
        <button type="button" className="cta center" onClick={() => { close(); void signOut(); }}>Chiqish</button>
        <button type="button" className="cta ghost center" onClick={close}>Qolish</button>
      </div>
    </>
  );
}

function UnlinkSheet({ close }: { close: () => void }) {
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: api.unlinkTelegram,
    onSuccess: (me) => {
      qc.setQueryData(['me'], me);
      close();
    },
  });
  return (
    <>
      <h2>Telegram'ni uzasizmi?</h2>
      <p className="muted" style={{ marginBottom: 12 }}>Eslatmalar Telegram'ga kelmay qoladi. Sartarosh ruxsat bergan bo'lsa, SMS orqali keladi.</p>
      {m.error && <p className="err" role="alert">{errMsg(m.error)}</p>}
      <div className="stack">
        <button type="button" className="cta danger center" disabled={m.isPending} onClick={() => m.mutate()}>Uzish</button>
        <button type="button" className="cta ghost center" onClick={close}>Qoldirish</button>
      </div>
    </>
  );
}

/** Account block: name, phone, Telegram notifications and sign-out. */
export function AccountCard() {
  const { user } = useAuth();
  const { openSheet, toast } = useUi();
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ['me'], queryFn: api.me });
  const [waiting, setWaiting] = useState(false);
  const linked = !!me.data?.telegramLinked;

  // After the bot opens, check back until the link lands (TanStack also refetches on return to the app).
  useEffect(() => {
    if (!waiting) return;
    if (linked) {
      setWaiting(false);
      toast("Telegram ulandi. Eslatmalar endi u yerga keladi.");
      return;
    }
    const t = window.setInterval(() => me.refetch(), 3000);
    const stop = window.setTimeout(() => setWaiting(false), 5 * 60_000);
    return () => {
      window.clearInterval(t);
      window.clearTimeout(stop);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting, linked]);

  const link = useMutation({
    mutationFn: api.telegramLink,
    onSuccess: (r) => {
      if (r.linked) {
        qc.invalidateQueries({ queryKey: ['me'] });
        toast(DEMO ? 'Demo: Telegram ulandi.' : 'Telegram ulandi.');
        return;
      }
      if (r.url) {
        setWaiting(true);
        openExternal(r.url);
      }
    },
    onError: (e) => toast(errMsg(e)),
  });

  return (
    <div className="account">
      <div className="account-top">
        <Avatar name={user.name} />
        <span className="grow">
          <strong>{user.name}</strong>
          <small className="num">{user.phone ? formatPhone(user.phone) : "Telefon yo'q"}</small>
        </span>
        <button type="button" className="mini" onClick={() => openSheet((close) => <NameSheet current={user.name} close={close} />)}>O'zgartirish</button>
      </div>
      <div className="account-row">
        <Icon name="bell" className="sm" />
        <span className="grow">
          <strong>Telegram eslatmalari</strong>
          <small>{linked ? 'Ulangan: eslatmalar Telegram\'ga keladi' : waiting ? 'Botda Start ni bosing, so\'ng ilovaga qayting' : 'Navbat eslatmalari Telegram\'ga kelishi uchun ulang'}</small>
        </span>
        {linked ? (
          <button type="button" className="mini" onClick={() => openSheet((close) => <UnlinkSheet close={close} />)}>Uzish</button>
        ) : (
          <button type="button" className="mini strong" disabled={link.isPending} onClick={() => link.mutate()}>{waiting ? 'Qayta ochish' : 'Ulash'}</button>
        )}
      </div>
      <button type="button" className="account-out" onClick={() => openSheet((close) => <SignOutSheet close={close} />)}>Hisobdan chiqish</button>
    </div>
  );
}

/** Client side "Profil" tab. */
export function ProfileScreen() {
  return (
    <section className="pad">
      <h1 className="display">Profil</h1>
      <p className="sub">Hisobingiz va eslatmalar</p>
      <AccountCard />
    </section>
  );
}
