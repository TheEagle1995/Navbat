import { BillingModule } from './billing/billing.module';
import { ShopsModule } from './shops/shops.module';
import { LegalModule } from './legal/legal.module';
import { WaitlistModule } from './waitlist/waitlist.module';
import { BullModule } from '@nestjs/bullmq';
import { Controller, Get, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { SkipThrottle, ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthModule } from './auth/auth.module';
import { AvailabilityModule } from './availability/availability.module';
import { BarbersModule } from './barbers/barbers.module';
import { BookingsModule } from './bookings/bookings.module';
import { redisConnection, validateEnv } from './config/env';
import { useRedis } from './jobs/job-queue';
import { CustomersModule } from './customers/customers.module';
import { NotificationsModule } from './notifications/notifications.module';
import { PrismaModule } from './prisma/prisma.module';
import { PrismaService } from './prisma/prisma.service';
import { TelegramModule } from './telegram/telegram.module';

@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async check() {
    await this.prisma.$queryRaw`SELECT 1`;
    return { status: 'ok' };
  }
}

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),
    // Redis is optional: without it, background jobs run from Postgres (see NotificationsModule).
    ...(useRedis()
      ? [
          BullModule.forRootAsync({
            inject: [ConfigService],
            useFactory: (config: ConfigService) => ({ connection: redisConnection(config.getOrThrow<string>('REDIS_URL')) }),
          }),
        ]
      : []),
    PrismaModule,
    AuthModule,
    AvailabilityModule,
    NotificationsModule,
    BookingsModule,
    BarbersModule,
    CustomersModule,
    TelegramModule,
    WaitlistModule,
    ShopsModule,
    LegalModule,
    BillingModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
