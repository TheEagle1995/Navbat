import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/** Eskiz.uz SMS provider. Throws when not configured so the notification is marked FAILED, not silently lost. */
@Injectable()
export class SmsService {
  private token: { value: string; expiresAt: number } | null = null;

  constructor(private readonly config: ConfigService) {}

  private async getToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now()) return this.token.value;
    const email = this.config.get<string>('ESKIZ_EMAIL');
    const password = this.config.get<string>('ESKIZ_PASSWORD');
    if (!email || !password) throw new Error('SMS provider is not configured (ESKIZ_EMAIL / ESKIZ_PASSWORD)');
    const res = await fetch('https://notify.eskiz.uz/api/auth/login', {
      method: 'POST',
      body: new URLSearchParams({ email, password }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Eskiz login failed: ${res.status}`);
    const json = (await res.json()) as { data?: { token?: string } };
    const value = json.data?.token;
    if (!value) throw new Error('Eskiz login returned no token');
    this.token = { value, expiresAt: Date.now() + 25 * 24 * 3600_000 };
    return value;
  }

  /** An SMS provider is configured. Without one, sign-in goes through the Telegram bot. */
  enabled(): boolean {
    return !!this.config.get<string>('ESKIZ_EMAIL') && !!this.config.get<string>('ESKIZ_PASSWORD');
  }

  async send(phone: string, text: string): Promise<void> {
    const token = await this.getToken();
    const res = await fetch('https://notify.eskiz.uz/api/message/sms/send', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: new URLSearchParams({
        mobile_phone: phone.replace(/\D/g, ''),
        message: text,
        from: this.config.get<string>('ESKIZ_FROM') ?? '4546',
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 401) this.token = null;
    if (!res.ok) throw new Error(`Eskiz send failed: ${res.status}`);
  }
}
