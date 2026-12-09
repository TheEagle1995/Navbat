interface TgWebApp {
  initData: string;
  ready(): void;
  expand(): void;
  setHeaderColor?(color: string): void;
  openTelegramLink?(url: string): void;
  HapticFeedback?: { notificationOccurred(type: 'success' | 'error' | 'warning'): void };
}
declare global {
  interface Window {
    Telegram?: { WebApp?: TgWebApp };
  }
}

export const tg = (): TgWebApp | undefined => window.Telegram?.WebApp;

/**
 * Telegram's Mini App script is loaded only when the web build is actually opened inside
 * Telegram (its launch hash carries tgWebAppData). The Android app never loads it, so start-up
 * does not wait on telegram.org.
 */
export function loadTelegramIfNeeded(): Promise<void> {
  const inTelegram = /tgWebAppData=/.test(window.location.hash) || /tgWebAppData=/.test(window.location.search);
  if (!inTelegram || window.Telegram?.WebApp) return Promise.resolve();
  return new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = 'https://telegram.org/js/telegram-web-app.js';
    s.onload = () => resolve();
    s.onerror = () => resolve();
    document.head.appendChild(s);
    window.setTimeout(resolve, 4000);
  });
}

export function initTelegram(): string | null {
  const w = tg();
  if (!w?.initData) return null;
  w.ready();
  w.expand();
  w.setHeaderColor?.('#0E1A38');
  return w.initData;
}

export function openBot(startParam = 'phone') {
  const bot = (import.meta.env.VITE_BOT_USERNAME as string | undefined) || 'navbat_bot';
  const url = `https://t.me/${bot}?start=${startParam}`;
  const w = tg();
  if (w?.openTelegramLink) w.openTelegramLink(url);
  else window.open(url, '_blank', 'noopener');
}

export function haptic(type: 'success' | 'error' | 'warning') {
  try {
    tg()?.HapticFeedback?.notificationOccurred(type);
  } catch {
    /* not available outside Telegram */
  }
}
