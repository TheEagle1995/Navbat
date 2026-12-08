import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { api, AuthResult, DEMO, errMsg, Role, SessionUser, setToken } from './api';
import { initTelegram } from './telegram';

type State =
  | { status: 'loading' }
  | { status: 'dev' }
  | { status: 'error'; message: string }
  | { status: 'ready'; user: SessionUser };

interface AuthApi {
  user: SessionUser;
  /** Use after an endpoint that returns a fresh token (e.g. becoming a barber). */
  apply: (r: AuthResult) => void;
  /** Re-reads the account, e.g. after the phone number was verified in the bot. */
  refresh: () => Promise<SessionUser>;
}
const AuthContext = createContext<AuthApi | null>(null);
export const useAuth = () => {
  const v = useContext(AuthContext);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
};

function Splash({ children }: { children: ReactNode }) {
  return (
    <div className="splash">
      <div>
        <div className="logo">
          <i aria-hidden="true" />
          Navbat
        </div>
        {children}
      </div>
    </div>
  );
}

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
        <div className="logo" style={{ justifyContent: 'flex-start' }}><i aria-hidden="true" />Navbat</div>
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

function DevLogin({ onDone }: { onDone: (r: AuthResult) => void }) {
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
    <div className="splash" style={{ textAlign: 'left' }}>
      <div style={{ width: '100%', maxWidth: 360 }}>
        <div className="logo" style={{ justifyContent: 'flex-start' }}>
          <i aria-hidden="true" />
          Navbat
        </div>
        <p className="muted" style={{ marginBottom: 14 }}>
          Telegramdan tashqarida ishlayapsiz. Test uchun telefon bilan kiring (API da AUTH_DEV_ENABLED=true bo'lishi kerak).
        </p>
        <label className="fld">
          <span>Telefon</span>
          <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" />
        </label>
        <label className="fld">
          <span>Ism</span>
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <fieldset>
          <legend>Rol</legend>
          <div className="seg3" style={{ gridTemplateColumns: 'repeat(2,1fr)' }}>
            {(['CLIENT', 'BARBER'] as Role[]).map((r) => (
              <button key={r} type="button" className="chip" aria-pressed={role === r} onClick={() => setRole(r)}>
                {r === 'CLIENT' ? 'Mijoz' : 'Sartarosh'}
              </button>
            ))}
          </div>
        </fieldset>
        {err && <p className="err" role="alert">{err}</p>}
        <button type="button" className="cta center" disabled={busy} onClick={submit}>
          Kirish
        </button>
      </div>
    </div>
  );
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ status: 'loading' });

  const apply = useCallback((r: AuthResult) => {
    setToken(r.token);
    setState({ status: 'ready', user: r.user });
  }, []);

  useEffect(() => {
    if (DEMO) {
      setState({ status: 'dev' });
      return;
    }
    const initData = initTelegram();
    if (initData) {
      api.auth
        .telegram(initData)
        .then(apply)
        .catch((e) => setState({ status: 'error', message: errMsg(e) }));
    } else if (import.meta.env.VITE_DEV_LOGIN === 'true') {
      setState({ status: 'dev' });
    } else {
      setState({ status: 'error', message: 'Ilovani Telegram ichidan oching.' });
    }
  }, [apply]);

  const refresh = useCallback(async () => {
    const me = await api.me();
    const user: SessionUser = { id: me.id, name: me.name, role: me.role, phone: me.phone, phoneVerified: me.phoneVerified };
    setState({ status: 'ready', user });
    return user;
  }, []);

  if (state.status === 'loading') return <Splash><p>Yuklanmoqda...</p></Splash>;
  if (state.status === 'error') return <Splash><p>{state.message}</p></Splash>;
  if (state.status === 'dev') return DEMO ? <DemoLogin onDone={apply} /> : <DevLogin onDone={apply} />;
  return <AuthContext.Provider value={{ user: state.user, apply, refresh }}>{children}</AuthContext.Provider>;
}
