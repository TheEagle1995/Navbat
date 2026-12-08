import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, AuthResult, DEMO, errMsg, onSessionLost, Role, SessionUser, setSession, storedRefreshToken } from './api';
import { validPhone } from './lib';
import { initTelegram, tg } from './telegram';

type State =
  | { status: 'loading' }
  | { status: 'signin'; notice?: string }
  | { status: 'error'; message: string }
  | { status: 'ready'; user: SessionUser };

interface AuthApi {
  user: SessionUser;
  /** True inside the Telegram Mini App, where signing out makes no sense (Telegram signs in again). */
  inTelegram: boolean;
  /** Use after an endpoint that returns a fresh session (e.g. becoming a barber). */
  apply: (r: AuthResult) => void;
  /** Re-reads the account, e.g. after the phone number was verified in the bot. */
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

function Splash({ children }: { children: ReactNode }) {
  return (
    <div className="splash">
      <div>
        <div className="logo"><i aria-hidden="true" />Navbat</div>
        {children}
      </div>
    </div>
  );
}

/* ---------- demo build ---------- */
function DemoLogin({ onDone }: { onDone: (r: AuthResult) => void }) {
  const [err, setErr] = useState('');
  const enter = async (role: string) => {
    try {
      onDone(await api.auth.dev({ phone: '', name: '', role: role as Role }));
    } catch (e) {
      setErr(errMsg(e));
    }
  };
  const reset = async () => {
    const { resetDemo } = await import('./demo');
    resetDemo();
    setErr("Demo ma'lumotlar qayta tiklandi.");
  };
  return (
    <div className="splash" style={{ textAlign: 'left' }}>
      <div style={{ width: '100%', maxWidth: 360 }}>
        <Logo />
        <p className="muted" style={{ margin: '6px 0 16px' }}>
          Bu sinov versiyasi. Server kerak emas: ma'lumotlar namunaviy va faqat shu telefonda saqlanadi. Kim sifatida kirasiz?
        </p>
        <div className="stack">
          <button type="button" className="cta" onClick={() => enter('CLIENT')}><span>Mijoz</span><small style={{ opacity: 0.75 }}>Ali Valiyev</small></button>
          <button type="button" className="cta" onClick={() => enter('BARBER')}><span>Sartaroshxona egasi</span><small style={{ opacity: 0.75 }}>Jasur Karimov</small></button>
          <button type="button" className="cta ghost" onClick={() => enter('MEMBER')}><span>Usta</span><small>Bekzod Aliyev</small></button>
        </div>
        {err && <p className="muted" role="status" style={{ marginTop: 12 }}>{err}</p>}
        <button type="button" className="mini" style={{ marginTop: 18 }} onClick={reset}>Demo ma'lumotlarni qayta tiklash</button>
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
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    setErr('');
    try {
      onDone(await api.auth.dev({ phone, name, role }));
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <h1 className="display" style={{ fontSize: 24 }}>Dev kirish</h1>
      <p className="muted" style={{ marginBottom: 14 }}>Faqat development uchun (API da AUTH_DEV_ENABLED=true).</p>
      <label className="fld"><span>Telefon</span><input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" /></label>
      <label className="fld"><span>Ism</span><input value={name} onChange={(e) => setName(e.target.value)} /></label>
      <fieldset>
        <legend>Rol</legend>
        <div className="seg3" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
          {(['CLIENT', 'BARBER'] as Role[]).map((r) => (
            <button key={r} type="button" className="chip" aria-pressed={role === r} onClick={() => setRole(r)}>{r === 'CLIENT' ? 'Mijoz' : 'Sartarosh'}</button>
          ))}
        </div>
      </fieldset>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="stack">
        <button type="button" className="cta center" disabled={busy} onClick={submit}>Kirish</button>
        <button type="button" className="mini" onClick={onBack}>Orqaga</button>
      </div>
    </>
  );
}

/* ---------- sign in (Android app, browser) ---------- */
type Step = { k: 'start' } | { k: 'telegram'; requestId: string; secret: string; url: string } | { k: 'phone' } | { k: 'code'; phone: string; devCode?: string } | { k: 'dev' };

function openExternal(url: string) {
  const w = tg();
  if (w?.openTelegramLink && url.startsWith('https://t.me/')) w.openTelegramLink(url);
  else window.open(url, '_blank', 'noopener');
}

function SignIn({ onDone, notice }: { onDone: (r: AuthResult) => void; notice?: string }) {
  const [step, setStep] = useState<Step>({ k: 'start' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [wait, setWait] = useState(0);

  // Telegram: poll until the bot approves, faster when the user comes back to the app.
  useEffect(() => {
    if (step.k !== 'telegram') return;
    let stopped = false;
    const tick = async () => {
      try {
        const r = await api.auth.telegramLinkPoll(step.requestId, step.secret);
        if (stopped) return;
        if (r.status === 'approved') onDone(r);
        else if (r.status === 'expired') {
          setErr('Havola eskirdi. Qaytadan urinib ko\'ring.');
          setStep({ k: 'start' });
        }
      } catch {
        /* network hiccup: try again on the next tick */
      }
    };
    const t = window.setInterval(tick, 2000);
    const onVisible = () => document.visibilityState === 'visible' && tick();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [step, onDone]);

  useEffect(() => {
    if (wait <= 0) return;
    const t = window.setTimeout(() => setWait((w) => w - 1), 1000);
    return () => window.clearTimeout(t);
  }, [wait]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr('');
    try {
      await fn();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const startTelegram = () =>
    run(async () => {
      const r = await api.auth.telegramLink();
      setStep({ k: 'telegram', ...r });
      openExternal(r.url);
    });

  const sendCode = (p: string) =>
    run(async () => {
      const r = await api.auth.otpSend(p);
      setWait(r.retryAfterSec);
      setCode('');
      setStep({ k: 'code', phone: p, devCode: r.devCode });
    });

  const verify = (p: string, c: string) => run(async () => onDone(await api.auth.otpVerify(p, c)));

  return (
    <div className="splash" style={{ textAlign: 'left' }}>
      <div style={{ width: '100%', maxWidth: 360 }}>
        <Logo />
        {step.k === 'start' && (
          <>
            <h1 className="display signin-h">Sartaroshga navbat, bir necha bosishda</h1>
            {notice && <p className="note-box" role="status">{notice}</p>}
            <div className="stack">
              <button type="button" className="cta center" disabled={busy} onClick={startTelegram}>Telegram orqali kirish</button>
              <button type="button" className="cta ghost center" disabled={busy} onClick={() => setStep({ k: 'phone' })}>SMS kod bilan kirish</button>
            </div>
            <p className="muted small" style={{ marginTop: 12 }}>Telegram orqali kirsangiz, raqamingiz Telegram'da tasdiqlanadi va eslatmalar u yerga keladi.</p>
            {import.meta.env.VITE_DEV_LOGIN === 'true' && (
              <button type="button" className="mini" style={{ marginTop: 14 }} onClick={() => setStep({ k: 'dev' })}>Dev kirish</button>
            )}
          </>
        )}

        {step.k === 'telegram' && (
          <>
            <h1 className="display signin-h">Telegram'da tasdiqlang</h1>
            <p className="muted" style={{ marginBottom: 14 }}>Bot ochildi. U yerda <b>Start</b> ni bosing, so'ng shu ilovaga qayting. Kirish o'zi tugaydi.</p>
            <div className="waiting" role="status"><i aria-hidden="true" />Tasdiqlash kutilmoqda</div>
            <div className="stack">
              <button type="button" className="cta ghost center" onClick={() => openExternal(step.url)}>Botni qayta ochish</button>
              <button type="button" className="mini" onClick={() => setStep({ k: 'start' })}>Bekor qilish</button>
            </div>
          </>
        )}

        {step.k === 'phone' && (
          <>
            <h1 className="display signin-h">Telefon raqamingiz</h1>
            <p className="muted" style={{ marginBottom: 14 }}>Shu raqamga 6 xonali kod yuboramiz.</p>
            <label className="fld">
              <span>Telefon</span>
              <input type="tel" inputMode="tel" autoComplete="tel" placeholder="+998 90 123 45 67" value={phone} onChange={(e) => setPhone(e.target.value)} autoFocus />
            </label>
            {err && <p className="err" role="alert">{err}</p>}
            <div className="stack">
              <button type="button" className="cta center" disabled={busy || !validPhone(phone)} onClick={() => sendCode(phone)}>Kod yuborish</button>
              <button type="button" className="mini" onClick={() => { setErr(''); setStep({ k: 'start' }); }}>Orqaga</button>
            </div>
          </>
        )}

        {step.k === 'code' && (
          <>
            <h1 className="display signin-h">Kodni kiriting</h1>
            <p className="muted" style={{ marginBottom: 14 }}>
              <span className="num">{step.phone}</span> raqamiga yuborildi.
              {step.devCode && <> Dev rejim: <b className="num">{step.devCode}</b></>}
            </p>
            <label className="fld">
              <span>Kod</span>
              <input
                className="code-in"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(e) => {
                  const v = e.target.value.replace(/\D/g, '').slice(0, 6);
                  setCode(v);
                  if (v.length === 6 && !busy) verify(step.phone, v);
                }}
                autoFocus
              />
            </label>
            {err && <p className="err" role="alert">{err}</p>}
            <div className="stack">
              <button type="button" className="cta center" disabled={busy || code.length !== 6} onClick={() => verify(step.phone, code)}>Kirish</button>
              <button type="button" className="mini" disabled={busy || wait > 0} onClick={() => sendCode(step.phone)}>
                {wait > 0 ? `Qayta yuborish (${wait})` : 'Kodni qayta yuborish'}
              </button>
              <button type="button" className="mini" onClick={() => { setErr(''); setStep({ k: 'phone' }); }}>Raqamni o'zgartirish</button>
            </div>
          </>
        )}

        {step.k === 'dev' && <DevLogin onDone={onDone} onBack={() => setStep({ k: 'start' })} />}

        {err && step.k !== 'phone' && step.k !== 'code' && <p className="err" role="alert" style={{ marginTop: 12 }}>{err}</p>}
      </div>
    </div>
  );
}

/* ---------- provider ---------- */
export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [state, setState] = useState<State>({ status: 'loading' });
  const inTelegram = useRef(false);

  const apply = useCallback((r: AuthResult) => {
    setSession(r);
    setState({ status: 'ready', user: r.user });
  }, []);

  useEffect(() => {
    onSessionLost(() => {
      qc.clear();
      setState({ status: 'signin', notice: 'Sessiya tugadi. Qayta kiring.' });
    });
    return () => onSessionLost(null);
  }, [qc]);

  useEffect(() => {
    if (DEMO) {
      setState({ status: 'signin' });
      return;
    }
    const initData = initTelegram();
    if (initData) {
      inTelegram.current = true;
      api.auth.telegram(initData).then(apply).catch((e) => setState({ status: 'error', message: errMsg(e) }));
      return;
    }
    const rt = storedRefreshToken();
    if (!rt) {
      setState({ status: 'signin' });
      return;
    }
    api.auth
      .refresh(rt)
      .then(apply)
      .catch((e) => {
        // Offline is not a sign-out: keep the token and say so.
        if ((e as { status?: number }).status === 401) {
          setSession(null);
          setState({ status: 'signin' });
        } else setState({ status: 'error', message: "Internet yo'q yoki server javob bermayapti. Ilovani qayta oching." });
      });
  }, [apply]);

  const refresh = useCallback(async () => {
    const me = await api.me();
    const user: SessionUser = { id: me.id, name: me.name, role: me.role, phone: me.phone, phoneVerified: me.phoneVerified };
    setState({ status: 'ready', user });
    return user;
  }, []);

  const signOut = useCallback(async () => {
    const rt = storedRefreshToken();
    if (rt && !DEMO) await api.auth.logout(rt).catch(() => undefined);
    setSession(null);
    qc.clear();
    setState({ status: 'signin' });
  }, [qc]);

  if (state.status === 'loading') return <Splash><p>Yuklanmoqda...</p></Splash>;
  if (state.status === 'error') return <Splash><p>{state.message}</p></Splash>;
  if (state.status === 'signin') return DEMO ? <DemoLogin onDone={apply} /> : <SignIn onDone={apply} notice={state.notice} />;
  return (
    <AuthContext.Provider value={{ user: state.user, inTelegram: inTelegram.current, apply, refresh, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}
