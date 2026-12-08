import { JwtService } from '@nestjs/jwt';
import { describe, expect, it, vi } from 'vitest';
import { fakePrisma } from '../test/fake-prisma';
import { AccountsService } from './accounts.service';
import { LoginLinkService } from './login-link.service';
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

describe('LoginLinkService', () => {
  it('bot approval + app poll with the secret yields one session', async () => {
    const prisma = fakePrisma('loginRequest', 'user', 'session');
    const accounts = new AccountsService(prisma as never);
    const svc = new LoginLinkService(prisma as never, config as never, accounts, new SessionsService(prisma as never, jwt, config as never));
    const req = await svc.create();
    expect(req.url).toBe(`https://t.me/navbat_bot?start=login_${req.requestId}`);
    expect(await svc.poll(req.requestId, req.secret)).toEqual({ status: 'pending' });
    await expect(svc.poll(req.requestId, 'wrong-secret-wrong-secret')).rejects.toThrow();

    // ids from the fake store are not UUID-shaped; approve validates shape, so mimic a uuid id
    const uuid = '0f8fad5b-d9cb-469f-a165-70867728950e';
    prisma.loginRequest.rows[0].id = uuid;
    const u = await svc.approve(uuid, { id: 42, first_name: 'Ali' });
    expect(u?.name).toBe('Ali');
    const got = await svc.poll(uuid, req.secret);
    expect(got.status).toBe('approved');
    expect(await svc.poll(uuid, req.secret)).toEqual({ status: 'expired' });
    expect(await svc.approve(uuid, { id: 42 })).toBeNull();
  });
});
