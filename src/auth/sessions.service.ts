import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { User } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
/** 256-bit, URL-safe. */
export const newSecret = () => randomBytes(32).toString('base64url');

export interface SessionResult {
  token: string;
  refreshToken: string;
  user: { id: string; name: string; role: User['role']; phone: string | null; phoneVerified: boolean };
}

/**
 * Short-lived access JWT (default 1h) + long-lived opaque refresh token (default 60 days).
 * Refresh tokens rotate on every use. Presenting a token that was already rotated means it
 * leaked or was replayed, so every session of that user is revoked.
 */
@Injectable()
export class SessionsService {
  private readonly log = new Logger(SessionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  private refreshTtlMs() {
    const days = Number(this.config.get('REFRESH_TTL_DAYS') ?? 60);
    return (Number.isFinite(days) && days > 0 ? days : 60) * 864e5;
  }

  private async access(user: User) {
    return this.jwt.signAsync({ sub: user.id, role: user.role });
  }

  private publicUser(user: User): SessionResult['user'] {
    return { id: user.id, name: user.name, role: user.role, phone: user.phone, phoneVerified: !!user.phoneVerifiedAt };
  }

  async issue(user: User, userAgent?: string): Promise<SessionResult> {
    const refreshToken = newSecret();
    await this.prisma.session.create({
      data: {
        userId: user.id,
        tokenHash: sha256(refreshToken),
        expiresAt: new Date(Date.now() + this.refreshTtlMs()),
        userAgent: userAgent?.slice(0, 200) ?? null,
      },
    });
    return { token: await this.access(user), refreshToken, user: this.publicUser(user) };
  }

  async refresh(refreshToken: string, userAgent?: string): Promise<SessionResult> {
    const s = await this.prisma.session.findUnique({ where: { tokenHash: sha256(refreshToken) }, include: { user: true } });
    if (!s) throw new UnauthorizedException({ code: 'SESSION_INVALID', message: 'Sessiya topilmadi. Qayta kiring.' });
    if (s.revokedAt) {
      if (s.replacedById) {
        this.log.warn(`refresh token reuse for user ${s.userId}: revoking all sessions`);
        await this.prisma.session.updateMany({ where: { userId: s.userId, revokedAt: null }, data: { revokedAt: new Date() } });
      }
      throw new UnauthorizedException({ code: 'SESSION_INVALID', message: 'Sessiya tugagan. Qayta kiring.' });
    }
    if (s.expiresAt <= new Date()) throw new UnauthorizedException({ code: 'SESSION_INVALID', message: 'Sessiya muddati tugagan. Qayta kiring.' });

    const next = newSecret();
    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.session.create({
        data: { userId: s.userId, tokenHash: sha256(next), expiresAt: new Date(Date.now() + this.refreshTtlMs()), userAgent: userAgent?.slice(0, 200) ?? s.userAgent },
      });
      // Conditional update: two parallel refreshes with the same token cannot both win.
      const res = await tx.session.updateMany({ where: { id: s.id, revokedAt: null }, data: { revokedAt: new Date(), replacedById: row.id, lastUsedAt: new Date() } });
      if (res.count !== 1) throw new UnauthorizedException({ code: 'SESSION_INVALID', message: 'Sessiya yangilangan. Qayta urinib ko\'ring.' });
      return row;
    });
    void created;
    return { token: await this.access(s.user), refreshToken: next, user: this.publicUser(s.user) };
  }

  async revoke(refreshToken: string): Promise<void> {
    await this.prisma.session.updateMany({ where: { tokenHash: sha256(refreshToken), revokedAt: null }, data: { revokedAt: new Date() } });
  }

  async revokeAll(userId: string): Promise<void> {
    await this.prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  }
}
