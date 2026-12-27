import { JwtService } from '@nestjs/jwt';
import { describe, expect, it, vi } from 'vitest';
import { fakePrisma } from '../test/fake-prisma';
import { AccountsService } from './accounts.service';
import { TelegramLinkService } from './telegram-link.service';
import { OtpService } from './otp.service';
import { SessionsService } from './sessions.service';

const cfgMap: Record<string, string> = { JWT_SECRET: 'x'.repeat(40), TELEGRAM_BOT_USERNAME: 'navbat_bot', NODE_ENV: 'test' };
const config = { get: (k: string) => cfgMap[k], getOrThrow: (k: string) => cfgMap[k] };
const jwt = new JwtService({ secret: cfgMap.JWT_SECRET, signOptions: { expiresIn: '1h' } });
const user = { id: 'u1', name: 'Ali', role: 'CLIENT', phone: '+998901112233', phoneVerifiedAt: new Date(), telegramId: null };

function sessions() {
  const prisma = fakePrisma('session', 'user');
  prisma.user.rows.push({ ...user });
  return { prisma, svc: new SessionsService(prisma as never, jwt, config as never) };
}

describe('SessionsService', () => {
  it('issues an access token and a stored-as-hash refresh token', async () => {
    const { prisma, svc } = sessions();
    const r = await svc.issue(user as never);
    expect((await jwt.verifyAsync(r.token)).sub).toBe('u1');
    expect(prisma.session.rows[0].tokenHash).not.toBe(r.refreshToken);
    expect(String(prisma.session.rows[0].tokenHash)).toHaveLength(64);
  });

  it('rotates on refresh and revokes everything when an old token is replayed', async () => {
    const { prisma, svc } = sessions();
    // refresh() loads the user through the session relation
    const r1 = await svc.issue(user as never);
    (prisma.session.rows[0] as Record<string, unknown>).user = user;
    const r2 = await svc.refresh(r1.refreshToken);
    expect(r2.refreshToken).not.toBe(r1.refreshToken);
    (prisma.session.rows[1] as Record<string, unknown>).user = user;
    await expect(svc.refresh(r1.refreshToken)).rejects.toThrow();
    expect(prisma.session.rows.every((s) => s.revokedAt)).toBe(true);
    await expect(svc.refresh(r2.refreshToken)).rejects.toThrow();
  });

  it('logout revokes the session', async () => {
    const { prisma, svc } = sessions();
    const r = await svc.issue(user as never);
    (prisma.session.rows[0] as Record<string, unknown>).user = user;
    await svc.revoke(r.refreshToken);
    await expect(svc.refresh(r.refreshToken)).rejects.toThrow();
  });
});

describe('OtpService', () => {
  function otp(smsFails = false) {
    const prisma = fakePrisma('otpCode');
    let sent = '';
    const sms = {
      enabled: () => true,
      send: vi.fn(async (_phone: string, text: string) => {
        sent = text.match(/\d{6}/)![0];
        if (smsFails) throw new Error('no sms');
      }),
    };
    return { prisma, svc: new OtpService(prisma as never, sms as never, config as never), code: () => sent, sms };
  }

  it('sends a code, verifies it once, and rejects reuse', async () => {
    const t = otp();
    await t.svc.send('90 111 22 33');
    expect(await t.svc.verify('+998901112233', t.code())).toBe('+998901112233');
    await expect(t.svc.verify('+998901112233', t.code())).rejects.toThrow();
  });

  it('limits resends to one a minute and wrong attempts to five', async () => {
    const t = otp();
    await t.svc.send('+998901112233');
    await expect(t.svc.send('+998901112233')).rejects.toMatchObject({ status: 429 });
    const good = t.code();
    const bad = good === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) await expect(t.svc.verify('+998901112233', bad)).rejects.toThrow();
    await expect(t.svc.verify('+998901112233', good)).rejects.toThrow(); // locked after 5 tries
  });

  it('fails loudly when SMS cannot be sent outside dev mode', async () => {
    const t = otp(true);
    await expect(t.svc.send('+998901112233')).rejects.toMatchObject({ status: 503 });
  });
});

describe('TelegramLinkService + AccountsService', () => {
  const uuid = '0f8fad5b-d9cb-469f-a165-70867728950e';
  function setup() {
    const prisma = fakePrisma('telegramLink', 'user', 'session', 'customer', 'waitlistEntry', 'review', 'booking', 'payment', 'shop', 'barber');
    const accounts = new AccountsService(prisma as never);
    const svc = new TelegramLinkService(prisma as never, config as never, accounts);
    return { prisma, accounts, svc };
  }

  it('SMS sign-in creates the account once and flags it as new until a name is set', async () => {
    const t = setup();
    const a = await t.accounts.findOrCreateByPhone('+998901112233');
    expect(a.created).toBe(true);
    (t.prisma.user.rows[0] as { name: string }).name = 'Ali';
    const b = await t.accounts.findOrCreateByPhone('+998901112233');
    expect(b.created).toBe(false);
    expect(b.user.id).toBe(a.user.id);
  });

  it('a link puts the Telegram id on the app account, once', async () => {
    const t = setup();
    t.prisma.user.rows.push({ id: 'app-user', name: 'Ali', phone: '+998901112233', telegramId: null, role: 'CLIENT' });
    const link = await t.svc.create('app-user');
    expect(link.url).toMatch(/^https:\/\/t\.me\/navbat_bot\?start=link_/);
    t.prisma.telegramLink.rows[0].id = uuid;
    const r = await t.svc.consume(uuid, { id: 42, first_name: 'Ali' });
    expect(r).toMatchObject({ ok: true, merged: false });
    expect(t.prisma.user.rows[0].telegramId).toBe(42n);
    expect(await t.svc.consume(uuid, { id: 42 })).toBeNull();
  });

  it('merges a bot-only account into the app account', async () => {
    const t = setup();
    t.prisma.user.rows.push({ id: 'app-user', name: 'Ali', phone: '+998901112233', telegramId: null, role: 'CLIENT' });
    t.prisma.user.rows.push({ id: 'bot-user', name: 'Ali TG', phone: null, telegramId: 42n, role: 'CLIENT' });
    t.prisma.waitlistEntry.rows.push({ id: 'w1', userId: 'bot-user' });
    const r = await t.accounts.linkTelegram('app-user', { id: 42 });
    expect(r).toMatchObject({ ok: true, merged: true });
    expect(t.prisma.user.rows.map((u) => u.id)).toEqual(['app-user']);
    expect(t.prisma.waitlistEntry.rows[0].userId).toBe('app-user');
  });

  it("refuses a Telegram account that belongs to another phone's app account", async () => {
    const t = setup();
    t.prisma.user.rows.push({ id: 'app-user', name: 'Ali', phone: '+998901112233', telegramId: null, role: 'CLIENT' });
    t.prisma.user.rows.push({ id: 'other', name: 'Vali', phone: '+998907777777', telegramId: 42n, role: 'CLIENT' });
    expect(await t.accounts.linkTelegram('app-user', { id: 42 })).toEqual({ ok: false, reason: 'TELEGRAM_TAKEN' });
  });
});

describe('AuthService register / login purpose', () => {
  async function setup() {
    const { AuthService } = await import('./auth.module');
    const prisma = fakePrisma('user', 'session', 'customer');
    const accounts = new AccountsService(prisma as never);
    const auth = new AuthService(prisma as never, config as never, new SessionsService(prisma as never, jwt, config as never), accounts);
    return { prisma, auth };
  }

  it('login for an unknown number and register for a known one are refused before any SMS', async () => {
    const t = await setup();
    await expect(t.auth.checkPurpose('+998901112233', 'login')).rejects.toMatchObject({ status: 404 });
    await t.auth.checkPurpose('+998901112233', 'register');
    t.prisma.user.rows.push({ id: 'u1', name: 'Ali', phone: '+998901112233' });
    await t.auth.checkPurpose('+998901112233', 'login');
    await expect(t.auth.checkPurpose('+998901112233', 'register')).rejects.toMatchObject({ status: 409 });
  });

  it('registration puts the name on the new account, so no onboarding is needed', async () => {
    const t = await setup();
    const r = await t.auth.loginWithPhone('+998905556677', undefined, 'Vali Aliyev');
    expect(r.isNew).toBe(false);
    expect(r.user.name).toBe('Vali Aliyev');
  });
});
