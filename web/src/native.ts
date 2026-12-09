/**
 * Android-only behaviour: the hardware/gesture back button and the system bar icon colour.
 * On the web nothing here runs.
 *
 * Back goes through a stack of handlers, newest first: an open sheet closes, then a sub-screen
 * returns to its list, then the app returns to its first tab, and only then does the app go to
 * the background (never a hard exit, so the session and screen stay as they were).
 */
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';
import { App } from '@capacitor/app';

export const isNative = () => Capacitor.isNativePlatform();

type BackHandler = () => boolean;
const stack: BackHandler[] = [];

/** Registers a back handler; returns the function that removes it. Return true when handled. */
export function onBack(fn: BackHandler): () => void {
  stack.push(fn);
  return () => {
    const i = stack.lastIndexOf(fn);
    if (i >= 0) stack.splice(i, 1);
  };
}

export function initNative() {
  if (!isNative()) return;
  void App.addListener('backButton', () => {
    for (let i = stack.length - 1; i >= 0; i--) if (stack[i]()) return;
    void App.minimizeApp();
  });
}

/** Dark icons on a light app, light icons on a dark one. */
export function paintSystemBars(theme: 'light' | 'dark') {
  if (!isNative()) return;
  // SystemBarsStyle.Dark is for a dark background (light icons), Light for a light one.
  // The returned promise is handled; the plugin object itself is never awaited (proxies are thenable).
  SystemBars.setStyle({ style: theme === 'dark' ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => undefined);
}
