/**
 * Google Play subscription rules, pure and unit-tested.
 *
 * Play subscriptions have fixed prices, so Pro is sold in team sizes instead of per seat:
 * each product covers up to N barbers and has a monthly and a yearly base plan. Prices are set
 * in Play Console (suggested: 59 000 so'm per barber per month, yearly 20% less).
 */
import { createHmac } from 'crypto';

export const PLAY_TIERS = [
  { productId: 'navbat_pro_3', seats: 3 },
  { productId: 'navbat_pro_6', seats: 6 },
  { productId: 'navbat_pro_12', seats: 12 },
] as const;
export type PlayProductId = (typeof PLAY_TIERS)[number]['productId'];
export const PLAY_BASE_PLANS = { monthly: 1, yearly: 12 } as const;

export const tierFor = (productId: string) => PLAY_TIERS.find((t) => t.productId === productId) ?? null;

/** The smallest team size that fits the shop today. */
export const smallestTier = (barbers: number) => PLAY_TIERS.find((t) => t.seats >= barbers) ?? PLAY_TIERS[PLAY_TIERS.length - 1];

/**
 * The obfuscated account id sent with every purchase. It ties a Play token to one shop
 * without exposing the shop id (Play allows up to 64 characters).
 */
export function playAccountId(shopId: string, secret: string): string {
  return createHmac('sha256', secret).update(`play:${shopId}`).digest('hex').slice(0, 40);
}

/** The parts of purchases.subscriptionsv2 that matter here. */
export interface PlaySubscriptionV2 {
  subscriptionState?: string;
  acknowledgementState?: string;
  latestOrderId?: string;
  linkedPurchaseToken?: string;
  externalAccountIdentifiers?: { obfuscatedExternalAccountId?: string };
  lineItems?: { productId?: string; expiryTime?: string; offerDetails?: { basePlanId?: string }; autoRenewingPlan?: { autoRenewEnabled?: boolean } }[];
  testPurchase?: Record<string, never>;
}

/** States in which the subscriber keeps Pro until the expiry time. A cancelled plan runs to its end. */
const ACTIVE = new Set(['SUBSCRIPTION_STATE_ACTIVE', 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD', 'SUBSCRIPTION_STATE_CANCELED']);

export interface PlayState {
  state: string;
  active: boolean;
  expiry: Date | null;
  productId: string | null;
  basePlanId: string | null;
  months: number;
  accountId: string | null;
  linkedPurchaseToken: string | null;
  latestOrderId: string | null;
  acknowledged: boolean;
  autoRenew: boolean;
  test: boolean;
}

export function readPlay(sub: PlaySubscriptionV2, now = new Date()): PlayState {
  const items = sub.lineItems ?? [];
  const latest = [...items].sort((a, b) => Date.parse(b.expiryTime ?? '0') - Date.parse(a.expiryTime ?? '0'))[0];
  const expiry = latest?.expiryTime ? new Date(latest.expiryTime) : null;
  const state = sub.subscriptionState ?? 'SUBSCRIPTION_STATE_UNSPECIFIED';
  const basePlanId = latest?.offerDetails?.basePlanId ?? null;
  return {
    state,
    active: ACTIVE.has(state) && !!expiry && expiry > now,
    expiry,
    productId: latest?.productId ?? null,
    basePlanId,
    months: basePlanId === 'yearly' ? PLAY_BASE_PLANS.yearly : PLAY_BASE_PLANS.monthly,
    accountId: sub.externalAccountIdentifiers?.obfuscatedExternalAccountId ?? null,
    linkedPurchaseToken: sub.linkedPurchaseToken ?? null,
    latestOrderId: sub.latestOrderId ?? null,
    acknowledged: sub.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
    autoRenew: latest?.autoRenewingPlan?.autoRenewEnabled ?? false,
    test: !!sub.testPurchase,
  };
}

/**
 * paidUntil after a Play update. Active: Play's expiry is the truth. Not active (expired,
 * revoked, on hold): Pro ends now unless it already ended earlier.
 */
export function paidUntilFromPlay(current: Date | null, s: PlayState, now = new Date()): Date | null {
  if (s.active) return s.expiry;
  if (!current) return null;
  return current < now ? current : now;
}

/** Real-time developer notification (Pub/Sub push body, data is base64 JSON). */
export interface RtdnPush {
  message?: { data?: string; messageId?: string };
}
export function readRtdn(body: RtdnPush): { packageName: string; purchaseToken: string; subscriptionId: string; type: number } | null {
  const data = body?.message?.data;
  if (!data) return null;
  try {
    const json = JSON.parse(Buffer.from(data, 'base64').toString('utf8'));
    const n = json.subscriptionNotification;
    if (!n?.purchaseToken) return null; // test or one-time product notification
    return { packageName: json.packageName, purchaseToken: n.purchaseToken, subscriptionId: n.subscriptionId, type: n.notificationType };
  } catch {
    return null;
  }
}
