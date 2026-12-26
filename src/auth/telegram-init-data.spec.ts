import { describe, expect, it } from 'vitest';
import { signInitData, verifyInitData } from './telegram-init-data';

const TOKEN = '123456:test-token';
const now = Date.UTC(2026, 10, 10, 12, 0, 0);
const fields = (authDate = Math.floor(now / 1000)) => ({
  auth_date: String(authDate),
  query_id: 'AAH',
  user: JSON.stringify({ id: 42, first_name: 'Aziz', language_code: 'uz' }),
});

describe('verifyInitData', () => {
  it('accepts correctly signed data', () => {
    const r = verifyInitData(signInitData(fields(), TOKEN), TOKEN, { nowMs: now });
    expect(r.user.id).toBe(42);
  });

  it('rejects a tampered payload', () => {
    const signed = signInitData(fields(), TOKEN);
    const tampered = signed.replace('Aziz', 'Evil');
    expect(() => verifyInitData(tampered, TOKEN, { nowMs: now })).toThrow(/signature/);
  });

  it('rejects data signed with another bot token', () => {
    expect(() => verifyInitData(signInitData(fields(), 'other:token'), TOKEN, { nowMs: now })).toThrow(/signature/);
  });

  it('rejects expired data', () => {
    const old = signInitData(fields(Math.floor(now / 1000) - 3 * 24 * 3600), TOKEN);
    expect(() => verifyInitData(old, TOKEN, { nowMs: now })).toThrow(/expired/);
  });

  it('rejects data dated in the future', () => {
    const ahead = signInitData(fields(Math.floor(now / 1000) + 3600), TOKEN);
    expect(() => verifyInitData(ahead, TOKEN, { nowMs: now })).toThrow(/expired/);
  });

  it('rejects missing hash', () => {
    expect(() => verifyInitData('auth_date=1&user=%7B%7D', TOKEN, { nowMs: now })).toThrow(/hash/);
  });
});
