import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, Shop } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { createHmac } from 'node:crypto';
import { GooglePlayClient, PlayTokenError } from './google-play.client';
import { paidUntilFromPlay, PLAY_TIERS, playAccountId, PlayState, readPlay, readRtdn, RtdnPush, smallestTier, tierFor } from './play';
import { DAY_MS, extendPaidUntil, isPeriod, PERIOD_OPTIONS, PricingConfig, proState, quote, shrinkPaidUntil } from './plans';

type Tx = Prisma.TransactionClient;
export type OnlineProvider = 'PAYME' | 'CLICK';

@Injectable()
export class BillingService {
  private readonly log = new Logger(BillingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly play: GooglePlayClient,
  ) {}

  /** The account id the Play app sends with purchases for this shop. */
  playAccountId(shopId: string): string {
    return playAccountId(shopId, this.config.getOrThrow<string>('JWT_SECRET'));
  }

  pricing(): PricingConfig {
    const n = (k: string, d: number) => {
      const v = Number(this.config.get(k));
      return Number.isFinite(v) && v > 0 ? v : d;
    };
    return { pricePerSeatUzs: n('PRO_PRICE_PER_SEAT_UZS', 59000), minSeats: n('PRO_MIN_SEATS', 2) };
  }

  /** Online providers with credentials configured, in the order the app shows them. */
  providers(): OnlineProvider[] {
    const out: OnlineProvider[] = [];
    if (this.config.get('PAYME_MERCHANT_ID') && this.config.get('PAYME_KEY')) out.push('PAYME');
    if (this.config.get('CLICK_SERVICE_ID') && this.config.get('CLICK_MERCHANT_ID') && this.config.get('CLICK_SECRET_KEY')) out.push('CLICK');
    return out;
  }

  private returnUrl() {
    return this.config.get<string>('PAYMENT_RETURN_URL') || this.config.get<string>('PAYME_RETURN_URL') || '';
  }

  private trialDays() {
    const v = Number(this.config.get('PRO_TRIAL_DAYS') ?? 14);
    return Number.isFinite(v) && v >= 0 ? v : 14;
  }

  /**
   * One free trial per owner: a second shop by the same person starts without one, so
   * closing and re-creating a shop does not reset the clock. Idempotent per shop.
   */
  /**
   * One free trial per person: the owner needs a verified phone, and a phone that had a trial
   * (even on a deleted account) gets none again.
   */
  async startTrial(shopId: string, ownerId: string, db: Tx | PrismaService = this.prisma): Promise<void> {
    const owner = await db.user.findUnique({ where: { id: ownerId }, select: { phone: true, phoneVerifiedAt: true } });
    const hadTrial = await db.subscription.count({ where: { shopId: { not: shopId }, shop: { ownerId }, trialEndsAt: { not: null } } });
    let trial = !hadTrial && !!owner?.phone && !!owner.phoneVerifiedAt;
    if (trial) {
      // Keyed hash: the stored value cannot be turned back into a phone number without the server key.
      const phoneHash = createHmac('sha256', this.config.getOrThrow<string>('JWT_SECRET')).update(`trial:${owner!.phone}`).digest('hex');
      const claimed = await db.trialClaim.createMany({ data: [{ phoneHash }], skipDuplicates: true });
      trial = claimed.count === 1;
    }
    await db.subscription.upsert({
      where: { shopId },
      update: {},
      create: { shopId, trialEndsAt: trial ? new Date(Date.now() + this.trialDays() * DAY_MS) : null },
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
      seatsLimit: shop.subscription?.seatsLimit ?? null,
      isOwner: shop.ownerId === userId,
    };
    if (shop.ownerId !== userId) return { ...base, options: [], payments: [], paymentsEnabled: false, providers: [] };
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
      providers: this.providers(),
      paymentsEnabled: this.providers().length > 0,
      play: {
        enabled: this.play.enabled(),
        accountId: this.playAccountId(shop.id),
        products: PLAY_TIERS.map((t) => ({ productId: t.productId, seats: t.seats, fits: t.seats >= barbers })),
        suggested: smallestTier(barbers).productId,
        current: shop.subscription?.googlePurchaseToken
          ? { productId: shop.subscription.googleProductId, state: shop.subscription.googleState, purchaseToken: shop.subscription.googlePurchaseToken }
          : null,
      },
    };
  }

  /**
   * The Play app reports a purchase. The token is checked with Google (never trusted as sent),
   * must belong to this shop (account id) and to no other shop, then Pro follows Play's expiry
   * and the purchase is acknowledged (Google refunds unacknowledged ones after three days).
   */
  async applyGoogle(userId: string, productId: string, purchaseToken: string) {
    if (!this.play.enabled()) throw new ServiceUnavailableException("Google Play to'lovi serverda hali sozlanmagan");
    if (!tierFor(productId)) throw new BadRequestException("Noma'lum tarif");
    const shop = await this.ownedShop(userId);
    let state: PlayState;
    try {
      state = readPlay(await this.play.getSubscription(purchaseToken));
    } catch (e) {
      if (e instanceof PlayTokenError) throw new BadRequestException("Xarid Google Play'da topilmadi");
      throw e;
    }
    // The app always sends the shop's account id with a purchase; a token without it (or with
    // another shop's) is someone else's purchase, even if the token itself leaked to this user.
    if (state.accountId !== this.playAccountId(shop.id)) throw new ForbiddenException('Bu xarid boshqa sartaroshxonaga tegishli');
    const other = await this.prisma.subscription.findFirst({ where: { googlePurchaseToken: purchaseToken, shopId: { not: shop.id } } });
    if (other) throw new ConflictException('Bu xarid boshqa sartaroshxonaga tegishli');
    await this.syncGoogle(shop.id, purchaseToken, state, userId);
    if (state.active && !state.acknowledged && state.productId) await this.play.acknowledge(state.productId, purchaseToken);
    return this.overview(userId);
  }

  /**
   * Google's real-time notification (renewal, cancel, refund, hold...). The message only names
   * the token; its state is always read back from Google. A purchase the app never reported
   * (it closed mid-flow) is matched to its shop by the account id.
   */
  async handleRtdn(body: RtdnPush): Promise<void> {
    const n = readRtdn(body);
    if (!n || !this.play.enabled() || n.packageName !== this.play.packageName) return;
    let state: PlayState;
    try {
      state = readPlay(await this.play.getSubscription(n.purchaseToken));
    } catch (e) {
      if (e instanceof PlayTokenError) return;
      throw e;
    }
    const tokens = [n.purchaseToken, state.linkedPurchaseToken].filter((x): x is string => !!x);
    let shopId = (await this.prisma.subscription.findFirst({ where: { googlePurchaseToken: { in: tokens } }, select: { shopId: true } }))?.shopId;
    if (!shopId && state.accountId) {
      const shops = await this.prisma.shop.findMany({ select: { id: true } });
      shopId = shops.find((x) => this.playAccountId(x.id) === state.accountId)?.id;
    }
    if (!shopId) {
      this.log.warn(`RTDN for an unknown purchase (${n.subscriptionId}, type ${n.type})`);
      return;
    }
    await this.syncGoogle(shopId, n.purchaseToken, state, null);
    if (state.active && !state.acknowledged && state.productId) await this.play.acknowledge(state.productId, n.purchaseToken);
  }

  /** Mirrors one Play purchase into the shop's subscription; each new order is a Payment row. */
  private async syncGoogle(shopId: string, purchaseToken: string, s: PlayState, userId: string | null) {
    const tier = s.productId ? tierFor(s.productId) : null;
    await this.prisma.$transaction(async (tx) => {
      const sub = await tx.subscription.findUnique({ where: { shopId } });
      // A newer token for the same shop (upgrade/resubscribe) replaces the old one; an old
      // token's late notification must not overwrite the newer purchase.
      if (sub?.googlePurchaseToken && sub.googlePurchaseToken !== purchaseToken && s.linkedPurchaseToken !== sub.googlePurchaseToken && !s.active) return;
      const data = {
        googlePurchaseToken: purchaseToken,
        googleProductId: s.productId,
        googleState: s.state,
        seatsLimit: tier?.seats ?? sub?.seatsLimit ?? null,
        paidUntil: paidUntilFromPlay(sub?.paidUntil ?? null, s),
      };
      await tx.subscription.upsert({ where: { shopId }, update: data, create: { shopId, ...data } });
      if (s.active && s.latestOrderId) {
        const seen = await tx.payment.findUnique({ where: { providerTxnId: s.latestOrderId.slice(0, 64) } });
        if (!seen) {
          const owner = userId ?? (await tx.shop.findUniqueOrThrow({ where: { id: shopId }, select: { ownerId: true } })).ownerId;
          await tx.payment.create({
            data: {
              shopId,
              createdById: owner,
              provider: 'GOOGLE_PLAY',
              months: s.months,
              seats: tier?.seats ?? 0,
              // Play pays out in its own currency after its fee; the price is in Play Console.
              amountUzs: 0,
              status: 'PAID',
              paidAt: new Date(),
              providerTxnId: s.latestOrderId.slice(0, 64),
            },
          });
        }
      }
    });
  }

  /** Creates a pending order and the provider's checkout link for it. */
  async checkout(userId: string, months: number, provider: OnlineProvider = 'PAYME') {
    if (!isPeriod(months)) throw new BadRequestException("Muddat noto'g'ri");
    if (!this.providers().includes(provider)) {
      throw new ServiceUnavailableException(
        this.providers().length ? "Bu to'lov usuli hozir ulanmagan. Boshqasini tanlang." : "Onlayn to'lov hali ulanmagan. Administrator bilan bog'laning.",
      );
    }
    const shop = await this.ownedShop(userId);
    const barbers = await this.prisma.barber.count({ where: { shopId: shop.id } });
    const q = quote(barbers, months, this.pricing());
    const payment = await this.prisma.payment.create({
      data: { shopId: shop.id, createdById: userId, provider, months, seats: q.seats, amountUzs: q.amountUzs },
    });
    const checkoutUrl =
      provider === 'PAYME'
        ? this.paymeCheckoutUrl(this.config.getOrThrow<string>('PAYME_MERCHANT_ID'), payment.id, q.amountUzs)
        : this.clickCheckoutUrl(payment.id, q.amountUzs);
    return { paymentId: payment.id, provider, amountUzs: q.amountUzs, months, seats: q.seats, checkoutUrl };
  }

  clickCheckoutUrl(paymentId: string, amountUzs: number): string {
    const base = this.config.get<string>('CLICK_CHECKOUT_URL') ?? 'https://my.click.uz/services/pay';
    const u = new URL(base);
    u.searchParams.set('service_id', this.config.getOrThrow<string>('CLICK_SERVICE_ID'));
    u.searchParams.set('merchant_id', this.config.getOrThrow<string>('CLICK_MERCHANT_ID'));
    u.searchParams.set('amount', amountUzs.toFixed(2));
    u.searchParams.set('transaction_param', paymentId);
    const back = this.returnUrl();
    if (back) u.searchParams.set('return_url', back);
    return u.toString();
  }

  paymeCheckoutUrl(merchant: string, paymentId: string, amountUzs: number): string {
    const base = (this.config.get<string>('PAYME_CHECKOUT_URL') ?? 'https://checkout.paycom.uz').replace(/\/$/, '');
    const parts = [`m=${merchant}`, `ac.payment_id=${paymentId}`, `a=${amountUzs * 100}`];
    const back = this.returnUrl();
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
    // Paid per seat outside Play: no fixed team size.
    await tx.subscription.upsert({ where: { shopId }, update: { paidUntil, seatsLimit: null }, create: { shopId, paidUntil } });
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
