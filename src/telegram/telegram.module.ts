import { Body, Controller, Headers, HttpCode, Logger, Module, Post, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle } from '@nestjs/throttler';
import { timingSafeEqual } from 'crypto';
import { normalizePhone } from '../common/phone';
import { AccountsService, TelegramFrom } from '../auth/accounts.service';
import { AuthModule } from '../auth/auth.module';
import { LINK_START_PREFIX, TelegramLinkService } from '../auth/telegram-link.service';
import { TelegramService } from './telegram.service';
import { PrismaService } from '../prisma/prisma.service';
import { Locale, normLocale, tr } from '../i18n/i18n';

interface TgMessage {
  from?: TelegramFrom;
  chat: { id: number; type?: string };
  text?: string;
  contact?: { phone_number: string; user_id?: number };
}

const contactKeyboard = (l: Locale) => ({
  keyboard: [[{ text: tr(l, 'Raqamni yuborish'), request_contact: true }]],
  resize_keyboard: true,
  one_time_keyboard: true,
});

/**
 * Bot webhook. The only way a phone number becomes "verified" is a contact the user
 * shares about themselves (contact.user_id === from.id). That verified number is what
 * links a barber's manually created customer records to the user's account.
 *
 * Every update must carry TELEGRAM_WEBHOOK_SECRET (set with setWebhook secret_token):
 * without it anyone could post a fake contact or approve a sign-in link.
 */
const WELCOME =
  "Assalomu alaykum! Bu Navbat ilovasining boti: navbat eslatmalari va xabarlar shu yerga keladi.\n\n" +
  "Ulash uchun ilovada Profil (sartaroshlar uchun Sozlamalar) bo'limida \"Telegram'ni ulash\" ni bosing. " +
  "Yoki pastdagi tugma bilan raqamingizni yuboring: ilovadagi hisobingiz shu raqam bo'yicha ulanadi.";

@SkipThrottle()
@Controller('telegram')
export class TelegramController {
  private readonly log = new Logger(TelegramController.name);

  constructor(
    private readonly tg: TelegramService,
    private readonly config: ConfigService,
    private readonly accounts: AccountsService,
    private readonly links: TelegramLinkService,
    private readonly prisma: PrismaService,
  ) {}

  /** The account's chosen language if this Telegram user has one, else Telegram's own setting. */
  private async locale(from: TelegramFrom): Promise<Locale> {
    const u = await this.prisma.user.findUnique({ where: { telegramId: BigInt(from.id) }, select: { locale: true } }).catch(() => null);
    return u ? normLocale(u.locale) : normLocale(from.language_code);
  }

  @Post('webhook')
  @HttpCode(200)
  async webhook(@Headers('x-telegram-bot-api-secret-token') secret: string | undefined, @Body() update: { message?: TgMessage } | undefined) {
    const expected = this.config.get<string>('TELEGRAM_WEBHOOK_SECRET');
    if (!expected) throw new ServiceUnavailableException('TELEGRAM_WEBHOOK_SECRET is not set');
    const a = Buffer.from(secret ?? '');
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new UnauthorizedException();

    const msg = update?.message;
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
    if (param.startsWith(LINK_START_PREFIX)) return this.onLink(msg, param.slice(LINK_START_PREFIX.length));
    const l = await this.locale(msg.from!);

    const appUrl = this.config.get<string>('APP_DOWNLOAD_URL');
    await this.tg.sendMessage(
      msg.chat.id,
      tr(l, WELCOME),
      { reply_markup: contactKeyboard(l) },
    );
    if (appUrl) {
      await this.tg.sendMessage(msg.chat.id, tr(l, 'Ilovani yuklab olish:'), {
        reply_markup: { inline_keyboard: [[{ text: tr(l, 'Navbat ilovasi'), url: appUrl }]] },
      });
    }
  }

  /** The signed-in app user tapped "Telegram'ni ulash". */
  private async onLink(msg: TgMessage, linkId: string) {
    const r = await this.links.consume(linkId, msg.from!);
    const l = await this.locale(msg.from!);
    if (!r) {
      await this.tg.sendMessage(msg.chat.id, tr(l, "Bu havola eskirgan yoki ishlatilgan. Ilovada \"Telegram'ni ulash\" ni qayta bosing."));
      return;
    }
    if (!r.ok) {
      await this.tg.sendMessage(
        msg.chat.id,
        tr(
          l,
          r.reason === 'TELEGRAM_TAKEN'
            ? "Bu Telegram hisobi boshqa raqamdagi Navbat hisobiga ulangan. Yordam kerak bo'lsa, qo'llab-quvvatlashga yozing."
            : "Bu Telegram hisobida boshqa sartarosh profili bor. Birlashtirish uchun qo'llab-quvvatlashga yozing.",
        ),
      );
      return;
    }
    await this.tg.sendMessage(msg.chat.id, tr(l, 'Telegram ulandi{name}. Navbat eslatmalari endi shu yerga keladi. Ilovaga qaytishingiz mumkin.', { name: r.user.name ? `, ${r.user.name}` : '' }), {
      reply_markup: { remove_keyboard: true },
    });
  }

  private async onContact(msg: TgMessage) {
    const from = msg.from!;
    const contact = msg.contact!;
    const l = await this.locale(from);
    if (contact.user_id !== from.id) {
      await this.tg.sendMessage(msg.chat.id, tr(l, "Iltimos, faqat o'zingizning raqamingizni yuboring."));
      return;
    }
    const phone = normalizePhone(contact.phone_number);
    if (!phone) {
      await this.tg.sendMessage(msg.chat.id, tr(l, "Hozircha faqat O'zbekiston raqamlari qo'llab-quvvatlanadi (+998)."));
      return;
    }
    const r = await this.accounts.attachPhoneFromTelegram(from, phone);
    if (!r.ok) {
      await this.tg.sendMessage(
        msg.chat.id,
        tr(
          l,
          r.reason === 'PHONE_TAKEN'
            ? "Bu raqam boshqa Telegram hisobiga ulangan. Yordam kerak bo'lsa, qo'llab-quvvatlashga yozing."
            : "Bu raqamda boshqa sartarosh profili bor. Ikkita profilni birlashtirish uchun qo'llab-quvvatlashga yozing.",
        ),
        { reply_markup: { remove_keyboard: true } },
      );
      return;
    }
    const parts = [tr(l, 'Raqamingiz tasdiqlandi.')];
    if (r.merged) parts.push(tr(l, 'Ilovadagi hisobingiz bilan birlashtirildi.'));
    parts.push(r.claimed > 0 ? tr(l, '{n} ta sartaroshdagi tarixingiz hisobingizga ulandi.', { n: r.claimed }) : tr(l, 'Endi navbat olishingiz mumkin.'));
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
