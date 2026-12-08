import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Barber } from '@prisma/client';
import { isUUID } from 'class-validator';
import { assertShopPro } from '../billing/pro';
import { PrismaService } from '../prisma/prisma.service';

/**
 * The barber a request acts on. Without `asBarberId` it is the caller's own profile.
 * With it, the caller must own the shop that barber belongs to (owner or front desk working
 * the shop's phone). Only day-plan, bookings and customer cards accept this; a barber's
 * hours, services and profile stay theirs to change.
 */
export async function resolveActingBarber(prisma: PrismaService, userId: string, asBarberId?: string): Promise<Barber> {
  if (asBarberId !== undefined && asBarberId !== '') {
    if (!isUUID(asBarberId)) throw new BadRequestException("barberId noto'g'ri");
    const target = await prisma.barber.findUnique({ where: { id: asBarberId }, include: { shop: { select: { ownerId: true } } } });
    if (target && target.userId === userId) {
      const { shop: _shop, ...barber } = target;
      return barber;
    }
    if (target && target.shopId && target.shop?.ownerId === userId) {
      // Working a team member's calendar is a team feature.
      await assertShopPro(prisma, target.shopId);
      const { shop: _shop, ...barber } = target;
      return barber;
    }
    throw new ForbiddenException('Bu usta sizning sartaroshxonangizda emas');
  }
  const own = await prisma.barber.findUnique({ where: { userId } });
  if (!own) throw new ForbiddenException('Sartarosh profili topilmadi');
  return own;
}

/** True when `userId` is the barber on this booking or owns that barber's shop. */
export function canManage(userId: string, barber: { userId: string; shop: { ownerId: string } | null }): boolean {
  return barber.userId === userId || barber.shop?.ownerId === userId;
}
