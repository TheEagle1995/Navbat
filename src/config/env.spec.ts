import { describe, expect, it } from 'vitest';
import { trustProxy, validateEnv, weakSecret } from './env';

const ok = { DATABASE_URL: 'x', REDIS_URL: 'redis://r', TELEGRAM_BOT_TOKEN: '1:a', JWT_SECRET: 'Qx7pL2vR9mZ4kT8wB3nY6cF1hJ5dG0sA', TELEGRAM_WEBHOOK_SECRET: 'w'.repeat(20) };

describe('validateEnv', () => {
  it('refuses the example JWT secret in production', () => {
    expect(() => validateEnv({ ...ok, NODE_ENV: 'production', JWT_SECRET: 'change-me-to-a-random-string-of-at-least-32-chars' })).toThrow(/placeholder/);
    expect(() => validateEnv({ ...ok, NODE_ENV: 'production', JWT_SECRET: 'a'.repeat(40) })).toThrow(/placeholder/);
    expect(validateEnv({ ...ok, NODE_ENV: 'production' })).toBeTruthy();
  });
  it('refuses dev login in production', () => {
    expect(() => validateEnv({ ...ok, NODE_ENV: 'production', AUTH_DEV_ENABLED: 'true' })).toThrow(/AUTH_DEV_ENABLED/);
  });
  it('detects weak secrets', () => {
    expect(weakSecret('my-super-secret-key-for-jwt-tokens-1234')).toBe(true);
    expect(weakSecret('Qx7pL2vR9mZ4kT8wB3nY6cF1hJ5dG0sA')).toBe(false);
  });
});

describe('trustProxy', () => {
  it('is off unless a hop count is given', () => {
    expect(trustProxy(undefined)).toBe(false);
    expect(trustProxy('false')).toBe(false);
    expect(trustProxy('true')).toBe(false);
    expect(trustProxy('1')).toBe(1);
  });
});
