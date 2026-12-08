import { Capacitor } from '@capacitor/core';

/**
 * Durable key-value storage. In the Android app it is Capacitor Preferences
 * (SharedPreferences): unlike WebView localStorage, Android does not clear it to
 * free space or on a WebView update, so the app stays signed in. In a browser it
 * falls back to localStorage. Every call swallows storage errors: losing a value
 * only means signing in again.
 */
const native = Capacitor.isNativePlatform();
type Prefs = typeof import('@capacitor/preferences').Preferences;
let prefs: Prefs | null = null;
const P = async () => (prefs ??= (await import('@capacitor/preferences')).Preferences);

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
    const { value } = await (await P()).get({ key });
    if (value != null) return value;
    // One-time move from older builds that kept it in localStorage.
    const old = ls.get(key);
    if (old != null) {
      await (await P()).set({ key, value: old });
      ls.del(key);
    }
    return old;
  } catch {
    return ls.get(key);
  }
}

export async function setItem(key: string, value: string): Promise<void> {
  if (!native) return ls.set(key, value);
  try {
    await (await P()).set({ key, value });
  } catch {
    ls.set(key, value);
  }
}

export async function removeItem(key: string): Promise<void> {
  ls.del(key);
  if (!native) return;
  try {
    await (await P()).remove({ key });
  } catch {
    /* ignore */
  }
}
