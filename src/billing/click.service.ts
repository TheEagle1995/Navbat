import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Payment } from '@prisma/client';
import { createHash, timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { BillingService } from './billing.service';

/**
 * Click SHOP API. Click calls Prepare (action=0), then Complete (action=1), as form posts.
 * Our order id travels as merchant_trans_id (Payment.id); amounts are in so'm.
 * sign_string = md5(click_trans_id + service_id + SECRET_KEY + merchant_trans_id
 *                   [+ merchant_prepare_id on Complete] + amount + action + sign_time)
 * https://docs.click.uz/click-api-request/
 */
export const CLICK = {
  OK: 0,
  SIGN: -1,
  AMOUNT: -2,
  ACTION: -3,
  ALREADY_PAID: -4,
  ORDER_NOT_FOUND: -5,
  TXN_NOT_FOUND: -6,
  UPDATE_FAILED: -7,
  BAD_REQUEST: -8,
  CANCELLED: -9,
} as const;

const NOTE: Record<number, string> = {
  [CLICK.OK]: 'Success',
  [CLICK.SIGN]: 'SIGN CHECK FAILED!',
  [CLICK.AMOUNT]: 'Incorrect parameter amount',
  [CLICK.ACTION]: 'Action not found',
  [CLICK.ALREADY_PAID]: 'Already paid',
  [CLICK.ORDER_NOT_FOUND]: 'Order does not exist',
  [CLICK.TXN_NOT_FOUND]: 'Transaction does not exist',
  [CLICK.UPDATE_FAILED]: 'Failed to update order',
  [CLICK.BAD_REQUEST]: 'Error in request from click',
  [CLICK.CANCELLED]: 'Transaction cancelled',
};

export interface ClickRequest {
  click_trans_id?: string | number;
  service_id?: string | number;
  click_paydoc_id?: string | number;
  merchant_trans_id?: string;
  merchant_prepare_id?: string | number;
  amount?: string | number;
  action?: string | number;
  error?: string | number;
  error_note?: string;
  sign_time?: string;
  sign_string?: string;
}

const md5 = (s: string) => createHash('md5').update(s).digest('hex');
const str = (v: unknown) => (v === undefined || v === null ? '' : String(v));

@Injectable()
export class ClickService {
  private readonly log = new Logger(ClickService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly billing: BillingService,
  ) {}

  /** The signature exactly as Click builds it; amount is used as sent (e.g. "118000.00"). */
  sign(b: ClickRequest, withPrepareId: boolean): string {
    const secret = this.config.get<string>('CLICK_SECRET_KEY') ?? '';
    return md5(
      str(b.click_trans_id) + str(b.service_id) + secret + str(b.merchant_trans_id) +
        (withPrepareId ? str(b.merchant_prepare_id) : '') + str(b.amount) + str(b.action) + str(b.sign_time),
    );
  }

  private signOk(b: ClickRequest, withPrepareId: boolean) {
    if (!this.config.get('CLICK_SECRET_KEY') || typeof b.sign_string !== 'string') return false;
    const want = Buffer.from(this.sign(b, withPrepareId));
    const got = Buffer.from(b.sign_string.toLowerCase());
    return want.length === got.length && timingSafeEqual(want, got);
  }

  private reply(b: ClickRequest, error: number, extra: Record<string, unknown> = {}) {
    return { click_trans_id: b.click_trans_id ?? null, merchant_trans_id: b.merchant_trans_id ?? null, ...extra, error, error_note: NOTE[error] };
  }

  /** Common checks for both steps; returns the order or an error code. */
  private async order(b: ClickRequest, expectedAction: number, withPrepareId: boolean): Promise<Payment | number> {
    const required = ['click_trans_id', 'service_id', 'merchant_trans_id', 'amount', 'action', 'sign_time', 'sign_string'] as const;
    if (required.some((k) => b[k] === undefined || b[k] === '')) return CLICK.BAD_REQUEST;
    if (!this.signOk(b, withPrepareId)) return CLICK.SIGN;
    if (str(b.service_id) !== str(this.config.get('CLICK_SERVICE_ID'))) return CLICK.BAD_REQUEST;
    if (Number(b.action) !== expectedAction) return CLICK.ACTION;
    const id = str(b.merchant_trans_id);
    if (!/^[0-9a-f-]{36}$/i.test(id)) return CLICK.ORDER_NOT_FOUND;
    const p = await this.prisma.payment.findUnique({ where: { id } });
    if (!p || p.provider !== 'CLICK') return CLICK.ORDER_NOT_FOUND;
    const amount = Number(b.amount);
    if (!Number.isFinite(amount) || Math.abs(amount - p.amountUzs) > 0.009) return CLICK.AMOUNT;
    return p;
  }

  async prepare(b: ClickRequest) {
    try {
      const p = await this.order(b, 0, false);
      if (typeof p === 'number') return this.reply(b, p);
      if (p.status === 'PAID') return this.reply(b, CLICK.ALREADY_PAID);
      if (p.status === 'CANCELLED') return this.reply(b, CLICK.CANCELLED);
      // A new attempt for a still-unpaid order replaces the previous click_trans_id.
      const res = await this.prisma.payment.updateMany({
        where: { id: p.id, status: 'PENDING' },
        data: { providerTxnId: str(b.click_trans_id), txnState: 1, txnCreateTime: BigInt(Date.now()) },
      });
      if (res.count !== 1) return this.reply(b, CLICK.UPDATE_FAILED);
      return this.reply(b, CLICK.OK, { merchant_prepare_id: p.seq });
    } catch (e) {
      this.log.error(`click prepare failed: ${(e as Error).message}`);
      return this.reply(b, CLICK.UPDATE_FAILED);
    }
  }

  async complete(b: ClickRequest) {
    try {
      const p = await this.order(b, 1, true);
      if (typeof p === 'number') return this.reply(b, p);
      if (str(b.merchant_prepare_id) !== String(p.seq) || p.providerTxnId !== str(b.click_trans_id)) return this.reply(b, CLICK.TXN_NOT_FOUND);
      if (p.status === 'PAID') return this.reply(b, CLICK.ALREADY_PAID);
      if (p.status === 'CANCELLED') return this.reply(b, CLICK.CANCELLED);

      // Click reports a failed payment through `error` < 0: the order is cancelled.
      if (Number(b.error ?? 0) < 0) {
        await this.prisma.payment.updateMany({
          where: { id: p.id, status: 'PENDING' },
          data: { status: 'CANCELLED', txnState: -1, txnCancelTime: BigInt(Date.now()) },
        });
        return this.reply(b, CLICK.CANCELLED);
      }

      const now = Date.now();
      const paid = await this.prisma.$transaction(async (tx) => {
        const res = await tx.payment.updateMany({
          where: { id: p.id, status: 'PENDING' },
          data: { status: 'PAID', paidAt: new Date(now), txnState: 2, txnPerformTime: BigInt(now) },
        });
        if (res.count !== 1) return false;
        await this.billing.applyPaid(tx, p.shopId, p.months);
        return true;
      });
      if (!paid) return this.reply(b, CLICK.ALREADY_PAID);
      return this.reply(b, CLICK.OK, { merchant_confirm_id: p.seq });
    } catch (e) {
      this.log.error(`click complete failed: ${(e as Error).message}`);
      return this.reply(b, CLICK.UPDATE_FAILED);
    }
  }
}
