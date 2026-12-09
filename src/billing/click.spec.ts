import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { fakePrisma } from '../test/fake-prisma';
import { BillingService } from './billing.service';
import { CLICK, ClickService } from './click.service';

const SECRET = 'click-secret-1';
const PID = '11111111-2222-3333-4444-555555555555';
const cfg: Record<string, string> = { CLICK_SECRET_KEY: SECRET, CLICK_SERVICE_ID: '777', CLICK_MERCHANT_ID: '55' };
const config = { get: (k: string) => cfg[k], getOrThrow: (k: string) => cfg[k] };
const md5 = (s: string) => createHash('md5').update(s).digest('hex');

function req(action: 0 | 1, over: Record<string, string> = {}) {
  const b: Record<string, string> = {
    click_trans_id: '9001', service_id: '777', click_paydoc_id: '1', merchant_trans_id: PID, amount: '118000.00',
    action: String(action), error: '0', error_note: 'Success', sign_time: '2026-12-08 17:40:00',
    ...(action === 1 ? { merchant_prepare_id: '42' } : {}), ...over,
  };
  b.sign_string ??= md5(b.click_trans_id + b.service_id + SECRET + b.merchant_trans_id + (action === 1 ? b.merchant_prepare_id : '') + b.amount + b.action + b.sign_time);
  return b;
}

function setup() {
  const prisma = fakePrisma('payment', 'subscription');
  prisma.payment.rows.push({ id: PID, seq: 42, shopId: 'shop1', provider: 'CLICK', months: 3, seats: 2, amountUzs: 118000, status: 'PENDING', providerTxnId: null });
  const svc = new ClickService(prisma as never, config as never, new BillingService(prisma as never, config as never, {} as never));
  return { prisma, svc };
}

describe('Click SHOP API', () => {
  let t: ReturnType<typeof setup>;
  beforeEach(() => (t = setup()));

  it('rejects a bad signature, wrong amount, unknown order and wrong action', async () => {
    expect((await t.svc.prepare({ ...req(0), sign_string: 'x'.repeat(32) })).error).toBe(CLICK.SIGN);
    expect((await t.svc.prepare(req(0, { amount: '100.00' }))).error).toBe(CLICK.AMOUNT);
    expect((await t.svc.prepare(req(0, { merchant_trans_id: '99999999-2222-3333-4444-555555555555' }))).error).toBe(CLICK.ORDER_NOT_FOUND);
    expect((await t.svc.prepare(req(1))).error).not.toBe(CLICK.OK);
  });

  it('prepare → complete marks the order paid and extends Pro; a repeat says already paid', async () => {
    const p = await t.svc.prepare(req(0));
    expect(p).toMatchObject({ error: 0, merchant_prepare_id: 42, click_trans_id: '9001', merchant_trans_id: PID });
    const c = await t.svc.complete(req(1));
    expect(c).toMatchObject({ error: 0, merchant_confirm_id: 42 });
    expect(t.prisma.payment.rows[0]).toMatchObject({ status: 'PAID', txnState: 2 });
    const sub = t.prisma.subscription.rows[0] as { paidUntil: Date };
    expect(sub.paidUntil.getTime()).toBeGreaterThan(Date.now() + 89 * 864e5);
    expect((await t.svc.complete(req(1))).error).toBe(CLICK.ALREADY_PAID);
    expect((await t.svc.prepare(req(0))).error).toBe(CLICK.ALREADY_PAID);
  });

  it('complete with a Click-side error cancels the order', async () => {
    await t.svc.prepare(req(0));
    const c = await t.svc.complete(req(1, { error: '-5017', error_note: 'Insufficient funds' }));
    expect(c.error).toBe(CLICK.CANCELLED);
    expect(t.prisma.payment.rows[0]).toMatchObject({ status: 'CANCELLED' });
    expect(t.prisma.subscription.rows).toHaveLength(0);
  });

  it('complete for an unknown prepare id or transaction is refused', async () => {
    await t.svc.prepare(req(0));
    expect((await t.svc.complete(req(1, { merchant_prepare_id: '7' }))).error).toBe(CLICK.TXN_NOT_FOUND);
    expect((await t.svc.complete(req(1, { click_trans_id: '1234' }))).error).toBe(CLICK.TXN_NOT_FOUND);
  });

  it('builds the checkout link', () => {
    const billing = new BillingService(t.prisma as never, config as never, {} as never);
    const u = new URL(billing.clickCheckoutUrl(PID, 118000));
    expect(u.searchParams.get('service_id')).toBe('777');
    expect(u.searchParams.get('merchant_id')).toBe('55');
    expect(u.searchParams.get('amount')).toBe('118000.00');
    expect(u.searchParams.get('transaction_param')).toBe(PID);
  });
});
