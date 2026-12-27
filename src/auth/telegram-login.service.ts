import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { TelegramFrom } from './accounts.service';

export const LOGIN_START_PREFIX = 'login_';
const TTL_MS = 10 * 60_000;
const MAX_CODES = 3;
const MAX_ATTEMPTS = 5;
const ID_RE = /^[A-Za-z0-9_-]{24}$/;

export type IssueResult = { ok: true; code: string } | { ok: false; reason: 'EXPIRED' | 'OTHER_ACCOUNT' | 'LIMIT' };

/**
 * Sign-in through the Telegram bot: free, unlike SMS.
 * 1. The app asks for a login and opens t.me/<bot>?start=login_<id>.
 * 2. The user taps Start; the bot sends that Telegram user a 6-digit code.
 * 3. The user types the code into the app, which exchanges <id> + code for a session.
 * The code goes only to the Telegram account that opened the link, so a link someone else
 * made and sent you cannot sign them into your account: they would also need your code.
 */
@Injectable()
export class TelegramLoginService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  private hash(id: string, code: string) {
    return createHmac('sha256', this.config.getOrThrow<string>('JWT_SECRET')).update(`tglogin:${id}:${code}`).digest('hex');
  }

  async start() {
    const bot = this.config.get<string>('TELEGRAM_BOT_USERNAME');
    if (!bot) throw new ServiceUnavailableException('Telegram bot sozlanmagan (TELEGRAM_BOT_USERNAME)');
    const id = randomBytes(18).toString('base64url');
    const expiresAt = new Date(Date.now() + TTL_MS);
    await this.prisma.telegramLogin.create({ data: { id, expiresAt } });
    return { id, url: `https://t.me/${bot}?start=${LOGIN_START_PREFIX}${id}`, expiresAt };
  }

  /** Bot side, on /start login_<id>: a fresh code for this Telegram user. */
  async issueCode(id: string, from: TelegramFrom): Promise<IssueResult> {
    if (!ID_RE.test(id)) return { ok: false, reason: 'EXPIRED' };
    const row = await this.prisma.telegramLogin.findUnique({ where: { id } });
    if (!row || row.usedAt || row.expiresAt <= new Date()) return { ok: false, reason: 'EXPIRED' };
    if (row.telegramId != null && row.telegramId !== BigInt(from.id)) return { ok: false, reason: 'OTHER_ACCOUNT' };
    if (row.codesSent >= MAX_CODES) return { ok: false, reason: 'LIMIT' };
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const claimed = await this.prisma.telegramLogin.updateMany({
      where: { id, usedAt: null, codesSent: row.codesSent, OR: [{ telegramId: null }, { telegramId: BigInt(from.id) }] },
      data: { telegramId: BigInt(from.id), from: from as unknown as Prisma.InputJsonValue, codeHash: this.hash(id, code), codesSent: { increment: 1 }, attempts: 0 },
    });
    return claimed.count === 1 ? { ok: true, code } : { ok: false, reason: 'OTHER_ACCOUNT' };
  }

  /** App side: the code from the bot. Returns the Telegram user to sign in. */
  async verify(id: string, code: string): Promise<TelegramFrom> {
    const bad = () => new BadRequestException({ code: 'TG_LOGIN_INVALID', message: "Kod noto'g'ri yoki muddati o'tgan. Botdagi oxirgi kodni kiriting." });
    if (!ID_RE.test(id) || !/^\d{6}$/.test(code)) throw bad();
    const row = await this.prisma.telegramLogin.findUnique({ where: { id } });
    if (!row || row.usedAt || row.expiresAt <= new Date() || !row.codeHash || !row.from) throw bad();
    const counted = await this.prisma.telegramLogin.updateMany({ where: { id, attempts: { lt: MAX_ATTEMPTS } }, data: { attempts: { increment: 1 } } });
    if (counted.count !== 1) throw new BadRequestException({ code: 'TG_LOGIN_LOCKED', message: "Urinishlar ko'p bo'ldi. Botdan yangi kod oling." });
    const a = Buffer.from(this.hash(id, code));
    const b = Buffer.from(row.codeHash);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw bad();
    const used = await this.prisma.telegramLogin.updateMany({ where: { id, usedAt: null, codeHash: row.codeHash }, data: { usedAt: new Date() } });
    if (used.count !== 1) throw bad();
    return row.from as unknown as TelegramFrom;
  }
}
