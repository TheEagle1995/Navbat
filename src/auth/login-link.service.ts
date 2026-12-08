import { Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { User } from '@prisma/client';
import { timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AccountsService, TelegramFrom } from './accounts.service';
import { newSecret, SessionResult, SessionsService, sha256 } from './sessions.service';

const TTL_MS = 10 * 60_000;
export const LOGIN_START_PREFIX = 'login_';

export type PollResult = { status: 'pending' } | { status: 'expired' } | ({ status: 'approved' } & SessionResult);

/**
 * Sign in with Telegram from the Android app (or any browser):
 * 1. the app asks for a request and gets { requestId, secret, url };
 * 2. it opens url = t.me/<bot>?start=login_<requestId>; the user taps Start;
 * 3. the bot approves the request for that Telegram account;
 * 4. the app polls with its secret and receives a session once.
 * The secret never leaves the app, so a leaked link cannot be used to take the session.
 */
@Injectable()
export class LoginLinkService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly accounts: AccountsService,
    private readonly sessions: SessionsService,
  ) {}

  async create() {
    const bot = this.config.get<string>('TELEGRAM_BOT_USERNAME');
    if (!bot) throw new ServiceUnavailableException('Telegram orqali kirish sozlanmagan (TELEGRAM_BOT_USERNAME)');
    const secret = newSecret();
    const row = await this.prisma.loginRequest.create({ data: { status: 'PENDING', secretHash: sha256(secret), expiresAt: new Date(Date.now() + TTL_MS) } });
    return { requestId: row.id, secret, url: `https://t.me/${bot}?start=${LOGIN_START_PREFIX}${row.id}`, expiresAt: row.expiresAt };
  }

  /** Called by the bot on /start login_<id>. Returns the user, or null if the link is unknown or stale. */
  async approve(requestId: string, from: TelegramFrom): Promise<User | null> {
    if (!/^[0-9a-f-]{36}$/i.test(requestId)) return null;
    const user = await this.accounts.findOrCreateByTelegram(from);
    const res = await this.prisma.loginRequest.updateMany({
      where: { id: requestId, status: 'PENDING', expiresAt: { gt: new Date() } },
      data: { status: 'APPROVED', userId: user.id, approvedAt: new Date() },
    });
    return res.count === 1 ? user : null;
  }

  async poll(requestId: string, secret: string, userAgent?: string): Promise<PollResult> {
    const row = await this.prisma.loginRequest.findUnique({ where: { id: requestId } });
    if (!row) throw new NotFoundException('Topilmadi');
    const a = Buffer.from(row.secretHash, 'hex');
    const b = Buffer.from(sha256(secret), 'hex');
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new NotFoundException('Topilmadi');
    if (row.status === 'PENDING') return row.expiresAt > new Date() ? { status: 'pending' } : { status: 'expired' };
    if (row.status === 'CONSUMED' || !row.userId) return { status: 'expired' };
    const taken = await this.prisma.loginRequest.updateMany({ where: { id: row.id, status: 'APPROVED' }, data: { status: 'CONSUMED' } });
    if (taken.count !== 1) return { status: 'expired' };
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: row.userId } });
    return { status: 'approved', ...(await this.sessions.issue(user, userAgent)) };
  }
}
