import { createHmac, timingSafeEqual } from 'crypto';
import { UnauthorizedException } from '@nestjs/common';

export interface TelegramUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  language_code?: string;
}

/**
 * Verifies Telegram Mini App initData as described in the Telegram docs:
 * secret = HMAC_SHA256(key="WebAppData", botToken); hash = HMAC_SHA256(key=secret, dataCheckString).
 */
export function verifyInitData(
  initData: string,
  botToken: string,
  opts: { maxAgeSec?: number; nowMs?: number } = {},
): { user: TelegramUser; authDate: number } {
  const maxAgeSec = opts.maxAgeSec ?? 24 * 60 * 60;
  const nowMs = opts.nowMs ?? Date.now();
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) throw new UnauthorizedException('initData hash is missing');
  params.delete('hash');

  const dataCheckString = [...params.entries()]
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = createHmac('sha256', secret).update(dataCheckString).digest();
  const given = Buffer.from(hash, 'hex');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new UnauthorizedException('initData signature is invalid');
  }

  const authDate = Number(params.get('auth_date'));
  const age = nowMs / 1000 - authDate;
  if (!Number.isFinite(authDate) || age > maxAgeSec || age < -300) {
    throw new UnauthorizedException('initData has expired');
  }
  const rawUser = params.get('user');
  if (!rawUser) throw new UnauthorizedException('initData has no user');
  let user: TelegramUser;
  try {
    user = JSON.parse(rawUser) as TelegramUser;
  } catch {
    throw new UnauthorizedException('initData user is malformed');
  }
  if (!user || typeof user.id !== 'number') throw new UnauthorizedException('initData user is malformed');
  return { user, authDate };
}

/** Test/dev helper: builds a correctly signed initData string. */
export function signInitData(fields: Record<string, string>, botToken: string): string {
  const dataCheckString = Object.entries(fields)
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = createHmac('sha256', secret).update(dataCheckString).digest('hex');
  return new URLSearchParams({ ...fields, hash }).toString();
}
