/**
 * Google Play Billing, through the app's own NavbatBilling plugin (BillingPlugin.java, PBL 8).
 * Only the Play build (VITE_STORE=play) running on Android sells Pro this way; Play policy forbids
 * other payment links for digital goods there, so that build hides Payme and Click.
 */
import { registerPlugin } from '@capacitor/core';
import { isNative } from './native';

export const PLAY_STORE = import.meta.env.VITE_STORE === 'play';
export const playBilling = () => PLAY_STORE && isNative();

export interface PlayPhase {
  price: string;
  priceMicros: number;
  currency: string;
  /** ISO 8601 period: P1M, P1Y. */
  period: string;
  cycles: number;
}
export interface PlayOffer {
  basePlanId: string;
  offerId: string | null;
  offerToken: string;
  phases: PlayPhase[];
}
export interface PlayProduct {
  productId: string;
  title: string;
  offers: PlayOffer[];
}
export interface PlayPurchase {
  purchaseToken: string;
  orderId: string | null;
  products: string[];
  state: 'PURCHASED' | 'PENDING' | 'UNSPECIFIED';
  acknowledged: boolean;
  autoRenewing: boolean;
  accountId?: string;
}

interface NavbatBillingPlugin {
  getProducts(o: { productIds: string[] }): Promise<{ products: PlayProduct[] }>;
  purchase(o: { productId: string; offerToken: string; accountId: string; oldPurchaseToken?: string }): Promise<{ purchases: PlayPurchase[] }>;
  restore(): Promise<{ purchases: PlayPurchase[] }>;
}

// Never await or return the plugin object itself: Capacitor proxies look like thenables.
const Billing = registerPlugin<NavbatBillingPlugin>('NavbatBilling');

export async function playProducts(ids: string[]): Promise<PlayProduct[]> {
  const r = await Billing.getProducts({ productIds: ids });
  return r.products;
}
export async function playPurchase(o: { productId: string; offerToken: string; accountId: string; oldPurchaseToken?: string }): Promise<PlayPurchase[]> {
  const r = await Billing.purchase(o);
  return r.purchases;
}
export async function playRestore(): Promise<PlayPurchase[]> {
  const r = await Billing.restore();
  return r.purchases;
}

/** Plugin error code (CANCELLED, ALREADY_OWNED, NETWORK, ...) or null. */
export const playCode = (e: unknown): string | null => {
  const c = (e as { code?: unknown } | null)?.code;
  return typeof c === 'string' ? c : null;
};

/** The base plan's recurring phase (the last one; earlier phases are trials or intro prices). */
export const recurring = (o: PlayOffer): PlayPhase | undefined => o.phases[o.phases.length - 1];

/** Opens Play's own page for this app's subscriptions (cancel, change card). */
export function openPlaySubscriptions(productId?: string | null) {
  const u = new URL('https://play.google.com/store/account/subscriptions');
  u.searchParams.set('package', 'uz.navbat.barber');
  if (productId) u.searchParams.set('sku', productId);
  // A top-level navigation to play.google.com is handed to the Play app by Capacitor.
  window.location.href = u.toString();
}
