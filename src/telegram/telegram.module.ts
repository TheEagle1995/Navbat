import { Body, Controller, Headers, HttpCode, Logger, Module, Post, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle } from '@nestjs/throttler';
import { timingSafeEqual } from 'crypto';
import { normalizePhone } from '../common/phone';
import { AccountsService, TelegramFrom } from '../auth/accounts.service';
import { AuthModule } from '../auth/auth.module';
import { LOGIN_START_PREFIX, LoginLinkService } from '../auth/login-link.service';
import { TelegramService } from './telegram.service';

interface TgMessage {
  from?: TelegramFrom;
  chat: { id: number; type?: string };
  text?: string;
  contact?: { phone_number: string; user_id?: number };
}

const CONTACT_KEYBOARD = {
  keyboard: [[{ text: 'Raqamni yuborish', request_contact: true }]],
  resize_keyboard: true,
  one_time_keyboard: true,
};

/**
 * Bot webhook. The only way a phone number becomes "verified" is a contact the user
 * shares about themselves (contact.user_id === from.id). That verified number is what
 * links a barber's manually created customer records to the user's account.
 *
 * Every update must carry TELEGRAM_WEBHOOK_SECRET (set with setWebhook secret_token):
 * without it anyone could post a fake contact or approve a sign-in link.
 */
@SkipThrottle()
@Controller('telegram')
export class TelegramController {
  private readonly log = new Logger(TelegramController.name);

  constructor(
    private readonly tg: TelegramService,
    private readonly config: ConfigService,
    private readonly accounts: AccountsService,
    private readonly links: LoginLinkService,
  ) {}

  @Post('webhook')
  @HttpCode(200)
  async webhook(@Headers('x-telegram-bot-api-secret-token') secret: string | undefined, @Body() update: { message?: TgMessage }) {
    const expected = this.config.get<string>('TELEGRAM_WEBHOOK_SECRET');
    if (!expected) throw new ServiceUnavailableException('TELEGRAM_WEBHOOK_SECRET is not set');
    const a = Buffer.from(secret ?? '');
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new UnauthorizedException();

    const msg = update.message;
    // Private chats only: a contact or /start in a group must not sign anyone in.
    if (!msg?.from || (msg.chat.type && msg.chat.type !== 'private')) return { ok: true };
    try {
      if (msg.contact) await this.onContact(msg);
      else if (msg.text?.startsWith('/start')) await this.onStart(msg);
    } catch (e) {
      this.log.error(`webhook handling failed: ${(e as Error).message}`);
    }
    return { ok: true };
  }

  private async onStart(msg: TgMessage) {
    const param = msg.text!.split(/\s+/)[1] ?? '';
    if (param.startsWith(LOGIN_START_PREFIX)) return this.onLoginLink(msg, param.slice(LOGIN_START_PREFIX.length));

    const appUrl = this.config.get<string>('MINI_APP_URL');
    await this.tg.sendMessage(msg.chat.id, 'Navbat ilovasiga xush kelibsiz! Navbat olish uchun telefon raqamingizni tasdiqlang.', {
      reply_markup: CONTACT_KEYBOARD,
    });
    if (appUrl) {
      await this.tg.sendMessage(msg.chat.id, 'Ilovani ochish:', {
        reply_markup: { inline_keyboard: [[{ text: 'Navbat olish', web_app: { url: appUrl } }]] },
      });
    }
  }

  /** "Sign in with Telegram" from the Android app. */
  private async onLoginLink(msg: TgMessage, requestId: string) {
    const user = await this.links.approve(requestId, msg.from!);
    if (!user) {
      await this.tg.sendMessage(msg.chat.id, "Bu kirish havolasi eskirgan. Ilovada \"Telegram orqali kirish\" ni qayta bosing.");
      return;
    }
    if (user.phoneVerifiedAt) {
      await this.tg.sendMessage(msg.chat.id, 'Kirish tasdiqlandi. Ilovaga qayting.');
      return;
    }
    await this.tg.sendMessage(
      msg.chat.id,
      "Kirish tasdiqlandi, ilovaga qayting. Navbat olish uchun raqamingizni ham tasdiqlang: pastdagi tugmani bosing.",
      { reply_markup: CONTACT_KEYBOARD },
    );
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
    const r = await this.accounts.attachPhoneFromTelegram(from, phone);
    if (!r.ok) {
      await this.tg.sendMessage(
        msg.chat.id,
        r.reason === 'PHONE_TAKEN'
          ? "Bu raqam boshqa Telegram hisobiga ulangan. Yordam kerak bo'lsa, qo'llab-quvvatlashga yozing."
          : "Bu raqamda boshqa sartarosh profili bor. Ikkita profilni birlashtirish uchun qo'llab-quvvatlashga yozing.",
        { reply_markup: { remove_keyboard: true } },
      );
      return;
    }
    const parts = ['Raqamingiz tasdiqlandi.'];
    if (r.merged) parts.push('Ilovadagi hisobingiz bilan birlashtirildi.');
    parts.push(r.claimed > 0 ? `${r.claimed} ta sartaroshdagi tarixingiz hisobingizga ulandi.` : 'Endi navbat olishingiz mumkin.');
    await this.tg.sendMessage(msg.chat.id, parts.join(' '), { reply_markup: { remove_keyboard: true } });
  }
}

@Module({
  imports: [AuthModule],
  controllers: [TelegramController],
  providers: [TelegramService],
  exports: [TelegramService],
})
export class TelegramModule {}
