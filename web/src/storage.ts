import { Capacitor } from '@capacitor/core';

/**
 * Durable key-value storage. In the Android app it is Capacitor Preferences
 * (SharedPreferences): unlike WebView localStorage, Android does not clear it to
 * free space or on a WebView update, so the app stays signed in. In a browser it
 * falls back to localStorage. Every call swallows storage errors: losing a value
 * only means signing in again.
 */
const native = Capacitor.isNativePlatform();

/*
 * Keep the module namespace, never the plugin itself, in a promise. A Capacitor plugin is a
 * Proxy that answers every property, including `then`; returning it from an async function or
 * awaiting it makes JavaScript treat it as a promise and wait forever for a native "then"
 * method. That froze the app on its loading screen.
 */
type PrefsModule = typeof import('@capacitor/preferences');
let modPromise: Promise<PrefsModule> | null = null;
const mod = () => (modPromise ??= import('@capacitor/preferences'));

/** Storage must never hold the app hostage: after this long, fall back to localStorage. */
const STORAGE_TIMEOUT_MS = 1500;
function withTimeout<T>(p: Promise<T>): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => window.setTimeout(() => reject(new Error('storage timeout')), STORAGE_TIMEOUT_MS)),
  ]);
}

const ls = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* ignore */
    }
  },
  del: (k: string) => {
    try {
      localStorage.removeItem(k);
    } catch {
      /* ignore */
    }
  },
};

export async function getItem(key: string): Promise<string | null> {
  if (!native) return ls.get(key);
  try {
    const { Preferences } = await withTimeout(mod());
    const { value } = await withTimeout(Preferences.get({ key }));
    if (value != null) return value;
    // One-time move from older builds that kept it in localStorage.
    const old = ls.get(key);
    if (old != null) {
      await withTimeout(Preferences.set({ key, value: old }));
      ls.del(key);
    }
    return old;
  } catch {
    return ls.get(key);
  }
}

export async function setItem(key: string, value: string): Promise<void> {
  if (!native) return ls.set(key, value);
  // Mirror to localStorage too, so a failing native store never loses the session.
  ls.set(key, value);
  try {
    const { Preferences } = await withTimeout(mod());
    await withTimeout(Preferences.set({ key, value }));
  } catch {
    /* localStorage copy above is enough */
  }
}

export async function removeItem(key: string): Promise<void> {
  ls.del(key);
  if (!native) return;
  try {
    const { Preferences } = await withTimeout(mod());
    await withTimeout(Preferences.remove({ key }));
  } catch {
    /* ignore */
  }
}
