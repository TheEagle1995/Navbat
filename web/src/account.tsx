import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, DEMO, errMsg, forgetAccount, legalUrl } from './api';
import { useAuth } from './auth';
import { formatPhone } from './lib';
import { tg } from './telegram';
import { isNative } from './native';
import { Avatar, Icon, useUi } from './ui';
import { getLang, t } from './i18n';
import { LangSelect, ThemeSelect } from './lang';

export function openExternal(url: string) {
  const w = tg();
  if (w?.openTelegramLink && url.startsWith('https://t.me/')) w.openTelegramLink(url);
  // In the Android app a top-level navigation to another host is handed to the system browser
  // (or the Telegram / Play app); window.open would stay inside the WebView.
  else if (isNative()) window.location.href = url;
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
      <h2>{t("Ismingiz")}</h2>
      <label className="fld"><span>{t("Ism")}</span><input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></label>
      {m.error && <p className="err" role="alert">{errMsg(m.error)}</p>}
      <button type="button" className="cta center" disabled={name.trim().length < 2 || m.isPending} onClick={() => m.mutate()}>{t("Saqlash")}</button>
    </>
  );
}

function SignOutSheet({ close }: { close: () => void }) {
  const { signOut } = useAuth();
  return (
    <>
      <h2>{t("Hisobdan chiqasizmi?")}</h2>
      <p className="muted" style={{ marginBottom: 12 }}>{t("Keyingi safar telefon raqam va SMS kod bilan qayta kirasiz. Navbatlaringiz va mijozlaringiz saqlanib qoladi.")}</p>
      <div className="stack">
        <button type="button" className="cta center" onClick={() => { close(); void signOut(); }}>{t("Chiqish")}</button>
        <button type="button" className="cta ghost center" onClick={close}>{t("Qolish")}</button>
      </div>
    </>
  );
}

function DeleteAccountSheet({ close }: { close: () => void }) {
  const { signOut } = useAuth();
  const [typed, setTyped] = useState('');
  const word = t("O'CHIRISH");
  const m = useMutation({
    mutationFn: api.deleteMe,
    onSuccess: async () => {
      close();
      await forgetAccount();
      await signOut();
    },
  });
  return (
    <>
      <h2>{t("Hisobni o'chirasizmi?")}</h2>
      <p className="muted" style={{ marginBottom: 8 }}>{t("Hisob, sartarosh profili va jadvali, sharhlaringiz va Telegram bog'lanishi butunlay o'chiriladi, kelgusi navbatlar bekor qilinadi. Buni qaytarib bo'lmaydi.")}</p>
      <p className="muted small" style={{ marginBottom: 12 }}>{t("Pro obunasi Google Play orqali bo'lsa, uni Google Play'da alohida bekor qiling.")}</p>
      <label className="fld"><span>{t("Tasdiqlash uchun {word} deb yozing", { word })}</span><input value={typed} onChange={(e) => setTyped(e.target.value)} autoCapitalize="characters" autoComplete="off" /></label>
      {m.error && <p className="err" role="alert">{errMsg(m.error)}</p>}
      <div className="stack">
        <button type="button" className="cta danger center" disabled={typed.trim().toUpperCase() !== word.toUpperCase() || m.isPending} onClick={() => m.mutate()}>{t("Hisobni o'chirish")}</button>
        <button type="button" className="cta ghost center" onClick={close}>{t("Bekor qilish")}</button>
      </div>
    </>
  );
}

export function UnlinkSheet({ close }: { close: () => void }) {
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
      <h2>{t("Telegram'ni uzasizmi?")}</h2>
      <p className="muted" style={{ marginBottom: 12 }}>{t("Eslatmalar Telegram'ga kelmay qoladi. Sartarosh ruxsat bergan bo'lsa, SMS orqali keladi.")}</p>
      {m.error && <p className="err" role="alert">{errMsg(m.error)}</p>}
      <div className="stack">
        <button type="button" className="cta danger center" disabled={m.isPending} onClick={() => m.mutate()}>{t("Uzish")}</button>
        <button type="button" className="cta ghost center" onClick={close}>{t("Qoldirish")}</button>
      </div>
    </>
  );
}

/** Account block: name, phone, Telegram notifications and sign-out. */
/** `hideTelegram`: the barber settings have their own Telegram screen. */
export function AccountCard({ hideTelegram = false }: { hideTelegram?: boolean }) {
  const { user } = useAuth();
  const { openSheet, toast } = useUi();
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ['me'], queryFn: api.me });
  const [waiting, setWaiting] = useState(false);
  const linked = !!me.data?.telegramLinked;
  const privacyUrl = legalUrl('/privacy', getLang());
  const termsUrl = legalUrl('/terms', getLang());

  // After the bot opens, check back until the link lands (TanStack also refetches on return to the app).
  useEffect(() => {
    if (!waiting) return;
    if (linked) {
      setWaiting(false);
      toast(t("Telegram ulandi. Eslatmalar endi u yerga keladi."));
      return;
    }
    const timer = window.setInterval(() => me.refetch(), 3000);
    const stop = window.setTimeout(() => setWaiting(false), 5 * 60_000);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(stop);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting, linked]);

  const link = useMutation({
    mutationFn: api.telegramLink,
    onSuccess: (r) => {
      if (r.linked) {
        qc.invalidateQueries({ queryKey: ['me'] });
        toast(DEMO ? t("Demo: Telegram ulandi.") : t("Telegram ulandi."));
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
          <small className="num">{user.phone ? formatPhone(user.phone) : t("Telefon yo'q")}</small>
        </span>
        <button type="button" className="mini" onClick={() => openSheet((close) => <NameSheet current={user.name} close={close} />)}>{t("O'zgartirish")}</button>
      </div>
      {!hideTelegram && <div className="account-row">
        <Icon name="bell" className="sm" />
        <span className="grow">
          <strong>{t("Telegram eslatmalari")}</strong>
          <small>{linked ? t("Ulangan: eslatmalar Telegram'ga keladi") : waiting ? t("Botda Start ni bosing, so'ng ilovaga qayting") : t("Navbat eslatmalari Telegram'ga kelishi uchun ulang")}</small>
        </span>
        {linked ? (
          <button type="button" className="mini" onClick={() => openSheet((close) => <UnlinkSheet close={close} />)}>{t("Uzish")}</button>
        ) : (
          <button type="button" className="mini strong" disabled={link.isPending} onClick={() => link.mutate()}>{waiting ? t("Qayta ochish") : t("Ulash")}</button>
        )}
      </div>}
      <LangSelect variant="row" />
      <ThemeSelect variant="row" />
      <button type="button" className="account-out" onClick={() => openSheet((close) => <SignOutSheet close={close} />)}>{t("Hisobdan chiqish")}</button>
      <div className="account-legal">
        {privacyUrl && <button type="button" className="linkish" onClick={() => openExternal(privacyUrl)}>{t("Maxfiylik siyosati")}</button>}
        {termsUrl && <button type="button" className="linkish" onClick={() => openExternal(termsUrl)}>{t("Foydalanish shartlari")}</button>}
        <button type="button" className="linkish danger" onClick={() => openSheet((close) => <DeleteAccountSheet close={close} />)}>{t("Hisobni o'chirish")}</button>
      </div>
    </div>
  );
}

/** Client side "Profil" tab. */
export function ProfileScreen() {
  return (
    <section className="pad">
      <h1 className="display">{t("Profil")}</h1>
      <p className="sub">{t("Hisobingiz va eslatmalar")}</p>
      <AccountCard />
    </section>
  );
}
