import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class TelegramService {
  private readonly log = new Logger(TelegramService.name);

  constructor(private readonly config: ConfigService) {}

  async sendMessage(chatId: bigint | number | string, text: string, extra: Record<string, unknown> = {}): Promise<void> {
    await this.call('sendMessage', { chat_id: String(chatId), text, ...extra });
  }

  /** False when no bot is configured: the server then runs with phone sign-in only. */
  enabled(): boolean {
    return !!this.config.get<string>('TELEGRAM_BOT_TOKEN');
  }

  /** Any Bot API method. Throws on a non-2xx answer. */
  async call(method: string, body: Record<string, unknown>): Promise<void> {
    const token = this.config.get<string>('TELEGRAM_BOT_TOKEN');
    if (!token) throw new ServiceUnavailableException('Telegram bot sozlanmagan (TELEGRAM_BOT_TOKEN)');
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      this.log.warn(`Telegram ${method} failed: ${res.status} ${text.slice(0, 200)}`);
      throw new Error(`Telegram ${res.status}: ${text.slice(0, 200)}`);
    }
  }
}
