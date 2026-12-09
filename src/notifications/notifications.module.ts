import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TelegramModule } from '../telegram/telegram.module';
import { WaitlistCoreModule } from '../waitlist/waitlist.module';
import { NotificationsProcessor } from './notifications.processor';
import { NOTIFICATIONS_QUEUE, NotificationsService } from './notifications.service';
import { SmsService } from './sms.service';
import { DigestScheduler } from './digest-scheduler';

/** API process: can enqueue notifications, never sends them. */
@Module({
  imports: [BullModule.registerQueue({ name: NOTIFICATIONS_QUEUE })],
  providers: [NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}

/** Worker process: consumes the queue and talks to Telegram / SMS. */
@Module({
  imports: [BullModule.registerQueue({ name: NOTIFICATIONS_QUEUE }), TelegramModule, WaitlistCoreModule],
  providers: [NotificationsProcessor, SmsService, DigestScheduler],
})
export class NotificationsWorkerModule {}
