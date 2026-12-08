import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Barber, BookingSource, BookingStatus, Prisma, Service, User } from '@prisma/client';
import { AvailabilityService } from '../availability/availability.module';
import { nearestFreeStart, normalizeRanges, rangeContains } from '../availability/slots';
import { AuthUser } from '../auth/auth.guard';
import { TRANSITIONS } from '../common/booking-status';
import { canManage, resolveActingBarber } from '../common/acting-barber';
import { isOverlapViolation, slotTaken } from '../common/db-errors';
import { normalizePhone } from '../common/phone';
import { dateKeyOf, fromLocalMinutes, isDateKey, localMidnightUtc, toLocalMinutes } from '../common/tz';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { WaitlistService } from '../waitlist/waitlist.module';
import { CreateReviewDto, CreateManualBookingDto, CreateOnlineBookingDto, WalkInDto } from './bookings.dto';

const VIEW_INCLUDE = {
  customer: true,
  service: true,
  barber: { select: { id: true, displayName: true, shop: { select: { name: true, address: true } } } },
  review: { select: { rating: true } },
} satisfies Prisma.BookingInclude;
type BookingView = Prisma.BookingGetPayload<{ include: typeof VIEW_INCLUDE }>;

const MAX_ACTIVE_FUTURE_BOOKINGS = 5;

@Injectable()
export class BookingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly availability: AvailabilityService,
    private readonly notifications: NotificationsService,
    private readonly waitlist: WaitlistService,
  ) {}

  private view(b: BookingView) {
    return {
      id: b.id,
      code: b.id.slice(0, 4).toUpperCase(),
      startsAt: b.startsAt,
      endsAt: b.endsAt,
      status: b.status,
      source: b.source,
      priceUzs: b.priceUzs,
      notes: b.notes,
      service: { id: b.service.id, name: b.service.name, durationMin: b.service.durationMin },
      customer: { id: b.customer.id, name: b.customer.name, phone: b.customer.phone },
      barber: { id: b.barber.id, displayName: b.barber.displayName, shop: b.barber.shop },
      myRating: b.review?.rating ?? null,
    };
  }

  private barberFor(userId: string, asBarberId?: string): Promise<Barber> {
    return resolveActingBarber(this.prisma, userId, asBarberId);
  }

  private async serviceOf(barberId: string, serviceId: string): Promise<Service> {
    const s = await this.prisma.service.findFirst({ where: { id: serviceId, barberId, active: true } });
    if (!s) throw new NotFoundException('Xizmat topilmadi');
    return s;
  }

  /** Friendly pre-check for barber-entered bookings; the DB constraint remains the final guard. */
  private async ensureFree(
    barberId: string,
    startsAt: Date,
    durationMin: number,
    excludeBookingId?: string,
  ): Promise<void> {
    const dateKey = dateKeyOf(startsAt);
    const startMin = toLocalMinutes(startsAt, dateKey);
    const endMin = startMin + durationMin;
    const day = await this.availability.loadDay(barberId, dateKey, { excludeBookingId });
    if (rangeContains(day.free, startMin, endMin)) return;

    let code = 'SLOT_TAKEN';
    let message = 'Bu vaqt band.';
    if (!rangeContains(normalizeRanges(day.working), startMin, endMin)) {
      code = 'OUTSIDE_HOURS';
      message = 'Bu vaqt ish vaqtidan tashqarida.';
    } else if (day.off.some((r) => startMin < r.end && r.start < endMin)) {
      code = 'TIME_OFF';
      message = 'Bu vaqt tanaffus yoki band vaqtga to\'g\'ri keladi.';
    }
    const suggested = nearestFreeStart(day.free, { durationMin, bufferMin: 0, fromMin: startMin, granularityMin: 5 });
    throw new ConflictException({
      code,
      message,
      suggestedStartsAt: suggested == null ? null : fromLocalMinutes(dateKey, suggested).toISOString(),
    });
  }

  // ---------- client ----------

  async createOnline(userId: string, dto: CreateOnlineBookingDto) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.phone || !user.phoneVerifiedAt) {
      throw new ForbiddenException({
        code: 'PHONE_REQUIRED',
        message: 'Navbat olish uchun botda telefon raqamingizni tasdiqlang.',
      });
    }
    const upcoming = await this.prisma.booking.count({
      where: { customer: { userId }, status: { in: ['PENDING', 'CONFIRMED'] }, startsAt: { gt: new Date() } },
    });
    if (upcoming >= MAX_ACTIVE_FUTURE_BOOKINGS) {
      throw new ForbiddenException({
        code: 'TOO_MANY_BOOKINGS',
        message: `Bir vaqtda ${MAX_ACTIVE_FUTURE_BOOKINGS} tadan ortiq faol navbat bo'lmaydi.`,
      });
    }

    const startsAt = new Date(dto.startsAt);
    const dateKey = dateKeyOf(startsAt);
    const offered = await this.availability.slots({ barberId: dto.barberId, dateKey, serviceId: dto.serviceId });
    const startMin = toLocalMinutes(startsAt, dateKey);
    if (!offered.slots.some((s) => s.startMin === startMin)) {
      throw new ConflictException({ code: 'SLOT_UNAVAILABLE', message: "Bu vaqt endi bo'sh emas. Boshqa vaqtni tanlang." });
    }
    const service = await this.serviceOf(dto.barberId, dto.serviceId);

    let booking: BookingView;
    try {
      booking = await this.prisma.$transaction(async (tx) => {
        const customer = await this.customerForUser(tx, dto.barberId, user);
        return tx.booking.create({
          data: {
            barberId: dto.barberId,
            customerId: customer.id,
            serviceId: service.id,
            createdById: userId,
            startsAt,
            endsAt: new Date(startsAt.getTime() + service.durationMin * 60_000),
            status: 'CONFIRMED',
            source: 'ONLINE',
            priceUzs: service.priceUzs,
          },
          include: VIEW_INCLUDE,
        });
      });
    } catch (e) {
      if (isOverlapViolation(e)) throw slotTaken();
      throw e;
    }
    await this.notifications.onBookingCreated(booking.id);
    await this.waitlist.markBooked(userId, dto.barberId, dateKeyOf(startsAt));
    return this.view(booking);
  }

  private async customerForUser(tx: Prisma.TransactionClient, barberId: string, user: User) {
    const existing = await tx.customer.findFirst({
      where: { barberId, OR: [{ userId: user.id }, ...(user.phone ? [{ phone: user.phone }] : [])] },
    });
    if (!existing) {
      return tx.customer.create({
        data: { barberId, userId: user.id, name: user.name, phone: user.phone, claimedAt: new Date() },
      });
    }
    if (existing.userId !== user.id) {
      return tx.customer.update({ where: { id: existing.id }, data: { userId: user.id, claimedAt: new Date() } });
    }
    return existing;
  }

  async listForClient(userId: string) {
    const rows = await this.prisma.booking.findMany({
      where: { customer: { userId } },
      include: VIEW_INCLUDE,
      orderBy: { startsAt: 'desc' },
      take: 50,
    });
    return rows.map((b) => this.view(b));
  }

  async review(userId: string, bookingId: string, dto: CreateReviewDto) {
    const b = await this.prisma.booking.findFirst({
      where: { id: bookingId, customer: { userId } },
      include: { review: true },
    });
    if (!b) throw new NotFoundException('Navbat topilmadi');
    if (b.status !== 'COMPLETED') throw new BadRequestException("Faqat tugagan navbatni baholash mumkin");
    if (b.review) throw new ConflictException({ code: 'ALREADY_REVIEWED', message: 'Siz bu navbatni allaqachon baholagansiz' });
    await this.prisma.$transaction(async (tx) => {
      await tx.review.create({
        data: { bookingId: b.id, authorId: userId, rating: dto.rating, comment: dto.comment?.trim() || null },
      });
      const agg = await tx.review.aggregate({
        where: { booking: { barberId: b.barberId } },
        _avg: { rating: true },
        _count: { rating: true },
      });
      await tx.barber.update({
        where: { id: b.barberId },
        data: { ratingAvg: agg._avg.rating?.toFixed(2) ?? null, ratingCount: agg._count.rating },
      });
    });
    const row = await this.prisma.booking.findUniqueOrThrow({ where: { id: b.id }, include: VIEW_INCLUDE });
    return this.view(row);
  }

  async reschedule(userId: string, bookingId: string, startsAtIso: string) {
    const b = await this.prisma.booking.findUnique({ where: { id: bookingId }, include: { customer: true, service: true } });
    if (!b || b.customer.userId !== userId) throw new NotFoundException('Navbat topilmadi');
    if (b.status !== 'PENDING' && b.status !== 'CONFIRMED') throw new BadRequestException("Bu navbatni ko'chirib bo'lmaydi");

    const startsAt = new Date(startsAtIso);
    const dateKey = dateKeyOf(startsAt);
    const offered = await this.availability.slots({
      barberId: b.barberId,
      dateKey,
      serviceId: b.serviceId,
      excludeBookingId: b.id,
    });
    const startMin = toLocalMinutes(startsAt, dateKey);
    if (!offered.slots.some((s) => s.startMin === startMin)) {
      throw new ConflictException({ code: 'SLOT_UNAVAILABLE', message: "Bu vaqt endi bo'sh emas. Boshqa vaqtni tanlang." });
    }
    try {
      const updated = await this.prisma.booking.update({
        where: { id: b.id },
        data: { startsAt, endsAt: new Date(startsAt.getTime() + b.service.durationMin * 60_000) },
        include: VIEW_INCLUDE,
      });
      await this.notifications.onBookingRescheduled(b.id);
      await this.notifications.onSlotFreed(b.barberId, b.startsAt);
      return this.view(updated);
    } catch (e) {
      if (isOverlapViolation(e)) throw slotTaken();
      throw e;
    }
  }

  // ---------- both sides ----------

  async cancel(actor: AuthUser, bookingId: string) {
    const b = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { customer: true, barber: { include: { shop: { select: { ownerId: true } } } } },
    });
    if (!b) throw new NotFoundException('Navbat topilmadi');
    const byBarber = actor.role === 'BARBER' && canManage(actor.id, b.barber);
    const byOwner = b.customer.userId === actor.id;
    if (!byBarber && !byOwner) throw new ForbiddenException("Bu navbatga ruxsat yo'q");
    if (b.status !== 'PENDING' && b.status !== 'CONFIRMED') throw new BadRequestException("Bu navbatni bekor qilib bo'lmaydi");

    const updated = await this.prisma.booking.update({
      where: { id: b.id },
      data: { status: 'CANCELLED', cancelledAt: new Date() },
      include: VIEW_INCLUDE,
    });
    await this.notifications.onBookingCancelled(b.id, byBarber ? 'barber' : 'client');
    if (b.endsAt > new Date()) await this.notifications.onSlotFreed(b.barberId, b.startsAt);
    return this.view(updated);
  }

  // ---------- barber ----------

  async listForBarber(userId: string, dateKey: string, asBarberId?: string) {
    if (!isDateKey(dateKey)) throw new BadRequestException("Sana noto'g'ri (YYYY-MM-DD)");
    const barber = await this.barberFor(userId, asBarberId);
    const start = localMidnightUtc(dateKey);
    const rows = await this.prisma.booking.findMany({
      where: {
        barberId: barber.id,
        status: { not: 'CANCELLED' },
        startsAt: { gte: start, lt: new Date(start.getTime() + 24 * 3600_000) },
      },
      include: VIEW_INCLUDE,
      orderBy: { startsAt: 'asc' },
    });
    const live = rows.filter((b) => b.status !== 'NO_SHOW');
    const waiting = await this.waitlist.countFor(barber.id, dateKey);
    return {
      date: dateKey,
      bookings: rows.map((b) => this.view(b)),
      summary: { count: live.length, incomeUzs: live.reduce((s, b) => s + b.priceUzs, 0), waiting },
    };
  }

  /** Manual entry: phone call, chat message or a client at the door with a chosen time. */
  async createManual(userId: string, dto: CreateManualBookingDto, asBarberId?: string) {
    const barber = await this.barberFor(userId, asBarberId);
    const phone = this.parsePhone(dto.phone, false);
    const service = await this.serviceOf(barber.id, dto.serviceId);
    const startsAt = new Date(dto.startsAt);
    if (dateKeyOf(startsAt) < dateKeyOf(new Date())) throw new BadRequestException("O'tgan kunga navbat qo'shib bo'lmaydi");
    await this.ensureFree(barber.id, startsAt, service.durationMin);
    return this.createForBarber(barber, service, { name: dto.customerName?.trim() || '', phone }, startsAt, dto.source, dto.notes, userId);
  }

  /** "Hozir keldi": puts the client into the nearest free gap that fits the service. */
  async walkIn(userId: string, dto: WalkInDto, asBarberId?: string) {
    const barber = await this.barberFor(userId, asBarberId);
    const phone = this.parsePhone(dto.phone, false);
    const service = await this.serviceOf(barber.id, dto.serviceId);
    const now = new Date();
    const dateKey = dateKeyOf(now);
    const day = await this.availability.loadDay(barber.id, dateKey);
    const start = nearestFreeStart(day.free, {
      durationMin: service.durationMin,
      bufferMin: barber.bufferMin,
      fromMin: Math.ceil(toLocalMinutes(now, dateKey)),
      granularityMin: 5,
    });
    if (start == null) {
      throw new ConflictException({ code: 'NO_FREE_TIME', message: "Bugun bo'sh vaqt qolmadi." });
    }
    return this.createForBarber(
      barber,
      service,
      { name: dto.customerName?.trim() || 'Ismsiz mijoz', phone },
      fromLocalMinutes(dateKey, start),
      'WALK_IN',
      undefined,
      userId,
    );
  }

  private parsePhone(raw: string | undefined, required: boolean): string | null {
    if (!raw?.trim()) {
      if (required) throw new BadRequestException('Telefon raqamini kiriting');
      return null;
    }
    const phone = normalizePhone(raw);
    if (!phone) throw new BadRequestException("Telefon raqami noto'g'ri. Masalan: +998 90 123 45 67");
    return phone;
  }

  private async createForBarber(
    barber: Barber,
    service: Service,
    who: { name: string; phone: string | null },
    startsAt: Date,
    source: BookingSource,
    notes?: string,
    actorUserId: string = barber.userId,
  ) {
    try {
      const booking = await this.prisma.$transaction(async (tx) => {
        const found = who.phone ? await tx.customer.findFirst({ where: { barberId: barber.id, phone: who.phone } }) : null;
        const customer =
          found ?? (await tx.customer.create({ data: { barberId: barber.id, name: who.name.trim() || 'Ismsiz mijoz', phone: who.phone } }));
        return tx.booking.create({
          data: {
            barberId: barber.id,
            customerId: customer.id,
            serviceId: service.id,
            createdById: actorUserId,
            startsAt,
            endsAt: new Date(startsAt.getTime() + service.durationMin * 60_000),
            status: 'CONFIRMED',
            source,
            priceUzs: service.priceUzs,
            notes,
          },
          include: VIEW_INCLUDE,
        });
      });
      // Front desk / owner added it: the barber hears about it like an online booking.
      await this.notifications.onBookingCreated(booking.id, actorUserId !== barber.userId);
      return this.view(booking);
    } catch (e) {
      if (isOverlapViolation(e)) throw slotTaken();
      throw e;
    }
  }

  async setStatus(userId: string, bookingId: string, status: BookingStatus) {
    const found = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { barber: { include: { shop: { select: { ownerId: true } } } } },
    });
    if (!found || !canManage(userId, found.barber)) throw new NotFoundException('Navbat topilmadi');
    const { barber: _barber, ...b } = found;
    if (status === 'CANCELLED') return this.cancel({ id: userId, role: 'BARBER' }, bookingId);
    if (!TRANSITIONS[b.status].includes(status)) {
      throw new BadRequestException(`${b.status} holatidan ${status} holatiga o'tib bo'lmaydi`);
    }
    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        const row = await tx.booking.update({ where: { id: b.id }, data: { status }, include: VIEW_INCLUDE });
        if (status === 'COMPLETED') {
          await tx.customer.update({
            where: { id: b.customerId },
            data: { visitsCount: { increment: 1 }, lastVisitAt: new Date() },
          });
        }
        return row;
      });
      if (status === 'NO_SHOW' && b.endsAt > new Date()) await this.notifications.onSlotFreed(b.barberId, b.startsAt);
      return this.view(updated);
    } catch (e) {
      if (isOverlapViolation(e)) throw slotTaken(); // e.g. undoing a no-show into a slot that was reused
      throw e;
    }
  }

  /** Used by time-off creation: bookings that would collide with a blocked period. */
  findBlockingBookings(barberId: string, from: Date, to: Date) {
    return this.prisma.booking.findMany({
      where: { barberId, status: { in: ['PENDING', 'CONFIRMED', 'IN_PROGRESS'] }, startsAt: { lt: to }, endsAt: { gt: from } },
      include: { customer: { select: { name: true } } },
      orderBy: { startsAt: 'asc' },
    });
  }
}
