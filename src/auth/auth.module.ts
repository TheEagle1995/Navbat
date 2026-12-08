import { Body, Controller, ForbiddenException, Get, Headers, HttpCode, Injectable, Module, Patch, Post, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { Throttle } from '@nestjs/throttler';
import { Role, User } from '@prisma/client';
import { IsEnum, IsOptional, IsString, IsUUID, Length, MaxLength } from 'class-validator';
import { normalizePhone } from '../common/phone';
import { PrismaService } from '../prisma/prisma.service';
import { SmsService } from '../notifications/sms.service';
import { AccountsService } from './accounts.service';
import { AuthUser, CurrentUser, JwtAuthGuard } from './auth.guard';
import { LoginLinkService } from './login-link.service';
import { OtpService } from './otp.service';
import { SessionsService } from './sessions.service';
import { verifyInitData } from './telegram-init-data';

export class TelegramLoginDto {
  @IsString() @MaxLength(4096) initData!: string;
}

export class DevLoginDto {
  @IsString() @Length(9, 20) phone!: string;
  @IsString() @Length(1, 80) name!: string;
  @IsOptional() @IsEnum(Role) role?: Role;
}

export class RefreshDto {
  @IsString() @Length(20, 200) refreshToken!: string;
}
export class OtpSendDto {
  @IsString() @Length(9, 20) phone!: string;
}
export class OtpVerifyDto {
  @IsString() @Length(9, 20) phone!: string;
  @IsString() @Length(6, 6) code!: string;
}
export class LinkPollDto {
  @IsUUID() requestId!: string;
  @IsString() @Length(20, 200) secret!: string;
}
export class UpdateMeDto {
  @IsString() @Length(2, 80) name!: string;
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
    const { user: tg } = verifyInitData(initData, this.config.getOrThrow<string>('TELEGRAM_BOT_TOKEN'));
    return this.issue(await this.accounts.findOrCreateByTelegram(tg), userAgent);
  }

  async loginWithPhone(phone: string, userAgent?: string) {
    return this.issue(await this.accounts.findOrCreateByPhone(phone), userAgent);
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
    private readonly links: LoginLinkService,
  ) {}

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('telegram')
  telegram(@Body() dto: TelegramLoginDto, @Headers() h: Record<string, string>) {
    return this.auth.loginWithTelegram(dto.initData, ua(h));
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
  otpSend(@Body() dto: OtpSendDto) {
    return this.otp.send(dto.phone);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('otp/verify')
  async otpVerify(@Body() dto: OtpVerifyDto, @Headers() h: Record<string, string>) {
    return this.auth.loginWithPhone(await this.otp.verify(dto.phone, dto.code), ua(h));
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('telegram-link')
  link() {
    return this.links.create();
  }

  /** The app polls every ~2 s while the user is in Telegram. */
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Post('telegram-link/poll')
  poll(@Body() dto: LinkPollDto, @Headers() h: Record<string, string>) {
    return this.links.poll(dto.requestId, dto.secret, ua(h));
  }
}

@UseGuards(JwtAuthGuard)
@Controller('me')
export class MeController {
  constructor(private readonly prisma: PrismaService) {}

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
    };
  }

  @Get()
  me(@CurrentUser() u: AuthUser) {
    return this.view(u.id);
  }

  @Patch()
  async update(@CurrentUser() u: AuthUser, @Body() dto: UpdateMeDto) {
    await this.prisma.user.update({ where: { id: u.id }, data: { name: dto.name.trim() } });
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
        signOptions: { expiresIn: config.get<string>('ACCESS_TOKEN_TTL') ?? '1h' },
      }),
    }),
  ],
  controllers: [AuthController, MeController],
  providers: [AuthService, SessionsService, AccountsService, OtpService, LoginLinkService, SmsService],
  exports: [AuthService, AccountsService, LoginLinkService, SessionsService],
})
export class AuthModule {}
