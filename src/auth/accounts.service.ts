import { Injectable, Logger } from '@nestjs/common';
import { User } from '@prisma/client';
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

const displayName = (f: TelegramFrom) => [f.first_name, f.last_name].filter(Boolean).join(' ') || f.username || 'Foydalanuvchi';

/**
 * One person, one account, whichever way they first signed in (Telegram, SMS code or a barber
 * typing their phone into a booking). Accounts are joined on a verified phone number.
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
        data: { telegramId, name: displayName(from), locale: from.language_code === 'ru' ? 'ru' : 'uz' },
      }))
    );
  }

  /** Sign-in by a verified phone (SMS code). */
  async findOrCreateByPhone(phone: string): Promise<User> {
    const user = await this.prisma.user.upsert({
      where: { phone },
      update: { phoneVerifiedAt: new Date() },
      create: { phone, phoneVerifiedAt: new Date(), name: 'Mijoz' },
    });
    await this.claimCustomers(user.id, phone);
    return user;
  }

  /** Customer cards barbers created with this phone become this user's history. */
  async claimCustomers(userId: string, phone: string): Promise<number> {
    const r = await this.prisma.customer.updateMany({ where: { phone, userId: null }, data: { userId, claimedAt: new Date() } });
    return r.count;
  }

  /**
   * The Telegram user shared their own contact. Three cases:
   * - nobody has this phone: put it on the Telegram account;
   * - a phone-only account has it (SMS sign-in earlier): move the Telegram account's data into
   *   that account and give it the Telegram id, so both ways lead to the same person;
   * - another Telegram account has it: refuse (it is someone else's number, or support's job).
   */
  async attachPhoneFromTelegram(from: TelegramFrom, phone: string): Promise<AttachPhoneResult> {
    const telegramId = BigInt(from.id);
    const tgUser = await this.prisma.user.findUnique({ where: { telegramId }, include: { barber: true } });
    const owner = await this.prisma.user.findUnique({ where: { phone }, include: { barber: true } });

    if (!owner || owner.id === tgUser?.id) {
      const user = tgUser
        ? await this.prisma.user.update({ where: { id: tgUser.id }, data: { phone, phoneVerifiedAt: new Date() } })
        : await this.prisma.user.create({ data: { telegramId, name: displayName(from), phone, phoneVerifiedAt: new Date(), locale: from.language_code === 'ru' ? 'ru' : 'uz' } });
      return { ok: true, user, claimed: await this.claimCustomers(user.id, phone), merged: false };
    }
    if (owner.telegramId && owner.telegramId !== telegramId) return { ok: false, reason: 'PHONE_TAKEN' };
    if (!tgUser) {
      const user = await this.prisma.user.update({ where: { id: owner.id }, data: { telegramId, phoneVerifiedAt: new Date() } });
      return { ok: true, user, claimed: await this.claimCustomers(user.id, phone), merged: false };
    }
    if (tgUser.barber && owner.barber) return { ok: false, reason: 'BOTH_BARBERS' };

    const from_ = tgUser.id;
    const to = owner.id;
    const user = await this.prisma.$transaction(async (tx) => {
      await tx.customer.updateMany({ where: { userId: from_ }, data: { userId: to } });
      await tx.waitlistEntry.updateMany({ where: { userId: from_ }, data: { userId: to } });
      await tx.review.updateMany({ where: { authorId: from_ }, data: { authorId: to } });
      await tx.booking.updateMany({ where: { createdById: from_ }, data: { createdById: to } });
      await tx.session.updateMany({ where: { userId: from_ }, data: { userId: to } });
      await tx.loginRequest.updateMany({ where: { userId: from_ }, data: { userId: to } });
      await tx.payment.updateMany({ where: { createdById: from_ }, data: { createdById: to } });
      await tx.shop.updateMany({ where: { ownerId: from_ }, data: { ownerId: to } });
      let role = owner.role;
      if (tgUser.barber) {
        await tx.barber.update({ where: { id: tgUser.barber.id }, data: { userId: to } });
        if (role === 'CLIENT') role = 'BARBER';
      }
      await tx.user.update({ where: { id: from_ }, data: { telegramId: null } });
      await tx.user.delete({ where: { id: from_ } });
      return tx.user.update({
        where: { id: to },
        data: { telegramId, role, phoneVerifiedAt: new Date(), ...(owner.name === 'Mijoz' ? { name: tgUser.name } : {}) },
      });
    });
    this.log.log(`merged telegram user ${from_} into ${to}`);
    return { ok: true, user, claimed: await this.claimCustomers(user.id, phone), merged: true };
  }
}
