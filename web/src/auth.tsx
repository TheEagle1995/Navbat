import { createContext, Fragment, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  api,
  ApiError,
  AuthResult,
  DEMO,
  errMsg,
  forgetAccount,
  loadSession,
  onSessionLost,
  rememberAccount,
  RememberedAccount,
  rememberedAccount,
  Role,
  SessionUser,
  setSession,
  storedRefreshToken,
} from './api';
import { formatPhone, validPhone } from './lib';
import { initTelegram } from './telegram';
import { openExternal } from './account';
import { t, tk, useLang } from './i18n';
import { LangSelect, ThemeSelect } from './lang';

/** Accounts created by SMS sign-in carry this name until onboarding sets the real one. */
const PLACEHOLDER_NAME = 'Mijoz';

type State =
  | { status: 'loading' }
  | { status: 'signin'; notice?: string }
  | { status: 'onboarding'; user: SessionUser }
  | { status: 'error'; message: string; retry?: boolean }
  | { status: 'ready'; user: SessionUser };

interface AuthApi {
  user: SessionUser;
  /** Use after an endpoint that returns a fresh session (e.g. becoming a barber). */
  apply: (r: AuthResult) => void;
  /** Re-reads the account. */
  refresh: () => Promise<SessionUser>;
  signOut: () => Promise<void>;
}
const AuthContext = createContext<AuthApi | null>(null);
export const useAuth = () => {
  const v = useContext(AuthContext);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
};

function Logo() {
  return (
    <div className="logo" style={{ justifyContent: 'flex-start' }}>
      <i aria-hidden="true" />
      Navbat
    </div>
  );
}

function Screen({ children }: { children: ReactNode }) {
  return (
    <div className="auth">
      <div className="auth-in">
        <div className="auth-top">
          <Logo />
          <span className="prefs">
            <ThemeSelect />
            <LangSelect />
          </span>
        </div>
        {children}
      </div>
    </div>
  );
}

/* ---------- local development ---------- */
function DevLogin({ onDone, onBack }: { onDone: (r: AuthResult) => void; onBack: () => void }) {
  const [phone, setPhone] = useState('+998 90 111 22 33');
  const [name, setName] = useState('Jasur Karimov');
  const [role, setRole] = useState<Role>('BARBER');
  const [err, setErr] = useState('');
  const submit = async () => {
    setErr('');
    try {
      onDone(await api.auth.dev({ phone, name, role }));
    } catch (e) {
      setErr(errMsg(e));
    }
  };
  return (
    <>
      <h1 className="display auth-h">{t("Dev kirish")}</h1>
      <p className="muted" style={{ marginBottom: 14 }}>{t("Faqat development uchun (API da AUTH_DEV_ENABLED=true).")}</p>
      <label className="fld"><span>{t("Telefon")}</span><input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" /></label>
      <label className="fld"><span>{t("Ism")}</span><input value={name} onChange={(e) => setName(e.target.value)} /></label>
      <div className="seg3" style={{ gridTemplateColumns: 'repeat(2,1fr)', marginBottom: 14 }}>
        {(['CLIENT', 'BARBER'] as Role[]).map((r) => (
          <button key={r} type="button" className="chip" aria-pressed={role === r} onClick={() => setRole(r)}>{r === 'CLIENT' ? t("Mijoz") : t("Sartarosh")}</button>
        ))}
      </div>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="stack">
        <button type="button" className="cta center" onClick={submit}>{t("Kirish")}</button>
        <button type="button" className="mini" onClick={onBack}>{t("Orqaga")}</button>
      </div>
    </>
  );
}

/* ---------- sign in: phone + SMS code ---------- */
function DemoHint({ onPick }: { onPick: (phone: string) => void }) {
  const [msg, setMsg] = useState('');
  const reset = async () => {
    const { resetDemo } = await import('./demo');
    resetDemo();
    setMsg(t("Demo ma'lumotlar qayta tiklandi."));
  };
  const people: [string, string, string][] = [
    ['+998 90 333 44 55', tk('Mijoz'), 'Ali Valiyev'],
    ['+998 90 111 22 33', tk('Sartaroshxona egasi'), 'Jasur Karimov'],
    ['+998 90 222 33 44', tk('Usta'), 'Bekzod Aliyev'],
  ];
  return (
    <div className="demo-hint">
      <strong>{t("Sinov versiyasi")}</strong>
      <p>{t("Server kerak emas, ma'lumotlar namunaviy va faqat shu telefonda. SMS kod har doim {code}. Tayyor hisoblar:", { code: '123456' })}</p>
      <div className="demo-people">
        {people.map(([p, role, name]) => (
          <button key={p} type="button" onClick={() => onPick(p)}>
            <span className="num">{p}</span>
            <small>{t(role)}, {name}</small>
          </button>
        ))}
      </div>
      <p>{t("Yangi hisob uchun \"Ro'yxatdan o'tish\"ni tanlang, istalgan raqam bilan.")}</p>
      <button type="button" className="mini" onClick={reset}>{t("Demo ma'lumotlarni qayta tiklash")}</button>
      {msg && <p role="status">{msg}</p>}
    </div>
  );
}

type Purpose = 'login' | 'register';
type Step = 'welcome' | 'back' | 'register' | 'login' | 'code' | 'tg' | 'dev';
type Kind = 'client' | 'barber';

function KindPicker({ kind, onChange }: { kind: Kind; onChange: (k: Kind) => void }) {
  return (
    <fieldset>
      <legend>{t("Ilovadan qanday foydalanasiz?")}</legend>
      <div className="kinds">
        <button type="button" className="kind" aria-pressed={kind === 'client'} onClick={() => onChange('client')}>
          <strong>{t("Navbat olaman")}</strong>
          <small>{t("Sartarosh tanlab, bo'sh vaqtga yozilaman")}</small>
        </button>
        <button type="button" className="kind" aria-pressed={kind === 'barber'} onClick={() => onChange('barber')}>
          <strong>{t("Men sartaroshman")}</strong>
          <small>{t("Mijozlarim va kunlik rejam shu yerda bo'ladi")}</small>
        </button>
      </div>
    </fieldset>
  );
}

/**
 * First launch: welcome → register (name, phone, role) or log in (phone) → SMS code.
 * After signing out the phone remembers the last account: one tap sends it a new code.
 */
function SignIn({
  onDone,
  onNew,
  notice,
  remembered,
  onForget,
}: {
  onDone: (r: AuthResult) => void;
  onNew: (r: AuthResult) => void;
  notice?: string;
  remembered: RememberedAccount | null;
  onForget: () => void;
}) {
  const [step, setStep] = useState<Step>(remembered ? 'back' : 'welcome');
  const [purpose, setPurpose] = useState<Purpose>('login');
  const [phone, setPhone] = useState(remembered ? formatPhone(remembered.phone) : '');
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Kind>('client');
  const [shop, setShop] = useState('');
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState<string | undefined>();
  const [err, setErr] = useState<{ text: string; code?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const sent = useRef('');
  const [methods, setMethods] = useState<{ telegram: boolean; sms: boolean }>({ telegram: false, sms: true });
  const [tg, setTg] = useState<{ id: string; url: string } | null>(null);

  useEffect(() => {
    api.auth.methods().then(setMethods).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = window.setTimeout(() => setWait((w) => w - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [wait]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr({ text: errMsg(e), code: e instanceof ApiError ? e.code : undefined });
    } finally {
      setBusy(false);
    }
  };

  const go = (s: Step) => {
    setErr(null);
    setStep(s);
  };

  const send = (p: string, why: Purpose) =>
    run(async () => {
      const r = await api.auth.otpSend(p, why);
      sent.current = p;
      setPurpose(why);
      setWait(r.retryAfterSec);
      setDevCode(r.devCode);
      setCode('');
      setStep('code');
    });

  const verify = (c: string) =>
    run(async () => {
      const r = await api.auth.otpVerify(sent.current, c, purpose === 'register' ? name.trim() : undefined);
      if (purpose === 'register' && kind === 'barber' && r.user.role !== 'BARBER') {
        setSession(r); // the next call needs this session
        onDone(await api.barbers.register({ displayName: name.trim(), shopName: shop.trim() || undefined }));
        return;
      }
      if (r.isNew || r.user.name === PLACEHOLDER_NAME) onNew(r);
      else onDone(r);
    });

  /** Free sign-in: the bot sends the code to whoever opens the link. */
  const startTelegram = () =>
    run(async () => {
      const r = await api.auth.telegramLoginStart();
      setTg({ id: r.id, url: r.url });
      setCode('');
      setStep('tg');
      openExternal(r.url);
    });

  const verifyTelegram = (c: string) =>
    run(async () => {
      const r = await api.auth.telegramLoginVerify(tg!.id, c);
      if (r.isNew || r.user.name === PLACEHOLDER_NAME) onNew(r);
      else onDone(r);
    });

  const canRegister = name.trim().length >= 2 && validPhone(phone);

  /** A wrong-door error offers the right door, keeping what was typed. */
  const errorBox = err && (
    <div className="err" role="alert">
      {err.text}
      {err.code === 'NOT_REGISTERED' && (
        <button type="button" className="mini" style={{ marginLeft: 8 }} onClick={() => go('register')}>{t("Ro'yxatdan o'tish")}</button>
      )}
      {err.code === 'ALREADY_REGISTERED' && (
        <button type="button" className="mini" style={{ marginLeft: 8 }} onClick={() => send(phone, 'login')}>{t("Kirish")}</button>
      )}
    </div>
  );

  return (
    <Screen>
      {step === 'welcome' && (
        <>
          <h1 className="display auth-h">{t("Sartaroshga navbat, bir necha bosishda")}</h1>
          <p className="muted auth-sub">{t("Mijozlar bo'sh vaqtni ko'rib yoziladi, sartaroshlar kunini bir ekranda rejalashtiradi.")}</p>
          {notice && <p className="note-box" role="status">{notice}</p>}
          {errorBox}
          <div className="stack">
            {methods.telegram && (
              <button type="button" className="cta center" disabled={busy} onClick={startTelegram}>{t("Telegram orqali kirish")}</button>
            )}
            <button type="button" className={methods.telegram ? 'cta ghost center' : 'cta center'} onClick={() => go('register')}>
              {methods.telegram ? t("Telefon raqam bilan ro'yxatdan o'tish") : t("Ro'yxatdan o'tish")}
            </button>
            <button type="button" className="cta ghost center" onClick={() => go('login')}>
              {methods.telegram ? t("Telefon raqam bilan kirish") : t("Hisobim bor, kirish")}
            </button>
          </div>
          {methods.telegram && <p className="muted small auth-note">{t("Telegram orqali kirish bepul va tez: bot sizga kod yuboradi.")}</p>}
          {DEMO && <DemoHint onPick={(p) => { setPhone(p); go('login'); }} />}
          {!DEMO && import.meta.env.VITE_DEV_LOGIN === 'true' && (
            <button type="button" className="mini" style={{ marginTop: 14 }} onClick={() => go('dev')}>{t("Dev kirish")}</button>
          )}
        </>
      )}

      {step === 'back' && remembered && (
        <>
          <h1 className="display auth-h">{t('Qaytganingiz bilan, {name}', { name: remembered.name.split(' ')[0] })}</h1>
          <p className="muted auth-sub">
            {t('{phone} raqamiga kirish kodi yuboramiz.', { phone: formatPhone(remembered.phone) })}
          </p>
          {notice && <p className="note-box" role="status">{notice}</p>}
          {errorBox}
          <div className="stack">
            <button type="button" className="cta center" disabled={busy} onClick={() => send(remembered.phone, 'login')}>{t("Kirish")}</button>
            {methods.telegram && <button type="button" className="cta ghost center" disabled={busy} onClick={startTelegram}>{t("Telegram orqali kirish")}</button>}
            <button type="button" className="cta ghost center" onClick={() => { onForget(); setPhone(''); go('welcome'); }}>{t("Boshqa hisob")}</button>
          </div>
        </>
      )}

      {step === 'register' && (
        <>
          <h1 className="display auth-h">{t("Ro'yxatdan o'tish")}</h1>
          <p className="muted auth-sub">{t("Bir marta. Keyin telefoningiz sizni eslab qoladi.")}</p>
          <label className="fld">
            <span>{t("Ismingiz")}</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("Masalan: Ali Valiyev")} autoComplete="name" />
          </label>
          <label className="fld">
            <span>{t("Telefon raqam")}</span>
            <input type="tel" inputMode="tel" autoComplete="tel" placeholder="+998 90 123 45 67" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </label>
          <KindPicker kind={kind} onChange={setKind} />
          {kind === 'barber' && (
            <label className="fld">
              <span>{t("Sartaroshxona nomi (ixtiyoriy)")}</span>
              <input value={shop} onChange={(e) => setShop(e.target.value)} placeholder={t("Keyin ham qo'shsa bo'ladi")} />
            </label>
          )}
          {errorBox}
          <button type="button" className="cta center" disabled={busy || !canRegister} onClick={() => send(phone, 'register')}>{t("Kod olish")}</button>
          <div className="auth-links">
            <button type="button" className="mini" onClick={() => go('login')}>{t("Hisobim bor, kirish")}</button>
          </div>
        </>
      )}

      {step === 'login' && (
        <>
          <h1 className="display auth-h">{t("Kirish")}</h1>
          <p className="muted auth-sub">{t("Ro'yxatdan o'tgan raqamingizni kiriting, SMS bilan kod yuboramiz.")}</p>
          <label className="fld">
            <span>{t("Telefon raqam")}</span>
            <input
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="+998 90 123 45 67"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && validPhone(phone) && send(phone, 'login')}
            />
          </label>
          {errorBox}
          <button type="button" className="cta center" disabled={busy || !validPhone(phone)} onClick={() => send(phone, 'login')}>{t("Kod olish")}</button>
          <div className="auth-links">
            <button type="button" className="mini" onClick={() => go('register')}>{t("Ro'yxatdan o'tish")}</button>
          </div>
          {DEMO && <DemoHint onPick={(p) => setPhone(p)} />}
        </>
      )}

      {step === 'code' && (
        <>
          <h1 className="display auth-h">{t("SMS kod")}</h1>
          <p className="muted auth-sub">
            {t('{phone} raqamiga 6 xonali kod yuborildi.', { phone: formatPhone(sent.current) || sent.current })}
            {devCode && <> {t('Sinov kodi')}: <b className="num">{devCode}</b></>}
          </p>
          <label className="fld">
            <span>{t("Kod")}</span>
            <input
              className="code-in"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              autoFocus
              onChange={(e) => {
                const v = e.target.value.replace(/\D/g, '').slice(0, 6);
                setCode(v);
                if (v.length === 6 && !busy) verify(v);
              }}
            />
          </label>
          {errorBox}
          <button type="button" className="cta center" disabled={busy || code.length !== 6} onClick={() => verify(code)}>
            {purpose === 'register' ? t("Ro'yxatdan o'tish") : t("Kirish")}
          </button>
          <div className="auth-links">
            <button type="button" className="mini" disabled={busy || wait > 0} onClick={() => send(sent.current, purpose)}>
              {wait > 0 ? t('Qayta yuborish, {n} s', { n: wait }) : t("Kodni qayta yuborish")}
            </button>
            <button type="button" className="mini" onClick={() => go(purpose === 'register' ? 'register' : remembered && sent.current === remembered.phone ? 'back' : 'login')}>
              {t("Orqaga")}
            </button>
          </div>
        </>
      )}

      {step === 'tg' && tg && (
        <>
          <h1 className="display auth-h">{t("Telegram'dagi kod")}</h1>
          <p className="muted auth-sub">{t("Telegram'da Navbat boti ochildi. «Start» ni bosing, bot yuborgan 6 xonali kodni shu yerga kiriting.")}</p>
          <label className="fld">
            <span>{t("Kod")}</span>
            <input
              className="code-in"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              autoFocus
              onChange={(e) => {
                const v = e.target.value.replace(/\D/g, '').slice(0, 6);
                setCode(v);
                if (v.length === 6 && !busy) verifyTelegram(v);
              }}
            />
          </label>
          {errorBox}
          <button type="button" className="cta center" disabled={busy || code.length !== 6} onClick={() => verifyTelegram(code)}>{t("Kirish")}</button>
          <div className="auth-links">
            <button type="button" className="mini" onClick={() => openExternal(tg.url)}>{t("Botni qayta ochish")}</button>
            <button type="button" className="mini" onClick={() => go(remembered ? 'back' : 'welcome')}>{t("Orqaga")}</button>
          </div>
        </>
      )}

      {step === 'dev' && <DevLogin onDone={onDone} onBack={() => go('welcome')} />}
    </Screen>
  );
}

/* ---------- first sign-in: who are you ---------- */
function Onboarding({ user, onDone, onCancel }: { user: SessionUser; onDone: (r: AuthResult) => void; onCancel: () => void }) {
  const [name, setName] = useState(user.name === PLACEHOLDER_NAME ? '' : user.name);
  const [kind, setKind] = useState<'client' | 'barber'>('client');
  const [shop, setShop] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setErr('');
    try {
      const me = await api.updateMe({ name: name.trim() });
      if (kind === 'barber' && me.role !== 'BARBER') {
        onDone(await api.barbers.register({ displayName: name.trim(), shopName: shop.trim() || undefined }));
      } else {
        onDone({ token: '', user: { id: me.id, name: me.name, role: me.role, phone: me.phone, phoneVerified: me.phoneVerified } });
      }
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <h1 className="display auth-h">{t("Xush kelibsiz")}</h1>
      <p className="muted auth-sub">{t("Ikki savol, keyin boshlaymiz.")}</p>
      <label className="fld">
        <span>{t("Ismingiz")}</span>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("Masalan: Ali Valiyev")} autoComplete="name" />
      </label>
      <fieldset>
        <legend>{t("Ilovadan qanday foydalanasiz?")}</legend>
        <div className="kinds">
          <button type="button" className="kind" aria-pressed={kind === 'client'} onClick={() => setKind('client')}>
            <strong>{t("Navbat olaman")}</strong>
            <small>{t("Sartarosh tanlab, bo'sh vaqtga yozilaman")}</small>
          </button>
          <button type="button" className="kind" aria-pressed={kind === 'barber'} onClick={() => setKind('barber')}>
            <strong>{t("Men sartaroshman")}</strong>
            <small>{t("Mijozlarim va kunlik rejam shu yerda bo'ladi")}</small>
          </button>
        </div>
      </fieldset>
      {kind === 'barber' && (
        <label className="fld">
          <span>{t("Sartaroshxona nomi (ixtiyoriy)")}</span>
          <input value={shop} onChange={(e) => setShop(e.target.value)} placeholder={t("Keyin ham qo'shsa bo'ladi")} />
        </label>
      )}
      {err && <p className="err" role="alert">{err}</p>}
      <button type="button" className="cta center" disabled={busy || name.trim().length < 2} onClick={submit}>{t("Boshlash")}</button>
      <div className="auth-links">
        <button type="button" className="mini" onClick={onCancel}>{t("Boshqa raqam bilan kirish")}</button>
      </div>
    </Screen>
  );
}

/* ---------- provider ---------- */
export function AuthProvider({ children }: { children: ReactNode }) {
  const lang = useLang();
  const qc = useQueryClient();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [remembered, setRemembered] = useState<RememberedAccount | null>(null);

  /** A session from the server, or (token '') an updated user on the current session. */
  const apply = useCallback((r: AuthResult) => {
    if (r.token) setSession(r);
    if (r.user.name === PLACEHOLDER_NAME) {
      setState({ status: 'onboarding', user: r.user });
      return;
    }
    if (r.user.phone) {
      const a = { name: r.user.name, phone: r.user.phone };
      setRemembered(a);
      void rememberAccount(a);
    }
    setState({ status: 'ready', user: r.user });
  }, []);

  const startNew = useCallback((r: AuthResult) => {
    setSession(r);
    setState({ status: 'onboarding', user: r.user });
  }, []);

  const restore = useCallback(() => {
    const rt = storedRefreshToken();
    if (!rt) {
      setState({ status: 'signin' });
      return;
    }
    setState({ status: 'loading' });
    api.auth
      .refresh(rt)
      .then(apply)
      .catch((e) => {
        if ((e as { status?: number }).status === 401) {
          setSession(null);
          setState({ status: 'signin', notice: t('Sessiya tugagan. Qayta kiring.') });
        } else setState({ status: 'error', message: t("Internet yo'q yoki server javob bermayapti."), retry: true });
      });
  }, [apply]);

  useEffect(() => {
    onSessionLost(() => {
      qc.clear();
      setState({ status: 'signin', notice: t('Sessiya tugadi. Qayta kiring.') });
    });
    return () => onSessionLost(null);
  }, [qc]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // Saved session and last account come from durable storage before anything else.
      const [, acct] = await Promise.all([loadSession(), rememberedAccount()]);
      if (cancelled) return;
      setRemembered(acct);
      // Opened inside Telegram (if the web build is ever used as a Mini App): sign in with initData.
      const initData = DEMO ? null : initTelegram();
      if (initData) {
        api.auth.telegram(initData).then(apply).catch((e) => setState({ status: 'error', message: errMsg(e) }));
        return;
      }
      restore();
    })();
    return () => {
      cancelled = true;
    };
  }, [apply, restore]);

  const refresh = useCallback(async () => {
    const me = await api.me();
    const user: SessionUser = { id: me.id, name: me.name, role: me.role, phone: me.phone, phoneVerified: me.phoneVerified };
    if (user.phone) void rememberAccount({ name: user.name, phone: user.phone });
    setState({ status: 'ready', user });
    return user;
  }, []);

  const signOut = useCallback(async () => {
    const rt = storedRefreshToken();
    if (rt) await api.auth.logout(rt).catch(() => undefined);
    setSession(null);
    qc.clear();
    setState({ status: 'signin' });
  }, [qc]);

  // The server sends reminders, SMS and bot replies in the app's language.
  const userId = state.status === 'ready' ? state.user.id : null;
  useEffect(() => {
    if (userId) api.updateMe({ locale: lang }).catch(() => undefined);
  }, [userId, lang]);

  let view: ReactNode;
  if (state.status === 'loading') view = <Screen><p className="muted auth-sub">{t("Yuklanmoqda...")}</p></Screen>;
  else if (state.status === 'error')
    view = (
      <Screen>
        <p className="muted auth-sub">{state.message}</p>
        {state.retry && <button type="button" className="cta center" onClick={restore}>{t("Qayta urinish")}</button>}
      </Screen>
    );
  else if (state.status === 'signin')
    view = (
      <SignIn
        key={remembered?.phone ?? 'new'}
        onDone={apply}
        onNew={startNew}
        notice={state.notice}
        remembered={remembered}
        onForget={() => {
          setRemembered(null);
          void forgetAccount();
        }}
      />
    );
  else if (state.status === 'onboarding') view = <Onboarding user={state.user} onDone={apply} onCancel={signOut} />;
  else view = <AuthContext.Provider value={{ user: state.user, apply, refresh, signOut }}>{children}</AuthContext.Provider>;
  // Keyed by language: switching remounts the screens (not this provider), so every text is redrawn.
  return <Fragment key={lang}>{view}</Fragment>;
}
