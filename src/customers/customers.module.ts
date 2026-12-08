import { Body, Controller, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Query, UseGuards } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IsOptional, IsString, Length, MaxLength } from 'class-validator';
import { AuthUser, CurrentUser, JwtAuthGuard, Roles, RolesGuard } from '../auth/auth.guard';
import { resolveActingBarber } from '../common/acting-barber';
import { PrismaService } from '../prisma/prisma.service';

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
    const term = q?.trim();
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
      include: {
        user: { select: { telegramId: true } },
        bookings: { where: { status: 'COMPLETED' }, orderBy: { startsAt: 'desc' }, take: 5, include: { service: { select: { name: true } } } },
      },
    });
    if (!c) throw new NotFoundException('Mijoz topilmadi');
    const noShowCount = await this.prisma.booking.count({ where: { barberId, customerId: id, status: 'NO_SHOW' } });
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
      history: c.bookings.map((b) => ({ id: b.id, startsAt: b.startsAt, service: b.service.name, serviceId: b.serviceId })),
    };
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
