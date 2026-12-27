import { BadRequestException, HttpException, HttpStatus, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { normalizePhone } from '../common/phone';
import { SmsService } from '../notifications/sms.service';
import { PrismaService } from '../prisma/prisma.service';
import { Locale, tr } from '../i18n/i18n';

const CODE_TTL_MS = 5 * 60_000;
const RESEND_AFTER_MS = 60_000;
const MAX_SENDS_PER_HOUR = 5;
const MAX_ATTEMPTS = 5;

/** SMS sign-in codes: 6 digits, 5 minutes, 5 tries, one send a minute and five an hour per number. */
@Injectable()
export class OtpService {
  private readonly log = new Logger(OtpService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sms: SmsService,
    private readonly config: ConfigService,
  ) {}

  smsEnabled(): boolean {
    return this.sms.enabled();
  }

  private hash(phone: string, code: string) {
    return createHmac('sha256', this.config.getOrThrow<string>('JWT_SECRET')).update(`otp:${phone}:${code}`).digest('hex');
  }

  private devMode() {
    return this.config.get('AUTH_DEV_ENABLED') === 'true' && this.config.get('NODE_ENV') !== 'production';
  }

  phoneOrThrow(raw: string): string {
    const phone = normalizePhone(raw);
    if (!phone) throw new BadRequestException("Telefon raqami noto'g'ri. Masalan: +998 90 123 45 67");
    return phone;
  }

  async send(raw: string, locale: Locale = 'uz'): Promise<{ sent: true; retryAfterSec: number; devCode?: string }> {
    const phone = this.phoneOrThrow(raw);
    const now = Date.now();
    const recent = await this.prisma.otpCode.findMany({
      where: { phone, createdAt: { gt: new Date(now - 3600_000) } },
      orderBy: { createdAt: 'desc' },
    });
    if (recent[0] && now - recent[0].createdAt.getTime() < RESEND_AFTER_MS) {
      const wait = Math.ceil((RESEND_AFTER_MS - (now - recent[0].createdAt.getTime())) / 1000);
      throw new HttpException({ code: 'OTP_TOO_SOON', message: `Yangi kodni ${wait} soniyadan keyin so'rang`, retryAfterSec: wait }, HttpStatus.TOO_MANY_REQUESTS);
    }
    if (!this.reviewCode(phone) && !this.sms.enabled() && !this.devMode()) {
      throw new ServiceUnavailableException({ code: 'SMS_UNAVAILABLE', message: "SMS kod hozircha ishlamaydi. Telegram orqali kiring." });
    }
    // Circuit breaker against SMS pumping (many numbers from many IPs): a fixed SMS budget per
    // hour for the whole service. The review number does not cost an SMS.
    if (!this.reviewCode(phone)) {
      const lastHour = await this.prisma.otpCode.count({ where: { createdAt: { gt: new Date(now - 3600_000) } } });
      if (lastHour >= this.globalHourlyLimit()) {
        this.log.warn(`OTP hourly budget reached (${lastHour})`);
        throw new HttpException({ code: 'OTP_BUSY', message: "Hozir juda ko'p so'rov bor. Bir necha daqiqadan keyin urinib ko'ring yoki Telegram orqali kiring." }, HttpStatus.TOO_MANY_REQUESTS);
      }
    }
    if (recent.length >= MAX_SENDS_PER_HOUR) {
      throw new HttpException({ code: 'OTP_LIMIT', message: "Juda ko'p urinish. Bir soatdan keyin qayta urinib ko'ring." }, HttpStatus.TOO_MANY_REQUESTS);
    }
    // Google Play's reviewers cannot receive our SMS: one configured number gets a fixed code
    // instead (PLAY_REVIEW_PHONE / PLAY_REVIEW_CODE, given to Play in "App access").
    const review = this.reviewCode(phone);
    const code = review ?? String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.prisma.otpCode.create({ data: { phone, codeHash: this.hash(phone, code), expiresAt: new Date(now + CODE_TTL_MS) } });
    if (review) return { sent: true, retryAfterSec: RESEND_AFTER_MS / 1000 };
    try {
      await this.sms.send(phone, tr(locale, 'Navbat: kirish kodi {code}. Hech kimga aytmang.', { code }));
    } catch (e) {
      if (!this.devMode()) {
        this.log.error(`OTP SMS to ${phone.slice(0, 6)}*** failed: ${(e as Error).message}`);
        throw new ServiceUnavailableException("SMS yuborib bo'lmadi. Telegram orqali kiring yoki keyinroq urinib ko'ring.");
      }
    }
    return { sent: true, retryAfterSec: RESEND_AFTER_MS / 1000, ...(this.devMode() ? { devCode: code } : {}) };
  }

  /** Returns the verified phone; throws on a wrong, used or expired code. */
  private globalHourlyLimit(): number {
    const n = Number(this.config.get('OTP_MAX_PER_HOUR'));
    return Number.isInteger(n) && n > 0 ? n : 300;
  }

  private reviewCode(phone: string): string | null {
    const p = this.config.get<string>('PLAY_REVIEW_PHONE');
    const c = this.config.get<string>('PLAY_REVIEW_CODE') ?? '';
    return p && /^\d{6}$/.test(c) && normalizePhone(p) === phone ? c : null;
  }

  async verify(raw: string, code: string): Promise<string> {
    const phone = this.phoneOrThrow(raw);
    const row = await this.prisma.otpCode.findFirst({
      where: { phone, consumedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
    const bad = () => new BadRequestException({ code: 'OTP_INVALID', message: "Kod noto'g'ri yoki muddati tugagan" });
    if (!row || row.attempts >= MAX_ATTEMPTS) throw bad();
    const ok = /^\d{6}$/.test(code) && timingSafeEqual(Buffer.from(row.codeHash, 'hex'), Buffer.from(this.hash(phone, code), 'hex'));
    if (!ok) {
      await this.prisma.otpCode.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
      throw bad();
    }
    const used = await this.prisma.otpCode.updateMany({ where: { id: row.id, consumedAt: null }, data: { consumedAt: new Date() } });
    if (used.count !== 1) throw bad();
    return phone;
  }
}
