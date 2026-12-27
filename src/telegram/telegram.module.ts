import { Body, Controller, Headers, HttpCode, Logger, Module, Post, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle } from '@nestjs/throttler';
import { timingSafeEqual } from 'crypto';
import { normalizePhone } from '../common/phone';
import { AccountsService, TelegramFrom } from '../auth/accounts.service';
import { AuthModule } from '../auth/auth.module';
import { LINK_START_PREFIX, TelegramLinkService } from '../auth/telegram-link.service';
import { LOGIN_START_PREFIX, TelegramLoginService } from '../auth/telegram-login.service';
import { TelegramService } from './telegram.service';
import { PrismaService } from '../prisma/prisma.service';
import { Locale, normLocale, tr } from '../i18n/i18n';

interface TgMessage {
  from?: TelegramFrom;
  chat: { id: number; type?: string };
  text?: string;
  contact?: { phone_number: string; user_id?: number };
}

interface TgCallback {
  id: string;
  from: TelegramFrom;
  data?: string;
  message?: { chat: { id: number; type?: string } };
}

const LINK_CONFIRM = 'lk:';

/** +998 90 *** ** 67 */
const maskPhone = (p: string | null) => (p && p.length >= 13 ? `${p.slice(0, 4)} ${p.slice(4, 6)} *** ** ${p.slice(-2)}` : null);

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
    private readonly logins: TelegramLoginService,
    private readonly prisma: PrismaService,
  ) {}

  /** The account's chosen language if this Telegram user has one, else Telegram's own setting. */
  private async locale(from: TelegramFrom): Promise<Locale> {
    const u = await this.prisma.user.findUnique({ where: { telegramId: BigInt(from.id) }, select: { locale: true } }).catch(() => null);
    return u ? normLocale(u.locale) : normLocale(from.language_code);
  }

  @Post('webhook')
  @HttpCode(200)
  async webhook(@Headers('x-telegram-bot-api-secret-token') secret: string | undefined, @Body() update: { message?: TgMessage; callback_query?: TgCallback } | undefined) {
    const expected = this.config.get<string>('TELEGRAM_WEBHOOK_SECRET');
    if (!expected) throw new ServiceUnavailableException('TELEGRAM_WEBHOOK_SECRET is not set');
    const a = Buffer.from(secret ?? '');
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new UnauthorizedException();

    const cb = update?.callback_query;
    if (cb) {
      try {
        await this.onCallback(cb);
      } catch (e) {
        this.log.error(`callback handling failed: ${(e as Error).message}`);
      }
      return { ok: true };
    }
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
    if (param.startsWith(LOGIN_START_PREFIX)) return this.onLogin(msg, param.slice(LOGIN_START_PREFIX.length));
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

  /** The app's "Telegram orqali kirish": send this Telegram user a sign-in code. */
  private async onLogin(msg: TgMessage, id: string) {
    const l = await this.locale(msg.from!);
    const r = await this.logins.issueCode(id, msg.from!);
    if (!r.ok) {
      const text =
        r.reason === 'LIMIT'
          ? "Bu kirish uchun kodlar ko'p so'raldi. Ilovada \"Telegram orqali kirish\" ni qayta bosing."
          : "Bu kirish havolasi eskirgan yoki ishlatilgan. Ilovada \"Telegram orqali kirish\" ni qayta bosing.";
      await this.tg.sendMessage(msg.chat.id, tr(l, text));
      return;
    }
    await this.tg.sendMessage(
      msg.chat.id,
      tr(l, 'Navbat ilovasiga kirish kodi: {code}', { code: r.code }) +
        '\n\n' +
        tr(l, "Kodni faqat ilovaga kiriting va hech kimga bermang. Navbat xodimlari uni hech qachon so'ramaydi. Agar kirishni siz boshlamagan bo'lsangiz, bu xabarni e'tiborsiz qoldiring."),
      { protect_content: true },
    );
  }

  /**
   * The signed-in app user tapped "Telegram'ni ulash". The bot asks to confirm first, naming the
   * account: a link someone else made must not quietly attach your Telegram to their account.
   */
  private async onLink(msg: TgMessage, linkId: string) {
    const l = await this.locale(msg.from!);
    const peek = await this.links.peek(linkId);
    if (!peek) {
      await this.tg.sendMessage(msg.chat.id, tr(l, "Bu havola eskirgan yoki ishlatilgan. Ilovada \"Telegram'ni ulash\" ni qayta bosing."));
      return;
    }
    const who = [peek.name, maskPhone(peek.phone)].filter(Boolean).join(', ');
    await this.tg.sendMessage(
      msg.chat.id,
      tr(l, "Shu Telegram'ni Navbat hisobiga ulaysizmi: {who}? Agar bu sizning hisobingiz bo'lmasa, ulamang.", { who }),
      { reply_markup: { inline_keyboard: [[{ text: tr(l, 'Ulash'), callback_data: LINK_CONFIRM + linkId }]] } },
    );
  }

  private async onCallback(cb: TgCallback) {
    if (cb.message?.chat.type && cb.message.chat.type !== 'private') return;
    await this.tg.call('answerCallbackQuery', { callback_query_id: cb.id }).catch(() => undefined);
    if (cb.data?.startsWith(LINK_CONFIRM) && cb.message) await this.confirmLink(cb.message.chat.id, cb.from, cb.data.slice(LINK_CONFIRM.length));
  }

  private async confirmLink(chatId: number, from: TelegramFrom, linkId: string) {
    const msg: TgMessage = { from, chat: { id: chatId, type: 'private' } };
    const r = await this.links.consume(linkId, from);
    const l = await this.locale(from);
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

/**
 * One-off setup after a deploy: points the bot's webhook at this server (with the secret) and
 * sets its commands. Authenticated like the tick (Bearer CRON_SECRET), so it can be called
 * from Supabase SQL (pg_net) or curl without the bot token ever leaving the server.
 */
@SkipThrottle()
@Controller('internal')
export class TelegramSetupController {
  constructor(
    private readonly tg: TelegramService,
    private readonly config: ConfigService,
  ) {}

  @Post('telegram-setup')
  @HttpCode(200)
  async setup(@Headers('authorization') auth: string | undefined) {
    const want = this.config.get<string>('CRON_SECRET') ?? '';
    const got = Buffer.from(auth?.startsWith('Bearer ') ? auth.slice(7) : '');
    if (want.length < 16 || got.length !== Buffer.byteLength(want) || !timingSafeEqual(got, Buffer.from(want))) throw new UnauthorizedException();
    const base = this.config.get<string>('PUBLIC_URL') || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '');
    if (!/^https:\/\//.test(base)) throw new ServiceUnavailableException('PUBLIC_URL (https://...) is not set');
    const url = `${base.replace(/\/$/, '')}/api/v1/telegram/webhook`;
    await this.tg.call('setWebhook', {
      url,
      secret_token: this.config.getOrThrow<string>('TELEGRAM_WEBHOOK_SECRET'),
      allowed_updates: ['message', 'callback_query'],
      drop_pending_updates: true,
    });
    await this.tg.call('setMyCommands', { commands: [{ command: 'start', description: 'Navbat' }] }).catch(() => undefined);
    return { ok: true, webhook: url };
  }
}

@Module({
  imports: [AuthModule],
  controllers: [TelegramController, TelegramSetupController],
  providers: [TelegramService],
  exports: [TelegramService],
})
export class TelegramModule {}
