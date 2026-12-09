import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsUUID, Matches, Max, Min } from 'class-validator';
import { AuthUser, CurrentUser, JwtAuthGuard } from '../auth/auth.guard';
import { AvailabilityModule, AvailabilityService } from '../availability/availability.module';
import { dateKeyOf } from '../common/tz';
import { PrismaService } from '../prisma/prisma.service';

export const MAX_ACTIVE_WAITLIST = 3;
/** A client is not pinged about the same entry more often than this. */
const NOTIFY_COOLDOWN_MS = 30 * 60_000;

export class JoinWaitlistDto {
  @IsUUID() barberId!: string;
  @IsUUID() serviceId!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) date!: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1439) fromMin?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1440) toMin?: number;
}

export interface WaitlistMatch {
  entryId: string;
  telegramId: bigint;
  /** The client's app language, for the message text. */
  locale: string;
  barberId: string;
  barberName: string;
  serviceId: string;
  serviceName: string;
  dateKey: string;
  startMin: number;
}

@Injectable()
export class WaitlistService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly availability: AvailabilityService,
  ) {}

  private view(e: {
    id: string;
    dateKey: string;
    fromMin: number;
    toMin: number;
    notifiedAt: Date | null;
    barber: { id: string; displayName: string };
    service: { id: string; name: string; durationMin: number };
  }) {
    return {
      id: e.id,
      date: e.dateKey,
      fromMin: e.fromMin,
      toMin: e.toMin,
      notifiedAt: e.notifiedAt,
      barber: { id: e.barber.id, displayName: e.barber.displayName },
      service: { id: e.service.id, name: e.service.name, durationMin: e.service.durationMin },
    };
  }

  private readonly include = {
    barber: { select: { id: true, displayName: true } },
    service: { select: { id: true, name: true, durationMin: true } },
  } as const;

  async join(userId: string, dto: JoinWaitlistDto) {
    this.availability.assertDateInRange(dto.date, new Date());
    const fromMin = dto.fromMin ?? 0;
    const toMin = dto.toMin ?? 1440;
    const service = await this.prisma.service.findFirst({
      where: { id: dto.serviceId, barberId: dto.barberId, active: true, barber: { active: true } },
    });
    if (!service) throw new NotFoundException('Xizmat topilmadi');
    if (toMin - fromMin < service.durationMin) {
      throw new BadRequestException('Tanlangan oraliq xizmat davomiyligidan qisqa');
    }

    const today = dateKeyOf(new Date());
    const existing = await this.prisma.waitlistEntry.findFirst({
      where: { userId, barberId: dto.barberId, dateKey: dto.date, status: 'ACTIVE' },
    });
    if (existing) {
      const row = await this.prisma.waitlistEntry.update({
        where: { id: existing.id },
        data: { serviceId: service.id, fromMin, toMin, notifiedAt: null },
        include: this.include,
      });
      return this.view(row);
    }
    const active = await this.prisma.waitlistEntry.count({ where: { userId, status: 'ACTIVE', dateKey: { gte: today } } });
    if (active >= MAX_ACTIVE_WAITLIST) {
      throw new BadRequestException(`Bir vaqtda ${MAX_ACTIVE_WAITLIST} tadan ortiq kutish ro'yxatida turib bo'lmaydi`);
    }
    const row = await this.prisma.waitlistEntry.create({
      data: { userId, barberId: dto.barberId, serviceId: service.id, dateKey: dto.date, fromMin, toMin },
      include: this.include,
    });
    return this.view(row);
  }

  async mine(userId: string) {
    const rows = await this.prisma.waitlistEntry.findMany({
      where: { userId, status: 'ACTIVE', dateKey: { gte: dateKeyOf(new Date()) } },
      include: this.include,
      orderBy: [{ dateKey: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map((r) => this.view(r));
  }

  async leave(userId: string, id: string): Promise<void> {
    const res = await this.prisma.waitlistEntry.updateMany({
      where: { id, userId, status: 'ACTIVE' },
      data: { status: 'CANCELLED' },
    });
    if (!res.count) throw new NotFoundException('Topilmadi');
  }

  /** Called after the client books with this barber on this day: the wait is over. */
  async markBooked(userId: string, barberId: string, dateKey: string): Promise<void> {
    await this.prisma.waitlistEntry.updateMany({
      where: { userId, barberId, dateKey, status: 'ACTIVE' },
      data: { status: 'BOOKED' },
    });
  }

  countFor(barberId: string, dateKey: string): Promise<number> {
    return this.prisma.waitlistEntry.count({ where: { barberId, dateKey, status: 'ACTIVE' } });
  }

  /**
   * Entries on this barber's day that now have a free slot inside their window and were not
   * pinged recently. Oldest entries come first; all of them are told, the first to book wins.
   */
  async findMatches(barberId: string, dateKey: string, now = new Date()): Promise<WaitlistMatch[]> {
    if (dateKey < dateKeyOf(now)) return [];
    const entries = await this.prisma.waitlistEntry.findMany({
      where: {
        barberId,
        dateKey,
        status: 'ACTIVE',
        OR: [{ notifiedAt: null }, { notifiedAt: { lt: new Date(now.getTime() - NOTIFY_COOLDOWN_MS) } }],
        user: { telegramId: { not: null } },
      },
      include: { user: { select: { telegramId: true, locale: true } }, barber: { select: { displayName: true } }, service: true },
      orderBy: { createdAt: 'asc' },
    });
    const slotsByService = new Map<string, number[]>();
    const out: WaitlistMatch[] = [];
    for (const e of entries) {
      let starts = slotsByService.get(e.serviceId);
      if (!starts) {
        try {
          const r = await this.availability.slots({ barberId, dateKey, serviceId: e.serviceId, now });
          starts = r.slots.map((s) => s.startMin);
        } catch {
          starts = []; // service removed, day out of range, barber inactive
        }
        slotsByService.set(e.serviceId, starts);
      }
      const hit = starts.find((m) => m >= e.fromMin && m + e.service.durationMin <= e.toMin);
      if (hit === undefined || !e.user.telegramId) continue;
      out.push({
        entryId: e.id,
        telegramId: e.user.telegramId,
        locale: e.user.locale ?? 'uz',
        barberId,
        barberName: e.barber.displayName,
        serviceId: e.serviceId,
        serviceName: e.service.name,
        dateKey,
        startMin: hit,
      });
    }
    return out;
  }

  async markNotified(entryId: string): Promise<void> {
    await this.prisma.waitlistEntry.update({ where: { id: entryId }, data: { notifiedAt: new Date() } });
  }
}

@UseGuards(JwtAuthGuard)
@Controller('waitlist')
export class WaitlistController {
  constructor(private readonly waitlist: WaitlistService) {}

  @Post()
  join(@CurrentUser() u: AuthUser, @Body() dto: JoinWaitlistDto) {
    return this.waitlist.join(u.id, dto);
  }

  @Get('me')
  mine(@CurrentUser() u: AuthUser) {
    return this.waitlist.mine(u.id);
  }

  @Delete(':id')
  @HttpCode(204)
  leave(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.waitlist.leave(u.id, id);
  }
}

/** Service only: used by the worker and by other modules. */
@Module({
  imports: [AvailabilityModule],
  providers: [WaitlistService],
  exports: [WaitlistService],
})
export class WaitlistCoreModule {}

@Module({
  imports: [WaitlistCoreModule],
  controllers: [WaitlistController],
})
export class WaitlistModule {}
