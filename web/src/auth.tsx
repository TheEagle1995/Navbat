import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, AuthResult, DEMO, errMsg, onSessionLost, Role, SessionUser, setSession, storedRefreshToken } from './api';
import { validPhone } from './lib';
import { initTelegram } from './telegram';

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
        <Logo />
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
      <h1 className="display auth-h">Dev kirish</h1>
      <p className="muted" style={{ marginBottom: 14 }}>Faqat development uchun (API da AUTH_DEV_ENABLED=true).</p>
      <label className="fld"><span>Telefon</span><input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" /></label>
      <label className="fld"><span>Ism</span><input value={name} onChange={(e) => setName(e.target.value)} /></label>
      <div className="seg3" style={{ gridTemplateColumns: 'repeat(2,1fr)', marginBottom: 14 }}>
        {(['CLIENT', 'BARBER'] as Role[]).map((r) => (
          <button key={r} type="button" className="chip" aria-pressed={role === r} onClick={() => setRole(r)}>{r === 'CLIENT' ? 'Mijoz' : 'Sartarosh'}</button>
        ))}
      </div>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="stack">
        <button type="button" className="cta center" onClick={submit}>Kirish</button>
        <button type="button" className="mini" onClick={onBack}>Orqaga</button>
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
    setMsg("Demo ma'lumotlar qayta tiklandi.");
  };
  const people: [string, string, string][] = [
    ['+998 90 333 44 55', 'Mijoz', 'Ali Valiyev'],
    ['+998 90 111 22 33', 'Sartaroshxona egasi', 'Jasur Karimov'],
    ['+998 90 222 33 44', 'Usta', 'Bekzod Aliyev'],
  ];
  return (
    <div className="demo-hint">
      <strong>Sinov versiyasi</strong>
      <p>Server kerak emas, ma'lumotlar namunaviy va faqat shu telefonda. SMS kod har doim <b className="num">123456</b>. Tayyor hisoblar:</p>
      <div className="demo-people">
        {people.map(([p, role, name]) => (
          <button key={p} type="button" onClick={() => onPick(p)}>
            <span className="num">{p}</span>
            <small>{role}, {name}</small>
          </button>
        ))}
      </div>
      <p>Boshqa raqam kiritsangiz, yangi hisob ochiladi.</p>
      <button type="button" className="mini" onClick={reset}>Demo ma'lumotlarni qayta tiklash</button>
      {msg && <p role="status">{msg}</p>}
    </div>
  );
}

function SignIn({ onDone, onNew, notice }: { onDone: (r: AuthResult) => void; onNew: (r: AuthResult) => void; notice?: string }) {
  const [step, setStep] = useState<'phone' | 'code' | 'dev'>('phone');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState<string | undefined>();
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const sent = useRef('');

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

  const send = (p: string) =>
    run(async () => {
      const r = await api.auth.otpSend(p);
      sent.current = p;
      setWait(r.retryAfterSec);
      setDevCode(r.devCode);
      setCode('');
      setStep('code');
    });

  const verify = (c: string) =>
    run(async () => {
      const r = await api.auth.otpVerify(sent.current, c);
      if (r.isNew || r.user.name === PLACEHOLDER_NAME) onNew(r);
      else onDone(r);
    });

  return (
    <Screen>
      {step === 'phone' && (
        <>
          <h1 className="display auth-h">Kirish</h1>
          <p className="muted auth-sub">Telefon raqamingizni kiriting, SMS bilan kod yuboramiz. Yangi bo'lsangiz, hisob o'zi ochiladi.</p>
          {notice && <p className="note-box" role="status">{notice}</p>}
          <label className="fld">
            <span>Telefon raqam</span>
            <input
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="+998 90 123 45 67"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && validPhone(phone) && send(phone)}
            />
          </label>
          {err && <p className="err" role="alert">{err}</p>}
          <button type="button" className="cta center" disabled={busy || !validPhone(phone)} onClick={() => send(phone)}>Kod olish</button>
          {DEMO && <DemoHint onPick={(p) => { setPhone(p); setErr(''); }} />}
          {!DEMO && import.meta.env.VITE_DEV_LOGIN === 'true' && (
            <button type="button" className="mini" style={{ marginTop: 14 }} onClick={() => setStep('dev')}>Dev kirish</button>
          )}
        </>
      )}

      {step === 'code' && (
        <>
          <h1 className="display auth-h">SMS kod</h1>
          <p className="muted auth-sub">
            <span className="num">{sent.current}</span> raqamiga 6 xonali kod yuborildi.
            {devCode && <> Sinov kodi: <b className="num">{devCode}</b></>}
          </p>
          <label className="fld">
            <span>Kod</span>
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
          {err && <p className="err" role="alert">{err}</p>}
          <button type="button" className="cta center" disabled={busy || code.length !== 6} onClick={() => verify(code)}>Kirish</button>
          <div className="auth-links">
            <button type="button" className="mini" disabled={busy || wait > 0} onClick={() => send(sent.current)}>
              {wait > 0 ? `Qayta yuborish, ${wait} s` : 'Kodni qayta yuborish'}
            </button>
            <button type="button" className="mini" onClick={() => { setErr(''); setStep('phone'); }}>Raqamni o'zgartirish</button>
          </div>
        </>
      )}

      {step === 'dev' && <DevLogin onDone={onDone} onBack={() => setStep('phone')} />}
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
      <h1 className="display auth-h">Xush kelibsiz</h1>
      <p className="muted auth-sub">Ikki savol, keyin boshlaymiz.</p>
      <label className="fld">
        <span>Ismingiz</span>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Masalan: Ali Valiyev" autoComplete="name" />
      </label>
      <fieldset>
        <legend>Ilovadan qanday foydalanasiz?</legend>
        <div className="kinds">
          <button type="button" className="kind" aria-pressed={kind === 'client'} onClick={() => setKind('client')}>
            <strong>Navbat olaman</strong>
            <small>Sartarosh tanlab, bo'sh vaqtga yozilaman</small>
          </button>
          <button type="button" className="kind" aria-pressed={kind === 'barber'} onClick={() => setKind('barber')}>
            <strong>Men sartaroshman</strong>
            <small>Mijozlarim va kunlik rejam shu yerda bo'ladi</small>
          </button>
        </div>
      </fieldset>
      {kind === 'barber' && (
        <label className="fld">
          <span>Sartaroshxona nomi (ixtiyoriy)</span>
          <input value={shop} onChange={(e) => setShop(e.target.value)} placeholder="Keyin ham qo'shsa bo'ladi" />
        </label>
      )}
      {err && <p className="err" role="alert">{err}</p>}
      <button type="button" className="cta center" disabled={busy || name.trim().length < 2} onClick={submit}>Boshlash</button>
      <div className="auth-links">
        <button type="button" className="mini" onClick={onCancel}>Boshqa raqam bilan kirish</button>
      </div>
    </Screen>
  );
}

/* ---------- provider ---------- */
export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [state, setState] = useState<State>({ status: 'loading' });

  /** A session from the server, or (token '') an updated user on the current session. */
  const apply = useCallback((r: AuthResult) => {
    if (r.token) setSession(r);
    setState(r.user.name === PLACEHOLDER_NAME ? { status: 'onboarding', user: r.user } : { status: 'ready', user: r.user });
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
          setState({ status: 'signin', notice: 'Sessiya tugagan. Qayta kiring.' });
        } else setState({ status: 'error', message: "Internet yo'q yoki server javob bermayapti.", retry: true });
      });
  }, [apply]);

  useEffect(() => {
    onSessionLost(() => {
      qc.clear();
      setState({ status: 'signin', notice: 'Sessiya tugadi. Qayta kiring.' });
    });
    return () => onSessionLost(null);
  }, [qc]);

  useEffect(() => {
    // Opened inside Telegram (if the web build is ever used as a Mini App): sign in with initData.
    const initData = DEMO ? null : initTelegram();
    if (initData) {
      api.auth.telegram(initData).then(apply).catch((e) => setState({ status: 'error', message: errMsg(e) }));
      return;
    }
    restore();
  }, [apply, restore]);

  const refresh = useCallback(async () => {
    const me = await api.me();
    const user: SessionUser = { id: me.id, name: me.name, role: me.role, phone: me.phone, phoneVerified: me.phoneVerified };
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

  if (state.status === 'loading') return <Screen><p className="muted auth-sub">Yuklanmoqda...</p></Screen>;
  if (state.status === 'error')
    return (
      <Screen>
        <p className="muted auth-sub">{state.message}</p>
        {state.retry && <button type="button" className="cta center" onClick={restore}>Qayta urinish</button>}
      </Screen>
    );
  if (state.status === 'signin') return <SignIn onDone={apply} onNew={startNew} notice={state.notice} />;
  if (state.status === 'onboarding') return <Onboarding user={state.user} onDone={apply} onCancel={signOut} />;
  return <AuthContext.Provider value={{ user: state.user, apply, refresh, signOut }}>{children}</AuthContext.Provider>;
}
