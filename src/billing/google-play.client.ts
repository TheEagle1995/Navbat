import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createSign } from 'crypto';
import { PlaySubscriptionV2 } from './play';

interface ServiceAccount {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

/** A Play purchase token that Google does not know (bad, expired long ago, or from another app). */
export class PlayTokenError extends Error {}

/**
 * Minimal Google Play Developer API client: reads subscriptions and acknowledges them, using a
 * service account (GOOGLE_PLAY_SERVICE_ACCOUNT: the JSON key, raw or base64). No SDK dependency:
 * the OAuth token comes from a signed JWT, as Google documents for server-to-server calls.
 */
@Injectable()
export class GooglePlayClient {
  private readonly log = new Logger(GooglePlayClient.name);
  private token: { value: string; expires: number } | null = null;

  constructor(private readonly config: ConfigService) {}

  get packageName(): string {
    return this.config.get<string>('GOOGLE_PLAY_PACKAGE') || 'uz.navbat.barber';
  }

  private account(): ServiceAccount | null {
    const raw = this.config.get<string>('GOOGLE_PLAY_SERVICE_ACCOUNT');
    if (!raw) return null;
    try {
      const text = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
      const sa = JSON.parse(text) as ServiceAccount;
      return sa.client_email && sa.private_key ? sa : null;
    } catch {
      return null;
    }
  }

  enabled(): boolean {
    return this.account() != null;
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expires > Date.now() + 60_000) return this.token.value;
    const sa = this.account();
    if (!sa) throw new Error('GOOGLE_PLAY_SERVICE_ACCOUNT is not configured');
    const now = Math.floor(Date.now() / 1000);
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const aud = sa.token_uri || 'https://oauth2.googleapis.com/token';
    const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/androidpublisher',
      aud,
      iat: now,
      exp: now + 3600,
    })}`;
    const signature = createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');
    const res = await fetch(aud, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }),
    });
    if (!res.ok) throw new Error(`Google OAuth failed: ${res.status} ${await res.text()}`);
    const j = (await res.json()) as { access_token: string; expires_in: number };
    this.token = { value: j.access_token, expires: Date.now() + j.expires_in * 1000 };
    return j.access_token;
  }

  private base() {
    return `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(this.packageName)}/purchases`;
  }

  async getSubscription(purchaseToken: string): Promise<PlaySubscriptionV2> {
    const res = await fetch(`${this.base()}/subscriptionsv2/tokens/${encodeURIComponent(purchaseToken)}`, {
      headers: { authorization: `Bearer ${await this.accessToken()}` },
    });
    if (res.status === 400 || res.status === 404 || res.status === 410) throw new PlayTokenError(`Play: ${res.status}`);
    if (!res.ok) throw new Error(`Play subscriptionsv2.get failed: ${res.status} ${await res.text()}`);
    return (await res.json()) as PlaySubscriptionV2;
  }

  /** Unacknowledged purchases are refunded by Google after three days. */
  async acknowledge(productId: string, purchaseToken: string): Promise<void> {
    const res = await fetch(`${this.base()}/subscriptions/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}:acknowledge`, {
      method: 'POST',
      headers: { authorization: `Bearer ${await this.accessToken()}`, 'content-type': 'application/json' },
      body: '{}',
    });
    // 400 "already acknowledged" is fine.
    if (!res.ok && res.status !== 400) {
      this.log.error(`acknowledge failed: ${res.status} ${await res.text()}`);
      throw new Error('Play acknowledge failed');
    }
  }
}
