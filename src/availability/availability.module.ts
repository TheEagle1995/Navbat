import { BadRequestException, Controller, Get, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IsUUID, Matches } from 'class-validator';
import { BLOCKING_STATUSES } from '../common/booking-status';
import {
  addDays,
  dateKeyOf,
  fromLocalMinutes,
  isDateKey,
  isoWeekday,
  localMidnightUtc,
  toLocalMinutes,
} from '../common/tz';
import { PrismaService } from '../prisma/prisma.service';
import { computeSlots, freeRanges, Range } from './slots';

export const MAX_ADVANCE_DAYS = 30;

export interface DayLoad {
  working: Range[];
  off: Range[];
  busy: Range[];
  free: Range[];
}

@Injectable()
export class AvailabilityService {
  constructor(private readonly prisma: PrismaService) {}

  assertDateInRange(dateKey: string, now: Date): void {
    if (!isDateKey(dateKey)) throw new BadRequestException("Sana noto'g'ri (YYYY-MM-DD)");
    const today = dateKeyOf(now);
    if (dateKey < today) throw new BadRequestException("O'tgan kunga navbat olib bo'lmaydi");
    if (dateKey > addDays(today, MAX_ADVANCE_DAYS)) {
      throw new BadRequestException(`Navbat ${MAX_ADVANCE_DAYS} kundan keyingi sanaga olinmaydi`);
    }
  }

  /** Loads everything that shapes a barber's day, as minutes since local midnight. */
  async loadDay(
    barberId: string,
    dateKey: string,
    opts: { excludeBookingId?: string; db?: Prisma.TransactionClient } = {},
  ): Promise<DayLoad> {
    const db = opts.db ?? this.prisma;
    const dayStart = localMidnightUtc(dateKey);
    const dayEnd = new Date(dayStart.getTime() + 24 * 3600_000);
    const [hours, timeOff, bookings] = await Promise.all([
      db.workingHours.findMany({ where: { barberId, weekday: isoWeekday(dateKey) } }),
      db.timeOff.findMany({ where: { barberId, startsAt: { lt: dayEnd }, endsAt: { gt: dayStart } } }),
      db.booking.findMany({
        where: {
          barberId,
          status: { in: BLOCKING_STATUSES },
          startsAt: { lt: dayEnd },
          endsAt: { gt: dayStart },
          ...(opts.excludeBookingId ? { id: { not: opts.excludeBookingId } } : {}),
        },
        select: { startsAt: true, endsAt: true },
      }),
    ]);
    const working = hours.map((h) => ({ start: h.startMin, end: h.endMin }));
    const off = timeOff.map((t) => ({ start: toLocalMinutes(t.startsAt, dateKey), end: toLocalMinutes(t.endsAt, dateKey) }));
    const busy = [
      ...off,
      ...bookings.map((b) => ({ start: toLocalMinutes(b.startsAt, dateKey), end: toLocalMinutes(b.endsAt, dateKey) })),
    ];
    return { working, off, busy, free: freeRanges(working, busy) };
  }

  async slots(q: { barberId: string; dateKey: string; serviceId: string; now?: Date; excludeBookingId?: string }) {
    const now = q.now ?? new Date();
    this.assertDateInRange(q.dateKey, now);
    const barber = await this.prisma.barber.findFirst({ where: { id: q.barberId, active: true } });
    if (!barber) throw new NotFoundException('Sartarosh topilmadi');
    const service = await this.prisma.service.findFirst({ where: { id: q.serviceId, barberId: q.barberId, active: true } });
    if (!service) throw new NotFoundException('Xizmat topilmadi');

    const day = await this.loadDay(q.barberId, q.dateKey, { excludeBookingId: q.excludeBookingId });
    const earliestMin = q.dateKey === dateKeyOf(now) ? Math.ceil(toLocalMinutes(now, q.dateKey)) : undefined;
    const starts = computeSlots(day.free, {
      durationMin: service.durationMin,
      bufferMin: barber.bufferMin,
      stepMin: barber.slotStepMin,
      earliestMin,
    });
    return {
      date: q.dateKey,
      durationMin: service.durationMin,
      stepMin: barber.slotStepMin,
      slots: starts.map((m) => ({ startMin: m, startsAt: fromLocalMinutes(q.dateKey, m).toISOString() })),
    };
  }
}

class SlotsQuery {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) date!: string;
  @IsUUID() serviceId!: string;
}

@Controller('barbers/:id/slots')
export class AvailabilityController {
  constructor(private readonly availability: AvailabilityService) {}

  @Get()
  slots(@Param('id', ParseUUIDPipe) id: string, @Query() q: SlotsQuery) {
    return this.availability.slots({ barberId: id, dateKey: q.date, serviceId: q.serviceId });
  }
}

@Module({
  controllers: [AvailabilityController],
  providers: [AvailabilityService],
  exports: [AvailabilityService],
})
export class AvailabilityModule {}
