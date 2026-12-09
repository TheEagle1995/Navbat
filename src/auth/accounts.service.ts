import { normLocale } from '../i18n/i18n';
import { Injectable, Logger } from '@nestjs/common';
import { Prisma, User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface TelegramFrom {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  language_code?: string;
}

export type AttachPhoneResult =
  | { ok: true; user: User; claimed: number; merged: boolean }
  | { ok: false; reason: 'PHONE_TAKEN' | 'BOTH_BARBERS' };

export type LinkTelegramResult = { ok: true; user: User; merged: boolean } | { ok: false; reason: 'TELEGRAM_TAKEN' | 'BOTH_BARBERS' };

const displayName = (f: TelegramFrom) => [f.first_name, f.last_name].filter(Boolean).join(' ') || f.username || 'Foydalanuvchi';
/** Name given to accounts created by SMS sign-in until the user types theirs. */
export const PLACEHOLDER_NAME = 'Mijoz';

type UserWithBarber = Prisma.UserGetPayload<{ include: { barber: true } }>;

/**
 * One person, one account. The app account (phone verified by SMS) is the main identity;
 * Telegram is attached to it for notifications. Accounts are joined on a verified phone or
 * on an explicit link the signed-in user opens in Telegram.
 */
@Injectable()
export class AccountsService {
  private readonly log = new Logger(AccountsService.name);

  constructor(private readonly prisma: PrismaService) {}

  async findOrCreateByTelegram(from: TelegramFrom): Promise<User> {
    const telegramId = BigInt(from.id);
    return (
      (await this.prisma.user.findUnique({ where: { telegramId } })) ??
      (await this.prisma.user.create({
        data: { telegramId, name: displayName(from), locale: normLocale(from.language_code) },
      }))
    );
  }

  /** Sign-in by a verified phone (SMS code). `created` tells the app to run onboarding. */
  async findOrCreateByPhone(phone: string): Promise<{ user: User; created: boolean }> {
    const existing = await this.prisma.user.findUnique({ where: { phone } });
    const user = existing
      ? await this.prisma.user.update({ where: { id: existing.id }, data: { phoneVerifiedAt: new Date() } })
      : await this.prisma.user.create({ data: { phone, phoneVerifiedAt: new Date(), name: PLACEHOLDER_NAME } });
    await this.claimCustomers(user.id, phone);
    return { user, created: !existing || existing.name === PLACEHOLDER_NAME };
  }

  /** Customer cards barbers created with this phone become this user's history. */
  async claimCustomers(userId: string, phone: string): Promise<number> {
    const r = await this.prisma.customer.updateMany({ where: { phone, userId: null }, data: { userId, claimedAt: new Date() } });
    return r.count;
  }

  /**
   * Moves everything a Telegram-only account owns into `to` and deletes it, then gives `to`
   * the Telegram id. Used when someone used the bot before signing in to the app.
   */
  private async mergeInto(from: UserWithBarber, to: UserWithBarber, telegramId: bigint): Promise<User> {
    const user = await this.prisma.$transaction(async (tx) => {
      await tx.customer.updateMany({ where: { userId: from.id }, data: { userId: to.id } });
      await tx.waitlistEntry.updateMany({ where: { userId: from.id }, data: { userId: to.id } });
      await tx.review.updateMany({ where: { authorId: from.id }, data: { authorId: to.id } });
      await tx.booking.updateMany({ where: { createdById: from.id }, data: { createdById: to.id } });
      await tx.session.updateMany({ where: { userId: from.id }, data: { userId: to.id } });
      await tx.payment.updateMany({ where: { createdById: from.id }, data: { createdById: to.id } });
      await tx.shop.updateMany({ where: { ownerId: from.id }, data: { ownerId: to.id } });
      let role = to.role;
      if (from.barber) {
        await tx.barber.update({ where: { id: from.barber.id }, data: { userId: to.id } });
        if (role === 'CLIENT') role = 'BARBER';
      }
      await tx.user.update({ where: { id: from.id }, data: { telegramId: null } });
      await tx.telegramLink.deleteMany({ where: { userId: from.id } });
      await tx.user.delete({ where: { id: from.id } });
      return tx.user.update({
        where: { id: to.id },
        data: { telegramId, role, ...(to.name === PLACEHOLDER_NAME ? { name: from.name } : {}) },
      });
    });
    this.log.log(`merged telegram user ${from.id} into ${to.id}`);
    return user;
  }

  /** The signed-in app user opened their link in Telegram. */
  async linkTelegram(userId: string, from: TelegramFrom): Promise<LinkTelegramResult> {
    const telegramId = BigInt(from.id);
    const target = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { barber: true } });
    const holder = await this.prisma.user.findUnique({ where: { telegramId }, include: { barber: true } });
    if (holder?.id === target.id) return { ok: true, user: target, merged: false };
    if (holder) {
      // A Telegram account with its own verified phone is a different person's app account.
      if (holder.phone && holder.phone !== target.phone) return { ok: false, reason: 'TELEGRAM_TAKEN' };
      if (holder.barber && target.barber) return { ok: false, reason: 'BOTH_BARBERS' };
      return { ok: true, user: await this.mergeInto(holder, target, telegramId), merged: true };
    }
    return { ok: true, user: await this.prisma.user.update({ where: { id: target.id }, data: { telegramId } }), merged: false };
  }

  async unlinkTelegram(userId: string): Promise<void> {
    await this.prisma.user.update({ where: { id: userId }, data: { telegramId: null } });
  }

  /**
   * The Telegram user shared their own contact in the bot:
   * - an app account has this phone and no Telegram yet: link it (merging a bot-only account);
   * - nobody has it: put it on the Telegram account;
   * - another Telegram account has it: refuse.
   */
  async attachPhoneFromTelegram(from: TelegramFrom, phone: string): Promise<AttachPhoneResult> {
    const telegramId = BigInt(from.id);
    const tgUser = await this.prisma.user.findUnique({ where: { telegramId }, include: { barber: true } });
    const owner = await this.prisma.user.findUnique({ where: { phone }, include: { barber: true } });

    if (!owner || owner.id === tgUser?.id) {
      const user = tgUser
        ? await this.prisma.user.update({ where: { id: tgUser.id }, data: { phone, phoneVerifiedAt: new Date() } })
        : await this.prisma.user.create({ data: { telegramId, name: displayName(from), phone, phoneVerifiedAt: new Date(), locale: normLocale(from.language_code) } });
      return { ok: true, user, claimed: await this.claimCustomers(user.id, phone), merged: false };
    }
    if (owner.telegramId && owner.telegramId !== telegramId) return { ok: false, reason: 'PHONE_TAKEN' };
    if (!tgUser) {
      const user = await this.prisma.user.update({ where: { id: owner.id }, data: { telegramId, phoneVerifiedAt: new Date() } });
      return { ok: true, user, claimed: await this.claimCustomers(user.id, phone), merged: false };
    }
    if (tgUser.barber && owner.barber) return { ok: false, reason: 'BOTH_BARBERS' };
    const user = await this.mergeInto(tgUser, owner, telegramId);
    return { ok: true, user, claimed: await this.claimCustomers(user.id, phone), merged: true };
  }
}
