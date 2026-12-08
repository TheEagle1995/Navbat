import { BadRequestException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, Shop } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { DAY_MS, extendPaidUntil, isPeriod, PERIOD_OPTIONS, PricingConfig, proState, quote, shrinkPaidUntil } from './plans';

type Tx = Prisma.TransactionClient;

@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  pricing(): PricingConfig {
    const n = (k: string, d: number) => {
      const v = Number(this.config.get(k));
      return Number.isFinite(v) && v > 0 ? v : d;
    };
    return { pricePerSeatUzs: n('PRO_PRICE_PER_SEAT_UZS', 59000), minSeats: n('PRO_MIN_SEATS', 2) };
  }

  private trialDays() {
    const v = Number(this.config.get('PRO_TRIAL_DAYS') ?? 14);
    return Number.isFinite(v) && v >= 0 ? v : 14;
  }

  /**
   * One free trial per owner: a second shop by the same person starts without one, so
   * closing and re-creating a shop does not reset the clock. Idempotent per shop.
   */
  async startTrial(shopId: string, ownerId: string, db: Tx | PrismaService = this.prisma): Promise<void> {
    const hadTrial = await db.subscription.count({ where: { shopId: { not: shopId }, shop: { ownerId }, trialEndsAt: { not: null } } });
    await db.subscription.upsert({
      where: { shopId },
      update: {},
      create: { shopId, trialEndsAt: hadTrial ? null : new Date(Date.now() + this.trialDays() * DAY_MS) },
    });
  }

  private async ownedShop(userId: string): Promise<Shop> {
    const barber = await this.prisma.barber.findUnique({ where: { userId }, include: { shop: true } });
    if (!barber?.shop) throw new NotFoundException("Siz hali sartaroshxonaga a'zo emassiz");
    if (barber.shop.ownerId !== userId) throw new ForbiddenException('Obunani faqat sartaroshxona egasi boshqaradi');
    return barber.shop;
  }

  /** Status for any member; prices and payment history only for the owner. */
  async overview(userId: string) {
    const barber = await this.prisma.barber.findUnique({ where: { userId }, include: { shop: { include: { subscription: true } } } });
    if (!barber?.shop) throw new NotFoundException("Siz hali sartaroshxonaga a'zo emassiz");
    const shop = barber.shop;
    const state = proState(shop.subscription);
    const base = {
      status: state.status,
      activeUntil: state.activeUntil,
      daysLeft: state.daysLeft,
      trialEndsAt: shop.subscription?.trialEndsAt ?? null,
      paidUntil: shop.subscription?.paidUntil ?? null,
      isOwner: shop.ownerId === userId,
    };
    if (shop.ownerId !== userId) return { ...base, options: [], payments: [], paymentsEnabled: false };
    const barbers = await this.prisma.barber.count({ where: { shopId: shop.id } });
    const payments = await this.prisma.payment.findMany({
      where: { shopId: shop.id, status: 'PAID' },
      orderBy: { paidAt: 'desc' },
      take: 12,
      select: { id: true, months: true, seats: true, amountUzs: true, paidAt: true, provider: true },
    });
    return {
      ...base,
      barbers,
      pricePerSeatUzs: this.pricing().pricePerSeatUzs,
      options: PERIOD_OPTIONS.map((m) => quote(barbers, m, this.pricing())),
      payments,
      paymentsEnabled: !!this.config.get('PAYME_MERCHANT_ID'),
    };
  }

  /** Creates a pending order and the Payme checkout link for it. */
  async checkout(userId: string, months: number) {
    if (!isPeriod(months)) throw new BadRequestException("Muddat noto'g'ri");
    const merchant = this.config.get<string>('PAYME_MERCHANT_ID');
    if (!merchant) throw new ServiceUnavailableException("Onlayn to'lov hali ulanmagan. Administrator bilan bog'laning.");
    const shop = await this.ownedShop(userId);
    const barbers = await this.prisma.barber.count({ where: { shopId: shop.id } });
    const q = quote(barbers, months, this.pricing());
    const payment = await this.prisma.payment.create({
      data: { shopId: shop.id, createdById: userId, provider: 'PAYME', months, seats: q.seats, amountUzs: q.amountUzs },
    });
    return { paymentId: payment.id, amountUzs: q.amountUzs, months, seats: q.seats, checkoutUrl: this.paymeCheckoutUrl(merchant, payment.id, q.amountUzs) };
  }

  paymeCheckoutUrl(merchant: string, paymentId: string, amountUzs: number): string {
    const base = (this.config.get<string>('PAYME_CHECKOUT_URL') ?? 'https://checkout.paycom.uz').replace(/\/$/, '');
    const parts = [`m=${merchant}`, `ac.payment_id=${paymentId}`, `a=${amountUzs * 100}`];
    const back = this.config.get<string>('PAYME_RETURN_URL');
    if (back) parts.push(`c=${back}`);
    return `${base}/${Buffer.from(parts.join(';')).toString('base64')}`;
  }

  async paymentStatus(userId: string, paymentId: string) {
    const shop = await this.ownedShop(userId);
    const p = await this.prisma.payment.findFirst({ where: { id: paymentId, shopId: shop.id }, select: { id: true, status: true, months: true, amountUzs: true, paidAt: true } });
    if (!p) throw new NotFoundException('Topilmadi');
    return p;
  }

  /** Inside the payment transaction: the shop gets its months. */
  async applyPaid(tx: Tx, shopId: string, months: number): Promise<void> {
    const sub = await tx.subscription.findUnique({ where: { shopId } });
    const paidUntil = extendPaidUntil(sub, months);
    await tx.subscription.upsert({ where: { shopId }, update: { paidUntil }, create: { shopId, paidUntil } });
  }

  /** Refund after perform: the months are taken back. */
  async revokePaid(tx: Tx, shopId: string, months: number): Promise<void> {
    const sub = await tx.subscription.findUnique({ where: { shopId } });
    if (!sub) return;
    await tx.subscription.update({ where: { shopId }, data: { paidUntil: shrinkPaidUntil(sub.paidUntil, months) } });
  }

  /** Cash or bank transfer, recorded by an admin. */
  async manualActivate(adminId: string, shopId: string, months: number, amountUzs: number) {
    if (!Number.isInteger(months) || months < 1 || months > 24) throw new BadRequestException("Muddat 1-24 oy bo'lsin");
    const shop = await this.prisma.shop.findUnique({ where: { id: shopId } });
    if (!shop) throw new NotFoundException('Sartaroshxona topilmadi');
    const seats = Math.max(this.pricing().minSeats, await this.prisma.barber.count({ where: { shopId } }));
    await this.prisma.$transaction(async (tx) => {
      await tx.payment.create({ data: { shopId, createdById: adminId, provider: 'MANUAL', months, seats, amountUzs, status: 'PAID', paidAt: new Date() } });
      await this.applyPaid(tx, shopId, months);
    });
    const sub = await this.prisma.subscription.findUnique({ where: { shopId } });
    return { shopId, ...proState(sub) };
  }
}
