import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';
import { TelegramService } from '../telegram/telegram.service';
import { renderMessage } from './messages';
import { NOTIFICATIONS_QUEUE } from './notifications.service';
import { SmsService } from './sms.service';
import { ConfigService } from '@nestjs/config';
import { WaitlistService } from '../waitlist/waitlist.module';
import { waitlistMessage } from './messages';
import { normLocale, tr } from '../i18n/i18n';
import { dateKeyOf, toLocalMinutes } from '../common/tz';
import { loadDigest, renderDigest } from './digest';

/** Runs only in the worker process (src/worker.ts). */
@Processor(NOTIFICATIONS_QUEUE, { concurrency: 5 })
export class NotificationsProcessor extends WorkerHost {
  private readonly log = new Logger(NotificationsProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
    private readonly sms: SmsService,
    private readonly waitlist: WaitlistService,
    private readonly config: ConfigService,
  ) {
    super();
  }

  async process(
    job: Job<{ notificationId?: string; chatId?: string; text?: string; barberId?: string; dateKey?: string }>,
  ): Promise<void> {
    if (job.name === 'waitlist-check') {
      await this.runWaitlist(job.data.barberId!, job.data.dateKey!);
      return;
    }
    if (job.name === 'barber-digest') {
      await this.runDigests(new Date());
      return;
    }
    if (job.name === 'barber-notice') {
      await this.telegram.sendMessage(job.data.chatId!, job.data.text!);
      return;
    }
    await this.sendCustomerNotification(job.data.notificationId!);
  }

  /**
   * Morning summaries due now. Runs every few minutes; each barber gets one a day, claimed
   * atomically so two workers never send it twice. A summary more than an hour late (worker
   * was down) is skipped rather than sent at an odd time.
   */
  async runDigests(now: Date): Promise<number> {
    const today = dateKeyOf(now);
    const nowMin = toLocalMinutes(now, today);
    const due = await this.prisma.barber.findMany({
      where: {
        active: true,
        digestMin: { not: null, lte: nowMin, gte: nowMin - 60 },
        OR: [{ lastDigestOn: null }, { lastDigestOn: { not: today } }],
        user: { telegramId: { not: null } },
      },
      include: { user: { select: { telegramId: true, locale: true } } },
    });
    let sent = 0;
    for (const b of due) {
      const claim = await this.prisma.barber.updateMany({
        where: { id: b.id, OR: [{ lastDigestOn: null }, { lastDigestOn: { not: today } }] },
        data: { lastDigestOn: today },
      });
      if (claim.count !== 1) continue;
      try {
        const day = await loadDigest(this.prisma, b.id, today, b.digestMin ?? nowMin);
        if (!day.working.length && !day.bookings.length) continue; // day off: nothing to say
        await this.telegram.sendMessage(b.user.telegramId!, renderDigest(normLocale(b.user.locale), day));
        sent++;
      } catch (e) {
        this.log.warn(`digest for ${b.id} failed: ${(e as Error).message}`);
      }
    }
    return sent;
  }

  /** Tells every waiting client whose window now has a free slot. A failed send does not block the others. */
  private async runWaitlist(barberId: string, dateKey: string): Promise<void> {
    const matches = await this.waitlist.findMatches(barberId, dateKey);
    const appUrl = this.config.get<string>('MINI_APP_URL');
    for (const m of matches) {
      try {
        let extra: Record<string, unknown> = {};
        if (appUrl) {
          const url = new URL(appUrl);
          url.searchParams.set('barber', m.barberId);
          url.searchParams.set('date', m.dateKey);
          url.searchParams.set('service', m.serviceId);
          extra = { reply_markup: { inline_keyboard: [[{ text: tr(normLocale(m.locale), 'Navbat olish'), web_app: { url: url.toString() } }]] } };
        }
        await this.telegram.sendMessage(m.telegramId, waitlistMessage(m, normLocale(m.locale)), extra);
        await this.waitlist.markNotified(m.entryId);
      } catch (e) {
        this.log.warn(`waitlist notify ${m.entryId} failed: ${(e as Error).message}`);
      }
    }
  }

  private async sendCustomerNotification(id: string): Promise<void> {
    const n = await this.prisma.notification.findUnique({
      where: { id },
      include: {
        booking: { include: { barber: { include: { shop: true } }, service: true } },
        customer: { include: { user: true } },
      },
    });
    if (!n || n.status !== 'PENDING') return;

    const b = n.booking;
    const isReminder = n.type === 'REMINDER_24H' || n.type === 'REMINDER_2H';
    const bookingStillValid = (b.status === 'CONFIRMED' || b.status === 'PENDING') && b.startsAt > new Date();
    if (isReminder && !bookingStillValid) {
      await this.prisma.notification.update({ where: { id }, data: { status: 'SKIPPED' } });
      return;
    }

    const text = renderMessage(n.type, {
      startsAt: b.startsAt,
      barberName: b.barber.displayName,
      shop: b.barber.shop?.name,
      serviceName: b.service.name,
    }, normLocale(n.customer.user?.locale));
    try {
      if (n.channel === 'TELEGRAM') {
        const chatId = n.customer.user?.telegramId;
        if (!chatId) throw new Error('Customer has no Telegram account');
        await this.telegram.sendMessage(chatId, text);
      } else {
        if (!n.customer.phone) throw new Error('Customer has no phone number');
        await this.sms.send(n.customer.phone, text);
      }
      await this.prisma.notification.update({ where: { id }, data: { status: 'SENT', sentAt: new Date(), error: null } });
    } catch (e) {
      await this.prisma.notification.update({ where: { id }, data: { error: (e as Error).message.slice(0, 500) } });
      throw e; // let BullMQ retry with backoff
    }
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<{ notificationId?: string }> | undefined, err: Error): Promise<void> {
    if (!job?.data.notificationId) return;
    const attempts = job.opts.attempts ?? 1;
    if (job.attemptsMade >= attempts) {
      this.log.error(`notification ${job.data.notificationId} failed permanently: ${err.message}`);
      await this.prisma.notification.update({ where: { id: job.data.notificationId }, data: { status: 'FAILED' } }).catch(() => undefined);
    }
  }
}
