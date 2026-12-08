import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class TelegramService {
  private readonly log = new Logger(TelegramService.name);

  constructor(private readonly config: ConfigService) {}

  async sendMessage(chatId: bigint | number | string, text: string, extra: Record<string, unknown> = {}): Promise<void> {
    const token = this.config.getOrThrow<string>('TELEGRAM_BOT_TOKEN');
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: String(chatId), text, ...extra }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      this.log.warn(`Telegram sendMessage failed: ${res.status} ${body.slice(0, 200)}`);
      throw new Error(`Telegram ${res.status}: ${body.slice(0, 200)}`);
    }
  }
}
