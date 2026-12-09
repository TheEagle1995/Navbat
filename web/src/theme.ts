/**
 * Light / dark / follow the phone. The choice is stored on the device; "system" tracks the
 * phone setting live. The theme is a data attribute on <html>, so CSS tokens do the rest.
 * On Android the status bar is recoloured to match.
 */
import { useSyncExternalStore } from 'react';

export type ThemePref = 'system' | 'light' | 'dark';
export type Theme = 'light' | 'dark';

const KEY = 'navbat.theme';
const listeners = new Set<() => void>();
const media = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

function readPref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'light' || v === 'dark' || v === 'system') return v;
  } catch {
    /* ignore */
  }
  return 'system';
}

let pref: ThemePref = readPref();
const resolve = (p: ThemePref): Theme => (p === 'system' ? (media?.matches ? 'dark' : 'light') : p);
let theme: Theme = resolve(pref);

const BARS: Record<Theme, string> = { light: '#F4F3EF', dark: '#0F1110' };

function paint() {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BARS[theme]);
  void nativeBars(theme);
}

async function nativeBars(t: Theme) {
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  if (!cap?.isNativePlatform?.()) return;
  try {
    const mod = await import('@capacitor/status-bar');
    // Style.Dark = light icons (for a dark bar). Calls are not awaited as values: plugin objects are proxies.
    await mod.StatusBar.setStyle({ style: t === 'dark' ? mod.Style.Dark : mod.Style.Light });
    await mod.StatusBar.setBackgroundColor({ color: BARS[t] });
  } catch {
    /* no plugin in this build: the system bar keeps its colour */
  }
}

function update() {
  const next = resolve(pref);
  const changed = next !== theme;
  theme = next;
  paint();
  if (changed) listeners.forEach((fn) => fn());
}

media?.addEventListener?.('change', () => pref === 'system' && update());
paint();

export const getThemePref = () => pref;
export const getTheme = () => theme;
export function setThemePref(p: ThemePref) {
  pref = p;
  try {
    localStorage.setItem(KEY, p);
  } catch {
    /* ignore */
  }
  update();
  listeners.forEach((fn) => fn());
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
export const useThemePref = () => useSyncExternalStore(subscribe, getThemePref, getThemePref);
export const useTheme = () => useSyncExternalStore(subscribe, getTheme, getTheme);
