import { describe, expect, it } from 'vitest';
import { paidUntilFromPlay, playAccountId, readPlay, readRtdn, smallestTier, tierFor } from './play';

const now = new Date('2026-12-10T10:00:00Z');
const future = '2027-01-10T10:00:00Z';

describe('play tiers', () => {
  it('maps product ids and picks the smallest fitting team', () => {
    expect(tierFor('navbat_pro_6')?.seats).toBe(6);
    expect(tierFor('nope')).toBeNull();
    expect(smallestTier(1).productId).toBe('navbat_pro_3');
    expect(smallestTier(4).productId).toBe('navbat_pro_6');
    expect(smallestTier(40).productId).toBe('navbat_pro_12');
  });
  it('account id is stable, per shop, and fits Play limits', () => {
    const a = playAccountId('shop-1', 's');
    expect(a).toBe(playAccountId('shop-1', 's'));
    expect(a).not.toBe(playAccountId('shop-2', 's'));
    expect(a.length).toBeLessThanOrEqual(64);
  });
});

describe('readPlay', () => {
  const base = {
    subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
    acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
    latestOrderId: 'GPA.1',
    externalAccountIdentifiers: { obfuscatedExternalAccountId: 'acc' },
    lineItems: [{ productId: 'navbat_pro_3', expiryTime: future, offerDetails: { basePlanId: 'yearly' }, autoRenewingPlan: { autoRenewEnabled: true } }],
  };
  it('reads an active yearly plan', () => {
    const s = readPlay(base, now);
    expect(s.active).toBe(true);
    expect(s.months).toBe(12);
    expect(s.acknowledged).toBe(false);
    expect(s.accountId).toBe('acc');
    expect(s.expiry?.toISOString()).toBe('2027-01-10T10:00:00.000Z');
  });
  it('cancelled keeps Pro until expiry; expired and on hold do not', () => {
    expect(readPlay({ ...base, subscriptionState: 'SUBSCRIPTION_STATE_CANCELED' }, now).active).toBe(true);
    expect(readPlay({ ...base, subscriptionState: 'SUBSCRIPTION_STATE_ON_HOLD' }, now).active).toBe(false);
    expect(readPlay({ ...base, subscriptionState: 'SUBSCRIPTION_STATE_EXPIRED' }, now).active).toBe(false);
    const past = { ...base, lineItems: [{ ...base.lineItems[0], expiryTime: '2026-12-01T00:00:00Z' }] };
    expect(readPlay(past, now).active).toBe(false);
  });
});

describe('paidUntilFromPlay', () => {
  it('active follows Play expiry; inactive ends now, never later', () => {
    const active = readPlay({ subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE', lineItems: [{ expiryTime: future }] }, now);
    expect(paidUntilFromPlay(null, active, now)?.toISOString()).toBe('2027-01-10T10:00:00.000Z');
    const revoked = readPlay({ subscriptionState: 'SUBSCRIPTION_STATE_EXPIRED', lineItems: [{ expiryTime: future }] }, now);
    expect(paidUntilFromPlay(new Date(future), revoked, now)).toEqual(now);
    const earlier = new Date('2026-11-01T00:00:00Z');
    expect(paidUntilFromPlay(earlier, revoked, now)).toEqual(earlier);
    expect(paidUntilFromPlay(null, revoked, now)).toBeNull();
  });
});

describe('readRtdn', () => {
  const push = (o: object) => ({ message: { data: Buffer.from(JSON.stringify(o)).toString('base64') } });
  it('reads a subscription notification', () => {
    const n = readRtdn(push({ packageName: 'uz.navbat.app', subscriptionNotification: { notificationType: 2, purchaseToken: 'tok', subscriptionId: 'navbat_pro_3' } }));
    expect(n).toEqual({ packageName: 'uz.navbat.app', purchaseToken: 'tok', subscriptionId: 'navbat_pro_3', type: 2 });
  });
  it('ignores test pings and junk', () => {
    expect(readRtdn(push({ packageName: 'x', testNotification: {} }))).toBeNull();
    expect(readRtdn({ message: { data: '!!!' } })).toBeNull();
    expect(readRtdn({})).toBeNull();
  });
});
