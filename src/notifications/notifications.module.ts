import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { BullJobQueue, NOTIFICATIONS_QUEUE } from '../jobs/bull-job-queue';
import { DbJobQueue } from '../jobs/db-job-queue';
import { JOB_QUEUE, useRedis } from '../jobs/job-queue';
import { JobsTicker } from '../jobs/jobs-ticker';
import { TickController } from '../jobs/tick.controller';
import { TelegramModule } from '../telegram/telegram.module';
import { WaitlistCoreModule } from '../waitlist/waitlist.module';
import { DigestScheduler } from './digest-scheduler';
import { NotificationJobs } from './notification-jobs';
import { NotificationsProcessor } from './notifications.processor';
import { NotificationsService } from './notifications.service';
import { SmsService } from './sms.service';

const redis = useRedis();

/**
 * API process. With Redis it only enqueues (the worker sends). Without Redis (serverless) the
 * jobs live in Postgres and the API itself runs them on POST /internal/tick.
 */
@Module({
  imports: redis ? [BullModule.registerQueue({ name: NOTIFICATIONS_QUEUE })] : [TelegramModule, WaitlistCoreModule],
  controllers: redis ? [] : [TickController],
  providers: [
    NotificationsService,
    { provide: JOB_QUEUE, useClass: redis ? BullJobQueue : DbJobQueue },
    ...(redis ? [] : [NotificationJobs, JobsTicker, SmsService]),
  ],
  exports: [NotificationsService],
})
export class NotificationsModule {}

/** Worker process (Redis only): consumes the queue and talks to Telegram / SMS. */
@Module({
  imports: [BullModule.registerQueue({ name: NOTIFICATIONS_QUEUE }), TelegramModule, WaitlistCoreModule],
  providers: [NotificationJobs, NotificationsProcessor, SmsService, DigestScheduler],
})
export class NotificationsWorkerModule {}
