import { Body, Controller, Headers, HttpCode, Logger, Module, Post, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle } from '@nestjs/throttler';
import { timingSafeEqual } from 'crypto';
import { normalizePhone } from '../common/phone';
import { PrismaService } from '../prisma/prisma.service';
import { TelegramService } from './telegram.service';

interface TgMessage {
  from?: { id: number; first_name?: string; last_name?: string; language_code?: string };
  chat: { id: number };
  text?: string;
  contact?: { phone_number: string; user_id?: number };
}

/**
 * Bot webhook. The only way a phone number becomes "verified" is a contact the user
 * shares about themselves (contact.user_id === from.id). That verified number is what
 * links a barber's manually created customer records to the user's account.
 */
@SkipThrottle()
@Controller('telegram')
export class TelegramController {
  private readonly log = new Logger(TelegramController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tg: TelegramService,
    private readonly config: ConfigService,
  ) {}

  @Post('webhook')
  @HttpCode(200)
  async webhook(@Headers('x-telegram-bot-api-secret-token') secret: string | undefined, @Body() update: { message?: TgMessage }) {
    const expected = this.config.get<string>('TELEGRAM_WEBHOOK_SECRET');
    if (expected) {
      const a = Buffer.from(secret ?? '');
      const b = Buffer.from(expected);
      if (a.length !== b.length || !timingSafeEqual(a, b)) throw new UnauthorizedException();
    }
    const msg = update.message;
    if (!msg?.from) return { ok: true };
    try {
      if (msg.contact) await this.onContact(msg);
      else if (msg.text?.startsWith('/start')) await this.onStart(msg);
    } catch (e) {
      this.log.error(`webhook handling failed: ${(e as Error).message}`);
    }
    return { ok: true };
  }

  private async onStart(msg: TgMessage) {
    const appUrl = this.config.get<string>('MINI_APP_URL');
    await this.tg.sendMessage(msg.chat.id, 'Navbat ilovasiga xush kelibsiz! Navbat olish uchun telefon raqamingizni tasdiqlang.', {
      reply_markup: {
        keyboard: [[{ text: 'Raqamni yuborish', request_contact: true }]],
        resize_keyboard: true,
        one_time_keyboard: true,
        ...(appUrl ? {} : {}),
      },
    });
    if (appUrl) {
      await this.tg.sendMessage(msg.chat.id, 'Ilovani ochish:', {
        reply_markup: { inline_keyboard: [[{ text: 'Navbat olish', web_app: { url: appUrl } }]] },
      });
    }
  }

  private async onContact(msg: TgMessage) {
    const from = msg.from!;
    const contact = msg.contact!;
    if (contact.user_id !== from.id) {
      await this.tg.sendMessage(msg.chat.id, "Iltimos, faqat o'zingizning raqamingizni yuboring.");
      return;
    }
    const phone = normalizePhone(contact.phone_number);
    if (!phone) {
      await this.tg.sendMessage(msg.chat.id, "Hozircha faqat O'zbekiston raqamlari qo'llab-quvvatlanadi (+998).");
      return;
    }
    const telegramId = BigInt(from.id);
    const owner = await this.prisma.user.findUnique({ where: { phone } });
    if (owner && owner.telegramId !== telegramId) {
      await this.tg.sendMessage(msg.chat.id, "Bu raqam boshqa hisobga ulangan. Yordam kerak bo'lsa, qo'llab-quvvatlashga yozing.");
      return;
    }
    const name = [from.first_name, from.last_name].filter(Boolean).join(' ') || 'Foydalanuvchi';
    const user = await this.prisma.user.upsert({
      where: { telegramId },
      update: { phone, phoneVerifiedAt: new Date() },
      create: { telegramId, name, phone, phoneVerifiedAt: new Date(), locale: from.language_code === 'ru' ? 'ru' : 'uz' },
    });
    // Link every unclaimed customer record that this phone number already has at any barber.
    const claimed = await this.prisma.customer.updateMany({
      where: { phone, userId: null },
      data: { userId: user.id, claimedAt: new Date() },
    });
    await this.tg.sendMessage(
      msg.chat.id,
      claimed.count > 0
        ? `Raqamingiz tasdiqlandi. ${claimed.count} ta sartaroshdagi tarixingiz hisobingizga ulandi.`
        : 'Raqamingiz tasdiqlandi. Endi navbat olishingiz mumkin.',
      { reply_markup: { remove_keyboard: true } },
    );
  }
}

@Module({
  controllers: [TelegramController],
  providers: [TelegramService],
  exports: [TelegramService],
})
export class TelegramModule {}
