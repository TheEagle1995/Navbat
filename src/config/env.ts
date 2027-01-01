export function validateEnv(env: Record<string, unknown>): Record<string, unknown> {
  const required = ['DATABASE_URL', 'JWT_SECRET'];
  const missing = required.filter((k) => !env[k]);
  if (missing.length) throw new Error(`Missing environment variables: ${missing.join(', ')}`);
  if (String(env.JWT_SECRET).length < 32) throw new Error('JWT_SECRET must be at least 32 characters');
  if (env.NODE_ENV === 'production' && weakSecret(String(env.JWT_SECRET))) {
    throw new Error('JWT_SECRET looks like a placeholder: generate one with `openssl rand -base64 48`');
  }
  if (env.NODE_ENV === 'production' && env.AUTH_DEV_ENABLED === 'true') {
    throw new Error('AUTH_DEV_ENABLED must not be true in production');
  }
  if (env.TELEGRAM_BOT_USERNAME && !env.TELEGRAM_BOT_TOKEN) {
    throw new Error('TELEGRAM_BOT_USERNAME is set without TELEGRAM_BOT_TOKEN');
  }
  // The bot is optional: without a token the server runs with phone sign-in only.
  if (env.NODE_ENV === 'production' && env.TELEGRAM_BOT_TOKEN && String(env.TELEGRAM_WEBHOOK_SECRET ?? '').length < 16) {
    throw new Error('TELEGRAM_WEBHOOK_SECRET (16+ chars) is required in production: it authenticates bot updates');
  }
  if (env.NODE_ENV === 'production' && env.PAYME_MERCHANT_ID && String(env.PAYME_KEY ?? '').length < 8) {
    throw new Error('PAYME_KEY is required when PAYME_MERCHANT_ID is set');
  }
  if (env.NODE_ENV === 'production' && env.GOOGLE_PLAY_SERVICE_ACCOUNT && String(env.GOOGLE_RTDN_TOKEN ?? '').length < 16) {
    throw new Error('GOOGLE_RTDN_TOKEN (16+ chars) is required when GOOGLE_PLAY_SERVICE_ACCOUNT is set');
  }
  if (env.NODE_ENV === 'production' && !env.REDIS_URL && String(env.CRON_SECRET ?? '').length < 16) {
    throw new Error('Without REDIS_URL, background jobs run on POST /internal/tick: set CRON_SECRET (16+ chars)');
  }
  if (env.PLAY_REVIEW_PHONE && !/^\d{6}$/.test(String(env.PLAY_REVIEW_CODE ?? ''))) {
    throw new Error('PLAY_REVIEW_CODE must be 6 digits when PLAY_REVIEW_PHONE is set');
  }
  if (env.NODE_ENV === 'production' && env.CLICK_SERVICE_ID && (!env.CLICK_MERCHANT_ID || String(env.CLICK_SECRET_KEY ?? '').length < 8)) {
    throw new Error('CLICK_MERCHANT_ID and CLICK_SECRET_KEY are required when CLICK_SERVICE_ID is set');
  }
  return env;
}

/** A copied example value or a low-variety string: anyone could sign tokens with it. */
export function weakSecret(s: string): boolean {
  if (/change-?me|replace|example|secret|password|navbat/i.test(s)) return true;
  return new Set(s).size < 12;
}

/** Express `trust proxy`: hop count, or off when unset. */
export function trustProxy(v: string | undefined): number | boolean {
  if (!v || v === 'false' || v === '0') return false;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : false;
}

export function redisConnection(url: string) {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: Number(u.port || 6379),
    username: u.username || undefined,
    password: u.password ? decodeURIComponent(u.password) : undefined,
    db: u.pathname.length > 1 ? Number(u.pathname.slice(1)) : 0,
    maxRetriesPerRequest: null as null,
  };
}
