import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Payment } from '@prisma/client';
import { timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { BillingService } from './billing.service';

/**
 * Payme Merchant API (JSON-RPC 2.0 over HTTPS, Basic auth "Paycom:<KEY>").
 * Account field: payment_id (our Payment.id). Amounts arrive in tiyin.
 * Transaction states: 1 created, 2 performed, -1 cancelled before perform, -2 cancelled after perform.
 * https://developer.help.paycom.uz/metody-merchant-api/
 */
export const PAYME_TIMEOUT_MS = 12 * 3600_000;

const E = {
  AUTH: -32504,
  METHOD: -32601,
  PARSE: -32700,
  REQUEST: -32600,
  AMOUNT: -31001,
  NOT_FOUND_TXN: -31003,
  CANT_CANCEL: -31007,
  CANT_PERFORM: -31008,
  ACCOUNT: -31050,
  ACCOUNT_BUSY: -31051,
  ACCOUNT_DONE: -31052,
} as const;

const MSG: Record<number, { uz: string; ru: string; en: string }> = {
  [E.AUTH]: { uz: 'Avtorizatsiya xatosi', ru: 'Ошибка авторизации', en: 'Unauthorized' },
  [E.METHOD]: { uz: "Noma'lum metod", ru: 'Метод не найден', en: 'Method not found' },
  [E.PARSE]: { uz: "So'rov o'qilmadi", ru: 'Ошибка разбора запроса', en: 'Parse error' },
  [E.REQUEST]: { uz: "So'rov noto'g'ri", ru: 'Неверный запрос', en: 'Invalid request' },
  [E.AMOUNT]: { uz: "Summa noto'g'ri", ru: 'Неверная сумма', en: 'Wrong amount' },
  [E.NOT_FOUND_TXN]: { uz: 'Tranzaksiya topilmadi', ru: 'Транзакция не найдена', en: 'Transaction not found' },
  [E.CANT_CANCEL]: { uz: "Bekor qilib bo'lmaydi", ru: 'Невозможно отменить', en: 'Cannot cancel' },
  [E.CANT_PERFORM]: { uz: "Bajarib bo'lmaydi", ru: 'Невозможно выполнить операцию', en: 'Cannot perform' },
  [E.ACCOUNT]: { uz: 'Buyurtma topilmadi', ru: 'Заказ не найден', en: 'Order not found' },
  [E.ACCOUNT_BUSY]: { uz: "Buyurtma bo'yicha boshqa to'lov kutilmoqda", ru: 'По заказу ожидается другой платёж', en: 'Order has a pending transaction' },
  [E.ACCOUNT_DONE]: { uz: "Buyurtma allaqachon to'langan yoki bekor qilingan", ru: 'Заказ уже оплачен или отменён', en: 'Order already paid or cancelled' },
};

class RpcError extends Error {
  constructor(public code: number, public data?: string) {
    super(String(code));
  }
}

type Params = Record<string, unknown> & { id?: string; time?: number; amount?: number; reason?: number; from?: number; to?: number; account?: { payment_id?: string } };
export interface RpcRequest {
  id?: number | string | null;
  method?: string;
  params?: Params;
}

const num = (v: bigint | null | undefined) => (v == null ? 0 : Number(v));

@Injectable()
export class PaymeService {
  private readonly log = new Logger(PaymeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly billing: BillingService,
  ) {}

  authorized(header: string | undefined): boolean {
    const key = this.config.get<string>('PAYME_KEY');
    if (!key || !header?.startsWith('Basic ')) return false;
    const got = Buffer.from(header.slice(6).trim(), 'base64');
    const want = Buffer.from(`Paycom:${key}`);
    return got.length === want.length && timingSafeEqual(got, want);
  }

  /** Always returns a JSON-RPC envelope; HTTP status is 200 as Payme expects. */
  async handle(authHeader: string | undefined, body: RpcRequest | null) {
    const id = body?.id ?? null;
    try {
      if (!this.authorized(authHeader)) throw new RpcError(E.AUTH);
      if (!body || typeof body.method !== 'string' || typeof body.params !== 'object' || body.params === null) throw new RpcError(E.REQUEST);
      const result = await this.dispatch(body.method, body.params);
      return { jsonrpc: '2.0', id, result };
    } catch (e) {
      if (e instanceof RpcError) {
        return { jsonrpc: '2.0', id, error: { code: e.code, message: MSG[e.code] ?? MSG[E.REQUEST], ...(e.data ? { data: e.data } : {}) } };
      }
      this.log.error(`payme ${body?.method} failed: ${(e as Error).message}`);
      return { jsonrpc: '2.0', id, error: { code: -32400, message: { uz: 'Ichki xato', ru: 'Внутренняя ошибка', en: 'Internal error' } } };
    }
  }

  private dispatch(method: string, p: Params) {
    switch (method) {
      case 'CheckPerformTransaction':
        return this.checkPerform(p);
      case 'CreateTransaction':
        return this.create(p);
      case 'PerformTransaction':
        return this.perform(p);
      case 'CancelTransaction':
        return this.cancel(p);
      case 'CheckTransaction':
        return this.check(p);
      case 'GetStatement':
        return this.statement(p);
      default:
        throw new RpcError(E.METHOD);
    }
  }

  /** Validates the order behind account.payment_id for this amount. */
  private async order(p: Params): Promise<Payment> {
    const paymentId = p.account?.payment_id;
    if (typeof paymentId !== 'string' || !/^[0-9a-f-]{36}$/i.test(paymentId)) throw new RpcError(E.ACCOUNT, 'payment_id');
    const payment = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (!payment || payment.provider !== 'PAYME') throw new RpcError(E.ACCOUNT, 'payment_id');
    if (payment.status !== 'PENDING') throw new RpcError(E.ACCOUNT_DONE, 'payment_id');
    if (typeof p.amount !== 'number' || p.amount !== payment.amountUzs * 100) throw new RpcError(E.AMOUNT);
    return payment;
  }

  private async checkPerform(p: Params) {
    await this.order(p);
    return { allow: true };
  }

  private txnView(t: Payment) {
    return { create_time: num(t.txnCreateTime), perform_time: num(t.txnPerformTime), cancel_time: num(t.txnCancelTime), transaction: t.id, state: t.txnState ?? 0, reason: t.txnCancelReason ?? null };
  }

  private async byTxn(id: unknown): Promise<Payment> {
    if (typeof id !== 'string' || !id) throw new RpcError(E.NOT_FOUND_TXN);
    const t = await this.prisma.payment.findUnique({ where: { providerTxnId: id } });
    if (!t) throw new RpcError(E.NOT_FOUND_TXN);
    return t;
  }

  private expired(t: Payment, now = Date.now()) {
    return t.txnState === 1 && now - num(t.txnCreateTime) > PAYME_TIMEOUT_MS;
  }

  private async cancelExpired(t: Payment) {
    await this.prisma.payment.update({ where: { id: t.id }, data: { txnState: -1, txnCancelTime: BigInt(Date.now()), txnCancelReason: 4, status: 'CANCELLED' } });
  }

  private async create(p: Params) {
    if (typeof p.id !== 'string' || typeof p.time !== 'number') throw new RpcError(E.REQUEST);
    const existing = await this.prisma.payment.findUnique({ where: { providerTxnId: p.id } });
    if (existing) {
      if (existing.txnState !== 1) throw new RpcError(E.CANT_PERFORM);
      if (this.expired(existing)) {
        await this.cancelExpired(existing);
        throw new RpcError(E.CANT_PERFORM);
      }
      return { create_time: num(existing.txnCreateTime), transaction: existing.id, state: 1 };
    }
    const order = await this.order(p);
    if (order.providerTxnId && order.txnState === 1) {
      if (!this.expired(order)) throw new RpcError(E.ACCOUNT_BUSY, 'payment_id');
      await this.cancelExpired(order);
      throw new RpcError(E.ACCOUNT_DONE, 'payment_id');
    }
    // Conditional write: two CreateTransaction calls for one order cannot both attach.
    const res = await this.prisma.payment.updateMany({
      where: { id: order.id, status: 'PENDING', providerTxnId: null },
      data: { providerTxnId: p.id, txnState: 1, txnCreateTime: BigInt(p.time) },
    });
    if (res.count !== 1) throw new RpcError(E.ACCOUNT_BUSY, 'payment_id');
    return { create_time: p.time, transaction: order.id, state: 1 };
  }

  private async perform(p: Params) {
    const t = await this.byTxn(p.id);
    if (t.txnState === 2) return { transaction: t.id, perform_time: num(t.txnPerformTime), state: 2 };
    if (t.txnState !== 1) throw new RpcError(E.CANT_PERFORM);
    if (this.expired(t)) {
      await this.cancelExpired(t);
      throw new RpcError(E.CANT_PERFORM);
    }
    const now = Date.now();
    await this.prisma.$transaction(async (tx) => {
      const res = await tx.payment.updateMany({
        where: { id: t.id, txnState: 1 },
        data: { txnState: 2, txnPerformTime: BigInt(now), status: 'PAID', paidAt: new Date(now) },
      });
      if (res.count !== 1) throw new RpcError(E.CANT_PERFORM);
      await this.billing.applyPaid(tx, t.shopId, t.months);
    });
    return { transaction: t.id, perform_time: now, state: 2 };
  }

  private async cancel(p: Params) {
    const t = await this.byTxn(p.id);
    const reason = typeof p.reason === 'number' ? p.reason : null;
    if (t.txnState === -1 || t.txnState === -2) return { transaction: t.id, cancel_time: num(t.txnCancelTime), state: t.txnState };
    const now = Date.now();
    if (t.txnState === 1) {
      await this.prisma.payment.update({ where: { id: t.id }, data: { txnState: -1, txnCancelTime: BigInt(now), txnCancelReason: reason, status: 'CANCELLED' } });
      return { transaction: t.id, cancel_time: now, state: -1 };
    }
    if (t.txnState === 2) {
      await this.prisma.$transaction(async (tx) => {
        await tx.payment.update({ where: { id: t.id }, data: { txnState: -2, txnCancelTime: BigInt(now), txnCancelReason: reason, status: 'CANCELLED' } });
        await this.billing.revokePaid(tx, t.shopId, t.months);
      });
      return { transaction: t.id, cancel_time: now, state: -2 };
    }
    throw new RpcError(E.CANT_CANCEL);
  }

  private async check(p: Params) {
    return this.txnView(await this.byTxn(p.id));
  }

  private async statement(p: Params) {
    if (typeof p.from !== 'number' || typeof p.to !== 'number') throw new RpcError(E.REQUEST);
    const rows = await this.prisma.payment.findMany({
      where: { provider: 'PAYME', providerTxnId: { not: null }, txnCreateTime: { gte: BigInt(p.from), lte: BigInt(p.to) } },
      orderBy: { txnCreateTime: 'asc' },
    });
    return {
      transactions: rows.map((t) => ({
        id: t.providerTxnId,
        time: num(t.txnCreateTime),
        amount: t.amountUzs * 100,
        account: { payment_id: t.id },
        ...this.txnView(t),
      })),
    };
  }
}
