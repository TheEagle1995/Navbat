import { randomInt } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Barber } from '@prisma/client';
import { AuthService } from '../auth/auth.module';
import { BookingsService } from '../bookings/bookings.service';
import { addDays, dateKeyOf, fromLocalMinutes, isoWeekday, toLocalMinutes } from '../common/tz';
import { BillingService } from '../billing/billing.service';
import { resolveActingBarber } from '../common/acting-barber';
import { NotificationsService } from '../notifications/notifications.service';
import { loadDigest, renderDigest } from '../notifications/digest';
import { normLocale } from '../i18n/i18n';
import { buildWeek } from './week';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateServiceDto,
  CreateTimeOffDto,
  PutWorkingHoursDto,
  RegisterBarberDto,
  UpdateBarberProfileDto,
  UpdateServiceDto,
} from './barbers.dto';

const INVITE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const randomInviteCode = () => Array.from({ length: 8 }, () => INVITE_ALPHABET[randomInt(INVITE_ALPHABET.length)]).join('');

@Injectable()
export class BarbersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly bookings: BookingsService,
    private readonly notifications: NotificationsService,
    private readonly billing: BillingService,
  ) {}

  async list(q?: string) {
    const term = q?.trim().slice(0, 80);
    const rows = await this.prisma.barber.findMany({
      where: {
        active: true,
        ...(term
          ? { OR: [{ displayName: { contains: term, mode: 'insensitive' } }, { shop: { name: { contains: term, mode: 'insensitive' } } }] }
          : {}),
      },
      include: { shop: { select: { name: true, city: true, address: true } }, services: { where: { active: true }, select: { priceUzs: true } } },
      orderBy: [{ ratingAvg: { sort: 'desc', nulls: 'last' } }, { ratingCount: 'desc' }],
      take: 50,
    });
    return rows.map((b) => ({
      id: b.id,
      displayName: b.displayName,
      bio: b.bio,
      avatarUrl: b.avatarUrl,
      ratingAvg: b.ratingAvg,
      ratingCount: b.ratingCount,
      shop: b.shop ? { name: b.shop.name, city: b.shop.city, address: b.shop.address } : null,
      minPriceUzs: b.services.length ? Math.min(...b.services.map((s) => s.priceUzs)) : null,
    }));
  }

  async getPublic(id: string) {
    const b = await this.prisma.barber.findFirst({
      where: { id, active: true },
      include: {
        // Public page: never the invite code (it lets anyone join the team) or the owner's id.
        shop: { select: { name: true, city: true, address: true, lat: true, lng: true } },
        services: { where: { active: true }, orderBy: { priceUzs: 'asc' } },
        hours: { orderBy: [{ weekday: 'asc' }, { startMin: 'asc' }] },
      },
    });
    if (!b) throw new NotFoundException('Sartarosh topilmadi');
    return {
      id: b.id,
      displayName: b.displayName,
      bio: b.bio,
      avatarUrl: b.avatarUrl,
      ratingAvg: b.ratingAvg,
      ratingCount: b.ratingCount,
      timezone: b.timezone,
      shop: b.shop,
      services: b.services.map((s) => ({ id: s.id, name: s.name, durationMin: s.durationMin, priceUzs: s.priceUzs })),
      hours: b.hours.map((h) => ({ weekday: h.weekday, startMin: h.startMin, endMin: h.endMin })),
    };
  }

  async register(userId: string, dto: RegisterBarberDto) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { barber: true } });
    if (user.barber) throw new ConflictException({ code: 'ALREADY_BARBER', message: 'Siz allaqachon sartaroshsiz' });
    await this.prisma.$transaction(async (tx) => {
      const shop = dto.shopName
        ? await tx.shop.create({
            data: { name: dto.shopName, city: dto.city ?? 'Toshkent', address: dto.address, ownerId: userId, inviteCode: randomInviteCode() },
          })
        : null;
      if (shop) await this.billing.startTrial(shop.id, userId, tx);
      const barber = await tx.barber.create({ data: { userId, shopId: shop?.id, displayName: dto.displayName } });
      // Sensible default: Monday to Saturday, 09:00-18:00. The barber adjusts it in settings.
      await tx.workingHours.createMany({
        data: [1, 2, 3, 4, 5, 6].map((weekday) => ({ barberId: barber.id, weekday, startMin: 540, endMin: 1080 })),
      });
      await tx.user.update({ where: { id: userId }, data: { role: user.role === 'ADMIN' ? 'ADMIN' : 'BARBER' } });
    });
    return this.auth.issue(await this.prisma.user.findUniqueOrThrow({ where: { id: userId } }));
  }

  async self(userId: string): Promise<Barber> {
    const b = await this.prisma.barber.findUnique({ where: { userId } });
    if (!b) throw new ForbiddenException('Sartarosh profili topilmadi');
    return b;
  }

  async getSelf(userId: string, asBarberId?: string) {
    const b = asBarberId ? await resolveActingBarber(this.prisma, userId, asBarberId) : await this.self(userId);
    const [services, hours, timeOff] = await Promise.all([
      this.prisma.service.findMany({ where: { barberId: b.id, active: true }, orderBy: { name: 'asc' } }),
      this.prisma.workingHours.findMany({ where: { barberId: b.id }, orderBy: [{ weekday: 'asc' }, { startMin: 'asc' }] }),
      this.prisma.timeOff.findMany({ where: { barberId: b.id, endsAt: { gt: new Date() } }, orderBy: { startsAt: 'asc' } }),
    ]);
    const user = await this.prisma.user.findUnique({ where: { id: b.userId }, select: { telegramId: true } });
    return { ...b, services, hours, timeOff, telegramLinked: user?.telegramId != null };
  }

  /** Seven days from `from` (default: today), for the week overview. */
  async week(userId: string, from: string | undefined, asBarberId?: string) {
    const b = asBarberId ? await resolveActingBarber(this.prisma, userId, asBarberId) : await this.self(userId);
    const now = new Date();
    const today = dateKeyOf(now);
    const start = from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : today;
    if (start < addDays(today, -60) || start > addDays(today, 60)) throw new BadRequestException("Sana oralig'i noto'g'ri");
    const rangeStart = fromLocalMinutes(start, 0);
    const rangeEnd = fromLocalMinutes(addDays(start, 7), 0);
    const [hours, timeOff, bookings] = await Promise.all([
      this.prisma.workingHours.findMany({ where: { barberId: b.id } }),
      this.prisma.timeOff.findMany({ where: { barberId: b.id, startsAt: { lt: rangeEnd }, endsAt: { gt: rangeStart } } }),
      this.prisma.booking.findMany({
        where: { barberId: b.id, startsAt: { gte: rangeStart, lt: rangeEnd } },
        select: { startsAt: true, endsAt: true, status: true, priceUzs: true },
      }),
    ]);
    return buildWeek({ from: start, hours, timeOff, bookings, today, nowMin: toLocalMinutes(now, today) });
  }

  /** The morning summary as it would be sent now, plus the notification settings. */
  async digest(userId: string) {
    const b = await this.self(userId);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: b.userId }, select: { telegramId: true, locale: true } });
    const now = new Date();
    const today = dateKeyOf(now);
    const fromMin = b.digestMin != null ? Math.min(b.digestMin, toLocalMinutes(now, today)) : toLocalMinutes(now, today);
    const text = renderDigest(normLocale(user.locale), await loadDigest(this.prisma, b.id, today, fromMin));
    return { text, linked: user.telegramId != null, digestMin: b.digestMin, notifyNew: b.notifyNew, notifyCancel: b.notifyCancel };
  }

  /** Sends today's summary to the barber's Telegram right away. */
  async sendDigestNow(userId: string) {
    const b = await this.self(userId);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: b.userId }, select: { telegramId: true, locale: true } });
    if (user.telegramId == null) throw new BadRequestException("Avval Telegram'ni ulang");
    const now = new Date();
    const today = dateKeyOf(now);
    const text = renderDigest(normLocale(user.locale), await loadDigest(this.prisma, b.id, today, toLocalMinutes(now, today)));
    await this.notifications.sendBarberText(user.telegramId, text);
    return { sent: true };
  }

  async updateProfile(userId: string, dto: UpdateBarberProfileDto) {
    const b = await this.self(userId);
    return this.prisma.barber.update({ where: { id: b.id }, data: dto });
  }

  async putWorkingHours(userId: string, dto: PutWorkingHoursDto) {
    const b = await this.self(userId);
    const seen = new Set<number>();
    const rows: { barberId: string; weekday: number; startMin: number; endMin: number }[] = [];
    for (const day of dto.days) {
      if (seen.has(day.weekday)) throw new BadRequestException(`Hafta kuni ${day.weekday} takrorlangan`);
      seen.add(day.weekday);
      const sorted = [...day.ranges].sort((x, y) => x.startMin - y.startMin);
      sorted.forEach((r, i) => {
        if (r.endMin <= r.startMin) throw new BadRequestException("Tugash vaqti boshlanishidan keyin bo'lishi kerak");
        if (i > 0 && r.startMin < sorted[i - 1].endMin) throw new BadRequestException('Ish vaqti oraliqlari kesishmasligi kerak');
        rows.push({ barberId: b.id, weekday: day.weekday, startMin: r.startMin, endMin: r.endMin });
      });
    }
    // Days that are not mentioned keep their current hours; a day sent with no ranges becomes a day off.
    await this.prisma.$transaction([
      this.prisma.workingHours.deleteMany({ where: { barberId: b.id, weekday: { in: [...seen] } } }),
      this.prisma.workingHours.createMany({ data: rows }),
    ]);
    // Longer hours may open slots for people on the waitlist: check the coming days of the changed weekdays.
    const today = dateKeyOf(new Date());
    const touched: Date[] = [];
    for (let i = 0; i <= 30; i++) {
      const key = addDays(today, i);
      if (seen.has(isoWeekday(key))) touched.push(fromLocalMinutes(key, 720));
    }
    await this.notifications.onSlotFreed(b.id, touched);
    return { ...(await this.getSelf(userId)), outsideHours: await this.bookingsOutsideHours(b.id) };
  }

  /** Upcoming bookings that no longer fall inside working hours. A warning for the barber, never a block. */
  private async bookingsOutsideHours(barberId: string) {
    const [hours, upcoming] = await Promise.all([
      this.prisma.workingHours.findMany({ where: { barberId } }),
      this.prisma.booking.findMany({
        where: { barberId, startsAt: { gte: new Date() }, status: { in: ['PENDING', 'CONFIRMED'] } },
        include: { customer: { select: { name: true } } },
        orderBy: { startsAt: 'asc' },
        take: 200,
      }),
    ]);
    return upcoming
      .filter((bk) => {
        const key = dateKeyOf(bk.startsAt);
        const start = toLocalMinutes(bk.startsAt, key);
        const end = toLocalMinutes(bk.endsAt, key);
        return !hours.some((h) => h.weekday === isoWeekday(key) && h.startMin <= start && end <= h.endMin);
      })
      .slice(0, 20)
      .map((bk) => ({ id: bk.id, startsAt: bk.startsAt, customer: bk.customer.name }));
  }

  async addTimeOff(userId: string, dto: CreateTimeOffDto) {
    const b = await this.self(userId);
    const startsAt = new Date(dto.startsAt);
    const endsAt = new Date(dto.endsAt);
    if (endsAt <= startsAt) throw new BadRequestException("Tugash vaqti boshlanishidan keyin bo'lishi kerak");
    const clash = await this.bookings.findBlockingBookings(b.id, startsAt, endsAt);
    if (clash.length) {
      throw new ConflictException({
        code: 'HAS_BOOKINGS',
        message: "Bu vaqtda navbatlar bor. Avval ularni ko'chiring yoki bekor qiling.",
        bookings: clash.map((c) => ({ id: c.id, startsAt: c.startsAt, customer: c.customer.name })),
      });
    }
    return this.prisma.timeOff.create({ data: { barberId: b.id, startsAt, endsAt, reason: dto.reason } });
  }

  async removeTimeOff(userId: string, id: string) {
    const b = await this.self(userId);
    const row = await this.prisma.timeOff.findFirst({ where: { id, barberId: b.id } });
    if (!row) throw new NotFoundException('Topilmadi');
    await this.prisma.timeOff.delete({ where: { id: row.id } });
    const days: Date[] = [];
    for (let t = row.startsAt.getTime(); t < row.endsAt.getTime() && days.length < 31; t += 24 * 3600_000) days.push(new Date(t));
    days.push(new Date(row.endsAt.getTime() - 1));
    await this.notifications.onSlotFreed(b.id, days);
  }

  async createService(userId: string, dto: CreateServiceDto) {
    const b = await this.self(userId);
    this.assertDuration(dto.durationMin);
    return this.prisma.service.create({ data: { barberId: b.id, ...dto } });
  }

  async updateService(userId: string, id: string, dto: UpdateServiceDto) {
    const b = await this.self(userId);
    if (dto.durationMin !== undefined) this.assertDuration(dto.durationMin);
    const res = await this.prisma.service.updateMany({ where: { id, barberId: b.id, active: true }, data: dto });
    if (!res.count) throw new NotFoundException('Xizmat topilmadi');
    return this.prisma.service.findUniqueOrThrow({ where: { id } });
  }

  /** Soft delete: past bookings keep pointing at the service. */
  async removeService(userId: string, id: string) {
    const b = await this.self(userId);
    const res = await this.prisma.service.updateMany({ where: { id, barberId: b.id }, data: { active: false } });
    if (!res.count) throw new NotFoundException('Xizmat topilmadi');
  }

  private assertDuration(min: number) {
    if (min % 5 !== 0) throw new BadRequestException('Davomiylik 5 daqiqaning karrali bo\'lishi kerak');
  }
}
