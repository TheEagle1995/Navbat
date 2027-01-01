import { Body, ConflictException, Controller, Delete, ForbiddenException, NotFoundException, ServiceUnavailableException, Get, Headers, HttpCode, Injectable, Module, Patch, Post, UseGuards } from '@nestjs/common';
import { AccountDeletionService } from './account-deletion.service';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { Throttle } from '@nestjs/throttler';
import { Role, User } from '@prisma/client';
import { IsEnum, IsIn, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';
import { normalizePhone } from '../common/phone';
import { PrismaService } from '../prisma/prisma.service';
import { SmsService } from '../notifications/sms.service';
import { AccountsService, PLACEHOLDER_NAME, TelegramFrom } from './accounts.service';
import { TelegramLoginService } from './telegram-login.service';
import { AuthUser, CurrentUser, JwtAuthGuard } from './auth.guard';
import { TelegramLinkService } from './telegram-link.service';
import { OtpService } from './otp.service';
import { SessionsService } from './sessions.service';
import { verifyInitData } from './telegram-init-data';
import { Locale, LOCALES, normLocale } from '../i18n/i18n';

export class TelegramCodeDto {
  @Matches(/^[A-Za-z0-9_-]{24}$/) id!: string;
  @Matches(/^\d{6}$/) code!: string;
}

export class TelegramLoginDto {
  @IsString() @MaxLength(4096) initData!: string;
}

export class DevLoginDto {
  @IsString() @Length(9, 20) phone!: string;
  @IsString() @Length(1, 80) name!: string;
  /** Never ADMIN: even a dev server must not mint staff accounts from a form. */
  @IsOptional() @IsIn(['CLIENT', 'BARBER']) role?: 'CLIENT' | 'BARBER';
}

export class RefreshDto {
  @IsString() @Length(20, 200) refreshToken!: string;
}
export class OtpSendDto {
  @IsString() @Length(9, 20) phone!: string;
  /** login: the number must already have an account; register: it must not. Omitted: either. */
  @IsOptional() @IsIn(['login', 'register']) purpose?: 'login' | 'register';
}
export class OtpVerifyDto {
  @IsString() @Length(9, 20) phone!: string;
  @IsString() @Length(6, 6) code!: string;
  /** Registration: the name to put on the new account. */
  @IsOptional() @IsString() @Length(2, 80) name?: string;
}
export class UpdateMeDto {
  @IsOptional() @IsString() @Length(2, 80) name?: string;
  /** App language; reminders, SMS and bot replies use it. */
  @IsOptional() @IsIn(LOCALES) locale?: Locale;
}

/** ACCESS_TOKEN_TTL like "1h", "30m" or seconds; anything else falls back to one hour. */
export function accessTtl(v: string | undefined): number | `${number}${'s' | 'm' | 'h' | 'd'}` {
  if (v && /^\d+$/.test(v)) return Number(v);
  if (v && /^\d+[smhd]$/.test(v)) return v as `${number}${'s' | 'm' | 'h' | 'd'}`;
  return '1h';
}

const ua = (h: Record<string, string | string[] | undefined>) => {
  const v = h['user-agent'];
  return Array.isArray(v) ? v[0] : v;
};

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly sessions: SessionsService,
    private readonly accounts: AccountsService,
  ) {}

  async loginWithTelegram(initData: string, userAgent?: string) {
    const token = this.config.get<string>('TELEGRAM_BOT_TOKEN');
    if (!token) throw new ServiceUnavailableException('Telegram bot sozlanmagan (TELEGRAM_BOT_TOKEN)');
    const { user: tg } = verifyInitData(initData, token);
    return this.issue(await this.accounts.findOrCreateByTelegram(tg), userAgent);
  }

  /** Code from the bot (TelegramLoginService). `isNew`: first sign-in, the app runs onboarding. */
  async loginWithTelegramCode(from: TelegramFrom, userAgent?: string) {
    const existed = await this.prisma.user.findUnique({ where: { telegramId: BigInt(from.id) }, select: { name: true } });
    const user = await this.accounts.findOrCreateByTelegram(from);
    return { ...(await this.issue(user, userAgent)), isNew: !existed || existed.name === PLACEHOLDER_NAME };
  }

  /**
   * Checked before an SMS is spent: "Kirish" for a number with no account, or
   * "Ro'yxatdan o'tish" for one that already has an account, is answered right away.
   */
  async checkPurpose(phone: string, purpose?: 'login' | 'register') {
    if (!purpose) return;
    const user = await this.prisma.user.findUnique({ where: { phone }, select: { name: true } });
    const registered = !!user && user.name !== PLACEHOLDER_NAME;
    if (purpose === 'login' && !registered) {
      throw new NotFoundException({ code: 'NOT_REGISTERED', message: "Bu raqam hali ro'yxatdan o'tmagan. Ro'yxatdan o'ting." });
    }
    if (purpose === 'register' && registered) {
      throw new ConflictException({ code: 'ALREADY_REGISTERED', message: "Bu raqam allaqachon ro'yxatdan o'tgan. Kirish orqali kiring." });
    }
  }

  /** `isNew`: the account still has no real name, the app finishes onboarding. */
  async loginWithPhone(phone: string, userAgent?: string, name?: string) {
    let { user, created } = await this.accounts.findOrCreateByPhone(phone);
    if (name && created) {
      user = await this.prisma.user.update({ where: { id: user.id }, data: { name: name.trim() } });
      created = false;
    }
    return { ...(await this.issue(user, userAgent)), isNew: created };
  }

  /** Local development only (guarded by AUTH_DEV_ENABLED). Never verifies the phone number. */
  async devLogin(dto: DevLoginDto, userAgent?: string) {
    if (this.config.get('AUTH_DEV_ENABLED') !== 'true' || this.config.get('NODE_ENV') === 'production') {
      throw new ForbiddenException('Dev login o\'chirilgan');
    }
    const phone = normalizePhone(dto.phone);
    if (!phone) throw new ForbiddenException("Telefon raqami noto'g'ri");
    const user = await this.prisma.user.upsert({
      where: { phone },
      update: { name: dto.name, ...(dto.role ? { role: dto.role } : {}) },
      create: { phone, phoneVerifiedAt: new Date(), name: dto.name, role: dto.role ?? Role.CLIENT },
    });
    return this.issue(user, userAgent);
  }

  /** New session for this user. Used after every sign-in and after a role change (fresh access token). */
  issue(user: User, userAgent?: string) {
    return this.sessions.issue(user, userAgent);
  }
}

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionsService,
    private readonly otp: OtpService,
    private readonly tgLogin: TelegramLoginService,
    private readonly config: ConfigService,
  ) {}

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('telegram')
  telegram(@Body() dto: TelegramLoginDto, @Headers() h: Record<string, string>) {
    return this.auth.loginWithTelegram(dto.initData, ua(h));
  }

  /** Free sign-in: the bot sends the code (see TelegramLoginService). */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('telegram-login')
  telegramLoginStart() {
    return this.tgLogin.start();
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('telegram-login/verify')
  async telegramLoginVerify(@Body() dto: TelegramCodeDto, @Headers() h: Record<string, string>) {
    return this.auth.loginWithTelegramCode(await this.tgLogin.verify(dto.id, dto.code), ua(h));
  }

  /** Which sign-in methods this server offers, so the app shows only the ones that work. */
  @Get('methods')
  methods() {
    return { telegram: !!this.config.get<string>('TELEGRAM_BOT_USERNAME') && !!this.config.get<string>('TELEGRAM_BOT_TOKEN'), sms: this.otp.smsEnabled() };
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('dev')
  dev(@Body() dto: DevLoginDto, @Headers() h: Record<string, string>) {
    return this.auth.devLogin(dto, ua(h));
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('refresh')
  refresh(@Body() dto: RefreshDto, @Headers() h: Record<string, string>) {
    return this.sessions.refresh(dto.refreshToken, ua(h));
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Body() dto: RefreshDto) {
    await this.sessions.revoke(dto.refreshToken);
  }

  /** Signs out every device of the current user. */
  @UseGuards(JwtAuthGuard)
  @Post('logout-all')
  @HttpCode(204)
  async logoutAll(@CurrentUser() u: AuthUser) {
    await this.sessions.revokeAll(u.id);
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('otp/send')
  async otpSend(@Body() dto: OtpSendDto, @Headers('accept-language') lang?: string) {
    await this.auth.checkPurpose(this.otp.phoneOrThrow(dto.phone), dto.purpose);
    return this.otp.send(dto.phone, normLocale(lang));
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('otp/verify')
  async otpVerify(@Body() dto: OtpVerifyDto, @Headers() h: Record<string, string>) {
    return this.auth.loginWithPhone(await this.otp.verify(dto.phone, dto.code), ua(h), dto.name);
  }
}

@UseGuards(JwtAuthGuard)
@Controller('me')
export class MeController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly links: TelegramLinkService,
    private readonly accounts: AccountsService,
    private readonly deletion: AccountDeletionService,
  ) {}

  private async view(id: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id }, include: { barber: true } });
    return {
      id: user.id,
      name: user.name,
      role: user.role,
      phone: user.phone,
      phoneVerified: !!user.phoneVerifiedAt,
      barberId: user.barber?.id ?? null,
      telegramLinked: user.telegramId != null,
      locale: user.locale,
    };
  }

  @Get()
  me(@CurrentUser() u: AuthUser) {
    return this.view(u.id);
  }

  @Patch()
  async update(@CurrentUser() u: AuthUser, @Body() dto: UpdateMeDto) {
    await this.prisma.user.update({
      where: { id: u.id },
      data: { ...(dto.name ? { name: dto.name.trim() } : {}), ...(dto.locale ? { locale: dto.locale } : {}) },
    });
    return this.view(u.id);
  }

  /** Link for the bot: notifications go to Telegram once the user taps Start. */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('telegram-link')
  telegramLink(@CurrentUser() u: AuthUser) {
    return this.links.create(u.id);
  }

  /** Deletes the account for good (in-app "Hisobni o'chirish" and the web page). */
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @Delete()
  @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser): Promise<void> {
    await this.deletion.delete(u.id);
  }

  @Delete('telegram')
  async unlinkTelegram(@CurrentUser() u: AuthUser) {
    await this.accounts.unlinkTelegram(u.id);
    return this.view(u.id);
  }
}

@Module({
  imports: [
    JwtModule.registerAsync({
      global: true,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.getOrThrow<string>('JWT_SECRET'),
        // Short-lived: role changes and revoked sessions take effect within this window.
        signOptions: { expiresIn: accessTtl(config.get<string>('ACCESS_TOKEN_TTL')), algorithm: 'HS256' },
        verifyOptions: { algorithms: ['HS256'] },
      }),
    }),
  ],
  controllers: [AuthController, MeController],
  providers: [AuthService, SessionsService, AccountsService, AccountDeletionService, OtpService, TelegramLinkService, TelegramLoginService, SmsService],
  exports: [AuthService, AccountsService, TelegramLinkService, TelegramLoginService, SessionsService],
})
export class AuthModule {}
