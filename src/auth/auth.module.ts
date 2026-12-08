import { Body, Controller, ForbiddenException, Get, Injectable, Module, Post, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Throttle } from '@nestjs/throttler';
import { Role, User } from '@prisma/client';
import { IsEnum, IsOptional, IsString, Length, MaxLength } from 'class-validator';
import { normalizePhone } from '../common/phone';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser, CurrentUser, JwtAuthGuard } from './auth.guard';
import { verifyInitData } from './telegram-init-data';

export class TelegramLoginDto {
  @IsString() @MaxLength(4096) initData!: string;
}

export class DevLoginDto {
  @IsString() @Length(9, 20) phone!: string;
  @IsString() @Length(1, 80) name!: string;
  @IsOptional() @IsEnum(Role) role?: Role;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  async loginWithTelegram(initData: string) {
    const { user: tg } = verifyInitData(initData, this.config.getOrThrow<string>('TELEGRAM_BOT_TOKEN'));
    const telegramId = BigInt(tg.id);
    const name = [tg.first_name, tg.last_name].filter(Boolean).join(' ') || tg.username || 'Foydalanuvchi';
    const user =
      (await this.prisma.user.findUnique({ where: { telegramId } })) ??
      (await this.prisma.user.create({
        data: { telegramId, name, locale: tg.language_code === 'ru' ? 'ru' : 'uz' },
      }));
    return this.issue(user);
  }

  /** Local development only (guarded by AUTH_DEV_ENABLED). Never verifies the phone number. */
  async devLogin(dto: DevLoginDto) {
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
    return this.issue(user);
  }

  async issue(user: User) {
    const token = await this.jwt.signAsync({ sub: user.id, role: user.role });
    return {
      token,
      user: {
        id: user.id,
        name: user.name,
        role: user.role,
        phone: user.phone,
        phoneVerified: !!user.phoneVerifiedAt,
      },
    };
  }
}

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('telegram')
  telegram(@Body() dto: TelegramLoginDto) {
    return this.auth.loginWithTelegram(dto.initData);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('dev')
  dev(@Body() dto: DevLoginDto) {
    return this.auth.devLogin(dto);
  }
}

@Controller('me')
export class MeController {
  constructor(private readonly prisma: PrismaService) {}

  @UseGuards(JwtAuthGuard)
  @Get()
  async me(@CurrentUser() u: AuthUser) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: u.id }, include: { barber: true } });
    return {
      id: user.id,
      name: user.name,
      role: user.role,
      phone: user.phone,
      phoneVerified: !!user.phoneVerifiedAt,
      barberId: user.barber?.id ?? null,
    };
  }
}

@Module({
  imports: [
    JwtModule.registerAsync({
      global: true,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.getOrThrow<string>('JWT_SECRET'),
        signOptions: { expiresIn: config.get<string>('JWT_EXPIRES_IN') ?? '7d' },
      }),
    }),
  ],
  controllers: [AuthController, MeController],
  providers: [AuthService],
  exports: [AuthService],
})
export class AuthModule {}
