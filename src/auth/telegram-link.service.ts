import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { AccountsService, LinkTelegramResult, TelegramFrom } from './accounts.service';

const TTL_MS = 15 * 60_000;
export const LINK_START_PREFIX = 'link_';

/**
 * Telegram is a notification channel for the app account, not a way to sign in:
 * 1. the signed-in app asks for a link and opens t.me/<bot>?start=link_<id>;
 * 2. the user taps Start, sees which account it is and taps "Ulash"; the bot attaches it;
 * 3. the app re-reads /me when it comes back to the foreground.
 * Links are single-use and short-lived; the id is a random UUID.
 */
@Injectable()
export class TelegramLinkService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly accounts: AccountsService,
  ) {}

  async create(userId: string) {
    const bot = this.config.get<string>('TELEGRAM_BOT_USERNAME');
    if (!bot) throw new ServiceUnavailableException('Telegram bot sozlanmagan (TELEGRAM_BOT_USERNAME)');
    const row = await this.prisma.telegramLink.create({ data: { userId, expiresAt: new Date(Date.now() + TTL_MS) } });
    return { url: `https://t.me/${bot}?start=${LINK_START_PREFIX}${row.id}`, expiresAt: row.expiresAt };
  }

  /** Who the link would attach to (shown in the bot before confirming). null: unknown, used or expired. */
  async peek(linkId: string): Promise<{ name: string; phone: string | null } | null> {
    if (!/^[0-9a-f-]{36}$/i.test(linkId)) return null;
    const row = await this.prisma.telegramLink.findUnique({ where: { id: linkId }, include: { user: { select: { name: true, phone: true } } } });
    if (!row || row.usedAt || row.expiresAt <= new Date()) return null;
    return { name: row.user.name, phone: row.user.phone };
  }

  /** Called by the bot when the user confirms the link. null: the link is unknown, used or expired. */
  async consume(linkId: string, from: TelegramFrom): Promise<LinkTelegramResult | null> {
    if (!/^[0-9a-f-]{36}$/i.test(linkId)) return null;
    const row = await this.prisma.telegramLink.findUnique({ where: { id: linkId } });
    if (!row || row.usedAt || row.expiresAt <= new Date()) return null;
    const taken = await this.prisma.telegramLink.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
    if (taken.count !== 1) return null;
    return this.accounts.linkTelegram(row.userId, from);
  }
}
