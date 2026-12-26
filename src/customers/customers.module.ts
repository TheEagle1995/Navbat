import { Body, Controller, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Query, UseGuards } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IsOptional, IsString, Length, MaxLength } from 'class-validator';
import { AuthUser, CurrentUser, JwtAuthGuard, Roles, RolesGuard } from '../auth/auth.guard';
import { resolveActingBarber } from '../common/acting-barber';
import { PrismaService } from '../prisma/prisma.service';
import { addDays, dateKeyOf } from '../common/tz';
import { habitOf } from './habit';

export class UpdateCustomerDto {
  @IsOptional() @IsString() @Length(1, 80) name?: string;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
  @IsOptional() @IsString() @MaxLength(200) preferredStyle?: string;
}

@Injectable()
export class CustomersService {
  constructor(private readonly prisma: PrismaService) {}

  private async barberId(userId: string, asBarberId?: string): Promise<string> {
    return (await resolveActingBarber(this.prisma, userId, asBarberId)).id;
  }

  async list(userId: string, q?: string, asBarberId?: string) {
    const barberId = await this.barberId(userId, asBarberId);
    const term = q?.trim().slice(0, 80);
    const digits = term?.replace(/\D/g, '') ?? '';
    const where: Prisma.CustomerWhereInput = {
      barberId,
      ...(term
        ? { OR: [{ name: { contains: term, mode: 'insensitive' } }, ...(digits.length >= 3 ? [{ phone: { contains: digits } }] : [])] }
        : {}),
    };
    const rows = await this.prisma.customer.findMany({
      where,
      include: { user: { select: { telegramId: true } } },
      orderBy: [{ visitsCount: 'desc' }, { name: 'asc' }],
      take: 100,
    });
    const misses = await this.prisma.booking.groupBy({
      by: ['customerId'],
      where: { barberId, status: 'NO_SHOW', customerId: { in: rows.map((r) => r.id) } },
      _count: { _all: true },
    });
    const missOf = new Map(misses.map((m) => [m.customerId, m._count._all]));
    return rows.map((c) => ({
      noShowCount: missOf.get(c.id) ?? 0,
      id: c.id,
      name: c.name,
      phone: c.phone,
      notes: c.notes,
      preferredStyle: c.preferredStyle,
      visitsCount: c.visitsCount,
      lastVisitAt: c.lastVisitAt,
      reminderChannel: c.user?.telegramId ? 'TELEGRAM' : c.phone ? 'SMS' : null,
    }));
  }

  async detail(userId: string, id: string, asBarberId?: string) {
    const barberId = await this.barberId(userId, asBarberId);
    const c = await this.prisma.customer.findFirst({
      where: { id, barberId },
      include: { user: { select: { telegramId: true } } },
    });
    if (!c) throw new NotFoundException('Mijoz topilmadi');
    const [noShowCount, done, recent] = await Promise.all([
      this.prisma.booking.count({ where: { barberId, customerId: id, status: 'NO_SHOW' } }),
      this.prisma.booking.findMany({
        where: { barberId, customerId: id, status: 'COMPLETED' },
        orderBy: { startsAt: 'desc' },
        take: 40,
        select: { id: true, startsAt: true, serviceId: true, service: { select: { name: true } } },
      }),
      this.prisma.booking.findMany({
        where: { barberId, customerId: id, status: { not: 'CANCELLED' } },
        orderBy: { startsAt: 'desc' },
        take: 12,
        select: { id: true, startsAt: true, status: true, source: true, serviceId: true, service: { select: { name: true } } },
      }),
    ]);
    const habit = habitOf(done.map((b) => ({ startsAt: b.startsAt, serviceId: b.serviceId, service: b.service.name })), dateKeyOf(new Date()));
    return {
      noShowCount,
      id: c.id,
      name: c.name,
      phone: c.phone,
      notes: c.notes,
      preferredStyle: c.preferredStyle,
      visitsCount: c.visitsCount,
      lastVisitAt: c.lastVisitAt,
      reminderChannel: c.user?.telegramId ? 'TELEGRAM' : c.phone ? 'SMS' : null,
      telegram: c.user?.telegramId != null,
      habit,
      /** Last completed visits, newest first (the add sheet reads [0] for "same as last time"). */
      history: done.slice(0, 5).map((b) => ({ id: b.id, startsAt: b.startsAt, service: b.service.name, serviceId: b.serviceId })),
      /** Every recent booking, upcoming ones too, with how it was made. */
      visits: recent.map((b) => ({ id: b.id, startsAt: b.startsAt, status: b.status, source: b.source, service: b.service.name, serviceId: b.serviceId })),
    };
  }

  /**
   * Regular clients who are due back (or overdue) and have nothing booked: the people to
   * call when a day has free windows. Needs three visits to know someone's rhythm.
   */
  async due(userId: string, asBarberId?: string) {
    const barberId = await this.barberId(userId, asBarberId);
    const now = new Date();
    const today = dateKeyOf(now);
    const visits = await this.prisma.booking.findMany({
      where: { barberId, status: 'COMPLETED', startsAt: { gte: new Date(now.getTime() - 400 * 864e5) } },
      select: { customerId: true, startsAt: true, serviceId: true, service: { select: { name: true } } },
    });
    const byCustomer = new Map<string, { startsAt: Date; serviceId: string; service: string }[]>();
    for (const v of visits) {
      const list = byCustomer.get(v.customerId) ?? [];
      list.push({ startsAt: v.startsAt, serviceId: v.serviceId, service: v.service.name });
      byCustomer.set(v.customerId, list);
    }
    const candidates = [...byCustomer.entries()]
      .map(([customerId, list]) => ({ customerId, habit: habitOf(list, today) }))
      .filter((x) => x.habit.dueInDays != null && x.habit.dueInDays <= 3 && x.habit.dueInDays >= -Math.max(30, 2 * (x.habit.intervalDays ?? 0)));
    if (!candidates.length) return [];
    const ids = candidates.map((x) => x.customerId);
    const [customers, booked] = await Promise.all([
      this.prisma.customer.findMany({ where: { id: { in: ids }, barberId }, include: { user: { select: { telegramId: true } } } }),
      this.prisma.booking.findMany({
        where: { barberId, customerId: { in: ids }, status: { in: ['PENDING', 'CONFIRMED'] }, startsAt: { gte: now } },
        select: { customerId: true },
      }),
    ]);
    const hasNext = new Set(booked.map((b) => b.customerId));
    const byId = new Map(customers.map((c) => [c.id, c]));
    return candidates
      .filter((x) => !hasNext.has(x.customerId) && byId.has(x.customerId))
      .sort((a, b) => a.habit.dueInDays! - b.habit.dueInDays!)
      .slice(0, 30)
      .map(({ customerId, habit }) => {
        const c = byId.get(customerId)!;
        return {
          id: c.id,
          name: c.name,
          phone: c.phone,
          telegram: c.user?.telegramId != null,
          lastVisitAt: c.lastVisitAt,
          visitsCount: c.visitsCount,
          habit,
          suggestOn: habit.nextDueOn && habit.nextDueOn > today ? habit.nextDueOn : addDays(today, 0),
        };
      });
  }

  async update(userId: string, id: string, dto: UpdateCustomerDto, asBarberId?: string) {
    const barberId = await this.barberId(userId, asBarberId);
    const res = await this.prisma.customer.updateMany({ where: { id, barberId }, data: dto });
    if (!res.count) throw new NotFoundException('Mijoz topilmadi');
    return this.detail(userId, id, asBarberId);
  }
}

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('BARBER')
@Controller('me/barber/customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  list(@CurrentUser() u: AuthUser, @Query('q') q?: string, @Query('barberId') as?: string) {
    return this.customers.list(u.id, q, as);
  }

  /** Regulars who are due back and have nothing booked. Declared before ':id'. */
  @Get('due')
  due(@CurrentUser() u: AuthUser, @Query('barberId') as?: string) {
    return this.customers.due(u.id, as);
  }

  @Get(':id')
  detail(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('barberId') as?: string) {
    return this.customers.detail(u.id, id, as);
  }

  @Patch(':id')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCustomerDto, @Query('barberId') as?: string) {
    return this.customers.update(u.id, id, dto, as);
  }
}

@Module({ controllers: [CustomersController], providers: [CustomersService] })
export class CustomersModule {}
