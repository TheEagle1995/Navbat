import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { addDays, dayNum, dowShort } from './lib';
import { t, tc } from './i18n';

const ICONS: Record<string, string> = {
  calendar: '<rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M8 3v4M16 3v4M3.5 10h17"/>',
  users: '<circle cx="9" cy="8" r="3.2"/><path d="M3 19c.6-3.3 3-5 6-5s5.4 1.7 6 5"/><path d="M16 5.2a3 3 0 0 1 0 5.6M18 14.3c1.6.6 2.7 2 3 4.7"/>',
  sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>',
  ticket:
    '<path d="M4 7.5A1.5 1.5 0 0 1 5.5 6h13A1.5 1.5 0 0 1 20 7.5V10a2 2 0 0 0 0 4v2.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 16.5V14a2 2 0 0 0 0-4z"/><path d="M14 7v10" stroke-dasharray="2 2.2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  phone: '<path d="M6.5 4h3l1.5 4-2 1.3a10 10 0 0 0 5.7 5.7L16 13l4 1.5v3a2 2 0 0 1-2 2A14 14 0 0 1 4.5 6a2 2 0 0 1 2-2z"/>',
  back: '<path d="m14.5 5-7 7 7 7"/>',
  walk: '<path d="M13 4h5a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-5M4 12h10m0 0-3.5-3.5M14 12l-3.5 3.5"/>',
  repeat: '<path d="M5 12a7 7 0 0 1 12-4.9L19 9M19 4v5h-5M19 12a7 7 0 0 1-12 4.9L5 15M5 20v-5h5"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0"/>',
  store: '<path d="M4 9.5 5.5 4h13L20 9.5"/><path d="M4 9.5a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0"/><path d="M5.5 12v8h13v-8M10 20v-4.5h4V20"/>',
  share: '<path d="M12 3v12M7.5 7.5 12 3l4.5 4.5"/><path d="M5 12v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7"/>',
  user: '<circle cx="12" cy="8" r="3.6"/><path d="M4.5 20c.9-3.9 3.8-6 7.5-6s6.6 2.1 7.5 6"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.3 2.4 3.4 5.2 3.4 8.5s-1.1 6.1-3.4 8.5c-2.3-2.4-3.4-5.2-3.4-8.5S9.7 5.9 12 3.5z"/>',
  star: '<path d="m12 3.5 2.6 5.5 6 .8-4.4 4.2 1.1 6-5.3-2.9-5.3 2.9 1.1-6L3.4 9.8l6-.8z"/>',
};

export function Icon({ name, className = '' }: { name: keyof typeof ICONS; className?: string }) {
  return <svg className={`ic ${className}`} viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONS[name] }} />;
}

/* ---------- sheets and toasts ---------- */
interface UiApi {
  openSheet: (render: (close: () => void) => ReactNode) => void;
  closeSheet: () => void;
  toast: (msg: string) => void;
}
const UiContext = createContext<UiApi | null>(null);
export const useUi = () => {
  const v = useContext(UiContext);
  if (!v) throw new Error('useUi outside UiProvider');
  return v;
};

/** Renders children plus the sheet and toast layers; must sit inside the positioned `.phone` shell. */
export function UiProvider({ children }: { children: ReactNode }) {
  const [sheet, setSheet] = useState<((close: () => void) => ReactNode) | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const timer = useRef<number>();
  const lastFocus = useRef<HTMLElement | null>(null);
  const sheetRef = useRef<HTMLElement>(null);

  const closeSheet = useCallback(() => {
    setSheet(null);
    lastFocus.current?.focus?.();
  }, []);
  const openSheet = useCallback((render: (close: () => void) => ReactNode) => {
    lastFocus.current = document.activeElement as HTMLElement | null;
    setSheet(() => render);
  }, []);
  const toast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToastMsg(null), 2600);
  }, []);

  useEffect(() => {
    if (!sheet) return;
    sheetRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeSheet();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [sheet, closeSheet]);

  const api = useMemo(() => ({ openSheet, closeSheet, toast }), [openSheet, closeSheet, toast]);
  return (
    <UiContext.Provider value={api}>
      {children}
      <div id="sheets" className={sheet ? 'open' : ''}>
        {sheet && (
          <>
            <div className="scrim" onClick={closeSheet} />
            <section className="sheet" role="dialog" aria-modal="true" tabIndex={-1} ref={sheetRef}>
              <div className="grab" />
              {sheet(closeSheet)}
            </section>
          </>
        )}
      </div>
      <div aria-live="polite">{toastMsg && <div className="toast" role="status">{toastMsg}</div>}</div>
    </UiContext.Provider>
  );
}

/* ---------- small shared components ---------- */
export function DayStrip({
  selected,
  onSelect,
  today,
  isOff,
  countOf,
  disableOff = false,
}: {
  selected: string;
  onSelect: (k: string) => void;
  today: string;
  isOff?: (k: string) => boolean;
  countOf?: (k: string) => number;
  disableOff?: boolean;
}) {
  return (
    <div className="days" role="group" aria-label={t("Kun tanlash")}>
      {Array.from({ length: 7 }, (_, i) => {
        const k = addDays(today, i);
        const off = isOff?.(k) ?? false;
        const cnt = countOf?.(k) ?? 0;
        return (
          <button
            key={k}
            type="button"
            className="day"
            aria-pressed={k === selected}
            disabled={off && disableOff}
            onClick={() => onSelect(k)}
            aria-label={`${i === 0 ? t('Bugun') : dowShort(k)}, ${dayNum(k)}`}
          >
            <span>{i === 0 ? tc('qisqa', 'Bugun') : dowShort(k)}</span>
            <b>{dayNum(k)}</b>
            {cnt > 0 && !off && <i className="dot" />}
            {off && <em>{t('dam')}</em>}
          </button>
        );
      })}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children}
    </div>
  );
}

export function Skeletons({ n = 3 }: { n?: number }) {
  return (
    <>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="skeleton" />
      ))}
    </>
  );
}

export function Avatar({ name, large = false }: { name: string; large?: boolean }) {
  const ini = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0] ?? '')
    .join('')
    .toUpperCase();
  return (
    <span className="av ring" style={large ? { width: 72, height: 72 } : undefined}>
      <b style={large ? { fontSize: 20 } : undefined}>{ini}</b>
    </span>
  );
}

export function QueryError({ error, retry }: { error: unknown; retry?: () => void }) {
  const msg = error instanceof Error ? error.message : t('Xatolik yuz berdi');
  return (
    <Empty title={t("Yuklab bo'lmadi")}>
      {msg}
      {retry && (
        <>
          <br />
          <button type="button" className="mini" onClick={retry}>
            {t("Qayta urinish")}
          </button>
        </>
      )}
    </Empty>
  );
}
