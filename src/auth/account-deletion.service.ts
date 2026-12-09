import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

type Tx = Prisma.TransactionClient;

/**
 * Deletes a user's account and the data tied to it (Google Play requires this in the app and on
 * the web). What stays: a barber's own client book keeps the rows the barber wrote (name, phone,
 * notes), only unlinked from the deleted account; and payment records of a shop that still
 * exists, which are kept for accounting under the shop owner.
 */
@Injectable()
export class AccountDeletionService {
  private readonly log = new Logger(AccountDeletionService.name);

  constructor(private readonly prisma: PrismaService) {}

  async delete(userId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, include: { barber: true, ownedShops: { select: { id: true } } } });
    if (!user) throw new NotFoundException('Hisob topilmadi');
    const shopIds = user.ownedShops.map((s) => s.id);
    const others = shopIds.length
      ? await this.prisma.barber.count({ where: { shopId: { in: shopIds }, userId: { not: userId } } })
      : 0;
    if (others > 0)
      throw new ConflictException({ code: 'SHOP_HAS_TEAM', message: "Jamoangizda boshqa ustalar bor. Avval ularni jamoadan chiqaring, keyin hisobni o'chiring." });

    await this.prisma.$transaction(
      async (tx) => {
        const now = new Date();
        // 1. Shops the user owns (alone): subscription and payments go with them.
        if (shopIds.length) {
          await tx.barber.updateMany({ where: { shopId: { in: shopIds } }, data: { shopId: null } });
          await tx.shop.deleteMany({ where: { id: { in: shopIds } } });
        }

        // 2. The barber profile with its whole schedule and history.
        if (user.barber) {
          const barberId = user.barber.id;
          await tx.review.deleteMany({ where: { booking: { barberId } } });
          await tx.booking.deleteMany({ where: { barberId } }); // notifications cascade
          await tx.barber.delete({ where: { id: barberId } }); // services, hours, customers, portfolio cascade
        }

        // 3. As a client: own reviews go (and the ratings they fed), future visits are cancelled,
        //    the barbers' client-book rows are unlinked.
        const reviewed = await tx.review.findMany({ where: { authorId: userId }, select: { booking: { select: { barberId: true } } } });
        await tx.review.deleteMany({ where: { authorId: userId } });
        for (const barberId of new Set(reviewed.map((r) => r.booking.barberId))) await this.rerate(tx, barberId);
        const links = await tx.customer.findMany({ where: { userId }, select: { id: true } });
        if (links.length) {
          await tx.booking.updateMany({
            where: { customerId: { in: links.map((c) => c.id) }, startsAt: { gt: now }, status: { in: ['PENDING', 'CONFIRMED'] } },
            data: { status: 'CANCELLED', cancelledAt: now },
          });
          await tx.customer.updateMany({ where: { userId }, data: { userId: null, claimedAt: null } });
        }
        await tx.booking.updateMany({ where: { createdById: userId }, data: { createdById: null } });

        // 4. Payments the user recorded for a shop that stays: kept under that shop's owner.
        const kept = await tx.payment.findMany({ where: { createdById: userId }, select: { id: true, shop: { select: { ownerId: true } } } });
        for (const p of kept) await tx.payment.update({ where: { id: p.id }, data: { createdById: p.shop.ownerId } });

        // 5. Login codes, then the user (sessions, Telegram links, waitlist cascade).
        if (user.phone) await tx.otpCode.deleteMany({ where: { phone: user.phone } });
        await tx.user.delete({ where: { id: userId } });
      },
      { timeout: 30_000 },
    );
    this.log.log(`account deleted (${user.role})`);
  }

  private async rerate(tx: Tx, barberId: string) {
    const agg = await tx.review.aggregate({ where: { booking: { barberId } }, _avg: { rating: true }, _count: { rating: true } });
    await tx.barber.update({ where: { id: barberId }, data: { ratingAvg: agg._avg.rating?.toFixed(2) ?? null, ratingCount: agg._count.rating } });
  }
}
