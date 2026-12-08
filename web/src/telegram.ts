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
