import { beforeEach, describe, expect, it } from 'vitest';
import { fakePrisma } from '../test/fake-prisma';
import { BillingService } from './billing.service';
import { PAYME_TIMEOUT_MS, PaymeService } from './payme.service';

const KEY = 'test-key-123';
const AUTH = 'Basic ' + Buffer.from(`Paycom:${KEY}`).toString('base64');
const PID = '11111111-2222-3333-4444-555555555555';
const config = { get: (k: string) => ({ PAYME_KEY: KEY, PAYME_MERCHANT_ID: 'm1' } as Record<string, string>)[k] };

function setup() {
  const prisma = fakePrisma('payment', 'subscription');
  prisma.payment.rows.push({ id: PID, shopId: 'shop1', provider: 'PAYME', months: 1, seats: 2, amountUzs: 118000, status: 'PENDING', providerTxnId: null, txnState: null });
  const billing = new BillingService(prisma as never, config as never, {} as never);
  const payme = new PaymeService(prisma as never, config as never, billing);
  const call = (method: string, params: Record<string, unknown>, auth = AUTH) => payme.handle(auth, { id: 1, method, params }) as Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  return { prisma, call };
}

describe('Payme Merchant API', () => {
  let t: ReturnType<typeof setup>;
  beforeEach(() => (t = setup()));

  it('rejects wrong credentials with -32504', async () => {
    const r = await t.call('CheckPerformTransaction', {}, 'Basic ' + Buffer.from('Paycom:wrong').toString('base64'));
    expect(r.error.code).toBe(-32504);
  });

  it('checks account and amount', async () => {
    expect((await t.call('CheckPerformTransaction', { amount: 11800000, account: { payment_id: PID } })).result).toEqual({ allow: true });
    expect((await t.call('CheckPerformTransaction', { amount: 100, account: { payment_id: PID } })).error.code).toBe(-31001);
    expect((await t.call('CheckPerformTransaction', { amount: 11800000, account: { payment_id: 'x' } })).error.code).toBe(-31050);
  });

  it('create → perform extends the subscription; repeated calls are idempotent', async () => {
    const time = Date.now();
    const c1 = await t.call('CreateTransaction', { id: 'tx1', time, amount: 11800000, account: { payment_id: PID } });
    expect(c1.result).toMatchObject({ state: 1, transaction: PID, create_time: time });
    const c2 = await t.call('CreateTransaction', { id: 'tx1', time, amount: 11800000, account: { payment_id: PID } });
    expect(c2.result.state).toBe(1);
    // a second, different transaction for the same order is refused while the first is live
    expect((await t.call('CreateTransaction', { id: 'tx2', time, amount: 11800000, account: { payment_id: PID } })).error.code).toBe(-31051);

    const p1 = await t.call('PerformTransaction', { id: 'tx1' });
    expect(p1.result.state).toBe(2);
    const p2 = await t.call('PerformTransaction', { id: 'tx1' });
    expect(p2.result.perform_time).toBe(p1.result.perform_time);

    const sub = t.prisma.subscription.rows[0] as { paidUntil: Date };
    expect(sub.paidUntil.getTime()).toBeGreaterThan(Date.now() + 29 * 864e5);
    expect(t.prisma.payment.rows[0]).toMatchObject({ status: 'PAID' });

    const chk = await t.call('CheckTransaction', { id: 'tx1' });
    expect(chk.result).toMatchObject({ state: 2, transaction: PID, reason: null });
  });

  it('cancel after perform takes the months back (state -2)', async () => {
    await t.call('CreateTransaction', { id: 'tx1', time: Date.now(), amount: 11800000, account: { payment_id: PID } });
    await t.call('PerformTransaction', { id: 'tx1' });
    const before = (t.prisma.subscription.rows[0] as { paidUntil: Date }).paidUntil.getTime();
    const c = await t.call('CancelTransaction', { id: 'tx1', reason: 5 });
    expect(c.result.state).toBe(-2);
    const after = (t.prisma.subscription.rows[0] as { paidUntil: Date }).paidUntil.getTime();
    expect(before - after).toBe(30 * 864e5);
    expect((await t.call('CancelTransaction', { id: 'tx1', reason: 5 })).result.state).toBe(-2);
  });

  it('cancel before perform and unknown transactions', async () => {
    await t.call('CreateTransaction', { id: 'tx1', time: Date.now(), amount: 11800000, account: { payment_id: PID } });
    expect((await t.call('CancelTransaction', { id: 'tx1', reason: 3 })).result.state).toBe(-1);
    expect((await t.call('PerformTransaction', { id: 'tx1' })).error.code).toBe(-31008);
    expect((await t.call('CheckTransaction', { id: 'nope' })).error.code).toBe(-31003);
  });

  it('times out a transaction older than 12 hours', async () => {
    const old = Date.now() - PAYME_TIMEOUT_MS - 1000;
    await t.call('CreateTransaction', { id: 'tx1', time: old, amount: 11800000, account: { payment_id: PID } });
    expect((await t.call('PerformTransaction', { id: 'tx1' })).error.code).toBe(-31008);
    expect(t.prisma.payment.rows[0]).toMatchObject({ txnState: -1, txnCancelReason: 4, status: 'CANCELLED' });
  });

  it('lists transactions in GetStatement and rejects unknown methods', async () => {
    const time = Date.now();
    await t.call('CreateTransaction', { id: 'tx1', time, amount: 11800000, account: { payment_id: PID } });
    const s = await t.call('GetStatement', { from: time - 1, to: time + 1 });
    expect(s.result.transactions).toHaveLength(1);
    expect(s.result.transactions[0]).toMatchObject({ id: 'tx1', amount: 11800000, account: { payment_id: PID } });
    expect((await t.call('Nope', {})).error.code).toBe(-32601);
  });
});
