import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import { NotificationChannel, NotificationType, Prisma } from '@prisma/client';
import { addDays, dateKeyOf } from '../common/tz';
import { PrismaService } from '../prisma/prisma.service';
import { barberNotice } from './messages';
import { normLocale } from '../i18n/i18n';
import { smsAllowed, smsLimitsFrom } from './sms-policy';

export const NOTIFICATIONS_QUEUE = 'notifications';
const HOUR = 3600_000;

type BookingForNotify = Prisma.BookingGetPayload<{
  include: { customer: { include: { user: true } }; barber: { include: { user: true } }; service: true };
}>;

@Injectable()
export class NotificationsService {
  private readonly log = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(NOTIFICATIONS_QUEUE) private readonly queue: Queue,
    private readonly config: ConfigService,
  ) {}

  private load(bookingId: string): Promise<BookingForNotify> {
    return this.prisma.booking.findUniqueOrThrow({
      where: { id: bookingId },
      include: { customer: { include: { user: true } }, barber: { include: { user: true } }, service: true },
    });
  }

  /** Telegram when the customer is on Telegram, otherwise SMS when sms-policy allows it. */
  private async pickChannel(b: BookingForNotify): Promise<NotificationChannel | null> {
    if (b.customer.user?.telegramId) return 'TELEGRAM';
    const phone = b.customer.phone;
    if (!b.barber.smsFallback || !phone) return null;
    const since = new Date(Date.now() - 24 * HOUR);
    const [sub, sentByBarber, sentToPhone] = await Promise.all([
      b.barber.shopId ? this.prisma.subscription.findUnique({ where: { shopId: b.barber.shopId }, select: { paidUntil: true } }) : null,
      this.prisma.notification.count({ where: { channel: 'SMS', booking: { barberId: b.barberId, createdAt: { gte: since } } } }),
      this.prisma.notification.count({ where: { channel: 'SMS', customer: { phone }, booking: { createdAt: { gte: since } } } }),
    ]);
    const ok = smsAllowed(
      {
        smsFallback: b.barber.smsFallback,
        customerPhone: phone,
        customerVerifiedPhone: !!b.customer.user?.phoneVerifiedAt && b.customer.user.phone === phone,
        shopPaid: !!sub?.paidUntil && sub.paidUntil > new Date(),
        barberPhoneVerified: !!b.barber.user.phoneVerifiedAt,
        sentByBarber,
        sentToPhone,
      },
      smsLimitsFrom((k) => this.config.get<string>(k)),
    );
    return ok ? 'SMS' : null;
  }

  private async enqueue(type: NotificationType, b: BookingForNotify, at: Date): Promise<void> {
    const channel = await this.pickChannel(b);
    if (!channel) return;
    const row = await this.prisma.notification.upsert({
      where: { bookingId_type_channel: { bookingId: b.id, type, channel } },
      update: {},
      create: { bookingId: b.id, customerId: b.customerId, type, channel, scheduledFor: at },
    });
    if (row.status !== 'PENDING') return;
    await this.queue.add(
      'send',
      { notificationId: row.id },
      {
        jobId: row.id,
        delay: Math.max(0, at.getTime() - Date.now()),
        attempts: 5,
        backoff: { type: 'exponential', delay: 30_000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      },
    );
  }

  /** Confirmation now plus 24h and 2h reminders (skipping any reminder already in the past). */
  async onBookingCreated(bookingId: string, notifyBarber = true): Promise<void> {
    try {
      const b = await this.load(bookingId);
      const now = new Date();
      await this.enqueue('CONFIRMATION', b, now);
      for (const [type, before] of [['REMINDER_24H', 24 * HOUR], ['REMINDER_2H', 2 * HOUR]] as const) {
        const at = new Date(b.startsAt.getTime() - before);
        if (at > now) await this.enqueue(type, b, at);
      }
      if (notifyBarber) await this.notifyBarber(b, 'new');
    } catch (e) {
      this.log.error(`onBookingCreated(${bookingId}) failed: ${(e as Error).message}`);
    }
  }

  /** Drops pending jobs and clears reminder history so a new time starts from scratch. */
  private async reset(bookingId: string, types: NotificationType[]): Promise<void> {
    const rows = await this.prisma.notification.findMany({ where: { bookingId, type: { in: types } } });
    await Promise.all(rows.map((r) => this.queue.remove(r.id).catch(() => 0)));
    await this.prisma.notification.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
  }

  async onBookingCancelled(bookingId: string, cancelledBy: 'client' | 'barber'): Promise<void> {
    try {
      await this.reset(bookingId, ['REMINDER_24H', 'REMINDER_2H', 'CANCELLATION']);
      const b = await this.load(bookingId);
      if (cancelledBy === 'barber') await this.enqueue('CANCELLATION', b, new Date());
      else await this.notifyBarber(b, 'cancelled');
    } catch (e) {
      this.log.error(`onBookingCancelled(${bookingId}) failed: ${(e as Error).message}`);
    }
  }

  async onBookingRescheduled(bookingId: string): Promise<void> {
    try {
      await this.reset(bookingId, ['REMINDER_24H', 'REMINDER_2H', 'RESCHEDULED']);
      const b = await this.load(bookingId);
      const now = new Date();
      await this.enqueue('RESCHEDULED', b, now);
      for (const [type, before] of [['REMINDER_24H', 24 * HOUR], ['REMINDER_2H', 2 * HOUR]] as const) {
        const at = new Date(b.startsAt.getTime() - before);
        if (at > now) await this.enqueue(type, b, at);
      }
      await this.notifyBarber(b, 'rescheduled');
    } catch (e) {
      this.log.error(`onBookingRescheduled(${bookingId}) failed: ${(e as Error).message}`);
    }
  }

  /**
   * Time opened up on a barber's day (cancel, reschedule, no-show, removed break, longer hours).
   * The worker checks the waitlist a few seconds later; repeated triggers for one day collapse
   * into a single job while it is still waiting.
   */
  async onSlotFreed(barberId: string, at: Date | Date[]): Promise<void> {
    const today = dateKeyOf(new Date());
    const keys = [...new Set((Array.isArray(at) ? at : [at]).map(dateKeyOf))].filter((k) => k >= today && k <= addDays(today, 30));
    for (const dateKey of keys) {
      try {
        await this.queue.add(
          'waitlist-check',
          { barberId, dateKey },
          { jobId: `wl-${barberId}-${dateKey}`, delay: 5_000, attempts: 3, backoff: { type: 'exponential', delay: 10_000 }, removeOnComplete: true, removeOnFail: 500 },
        );
      } catch (e) {
        this.log.error(`onSlotFreed(${barberId}, ${dateKey}) failed: ${(e as Error).message}`);
      }
    }
  }

  /** Free-form text to a barber's Telegram (the morning summary sent on request). */
  async sendBarberText(chatId: bigint, text: string): Promise<void> {
    await this.queue.add('barber-notice', { chatId: chatId.toString(), text }, { attempts: 3, backoff: { type: 'exponential', delay: 15_000 }, removeOnComplete: 500, removeOnFail: 2000 });
  }

  /** Barber notices are not stored in Notification (that table is per customer); they are fire-and-retry jobs. */
  private async notifyBarber(b: BookingForNotify, kind: 'new' | 'cancelled' | 'rescheduled'): Promise<void> {
    const chatId = b.barber.user.telegramId;
    if (!chatId) return;
    if (kind === 'cancelled' ? !b.barber.notifyCancel : !b.barber.notifyNew) return;
    await this.queue.add(
      'barber-notice',
      { chatId: chatId.toString(), text: barberNotice(kind, b.customer.name, b.startsAt, b.service.name, normLocale(b.barber.user.locale)) },
      { attempts: 3, backoff: { type: 'exponential', delay: 15_000 }, removeOnComplete: 500, removeOnFail: 2000 },
    );
  }
}
