import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Barber, Prisma, Shop } from '@prisma/client';
import { IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';
import { randomInt } from 'node:crypto';
import { Throttle } from '@nestjs/throttler';
import { AuthUser, CurrentUser, JwtAuthGuard, Roles, RolesGuard } from '../auth/auth.guard';
import { AvailabilityModule, AvailabilityService } from '../availability/availability.module';
import { addDays, dateKeyOf, isDateKey, localMidnightUtc, toLocalMinutes } from '../common/tz';
import { BillingModule } from '../billing/billing.module';
import { BillingService } from '../billing/billing.service';
import { proState } from '../billing/plans';
import { assertShopPro } from '../billing/pro';
import { PrismaService } from '../prisma/prisma.service';

/* ---------- dto ---------- */
export class CreateShopDto {
  @IsString() @Length(2, 80) name!: string;
  @IsOptional() @IsString() @Length(2, 60) city?: string;
  @IsOptional() @IsString() @MaxLength(200) address?: string;
}
export class UpdateShopDto {
  @IsOptional() @IsString() @Length(2, 80) name?: string;
  @IsOptional() @IsString() @Length(2, 60) city?: string;
  @IsOptional() @IsString() @MaxLength(200) address?: string;
}
export class JoinShopDto {
  @IsString() @Matches(/^[A-Za-z0-9]{6,12}$/) code!: string;
}

/* No 0/O, 1/I/L: the code is read aloud and typed by hand. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LEN = 8;
const MAX_STATS_DAYS = 92;
const MAX_BARBERS = 30;

function newCode(): string {
  let s = '';
  for (let i = 0; i < CODE_LEN; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return s;
}

type Ctx = { barber: Barber; shop: Shop | null; isOwner: boolean };

@Injectable()
export class ShopsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly availability: AvailabilityService,
    private readonly billing: BillingService,
  ) {}

  private async ctx(userId: string): Promise<Ctx> {
    const barber = await this.prisma.barber.findUnique({ where: { userId }, include: { shop: true } });
    if (!barber) throw new ForbiddenException('Sartarosh profili topilmadi');
    return { barber, shop: barber.shop, isOwner: barber.shop?.ownerId === userId };
  }

  private async owned(userId: string): Promise<Shop> {
    const c = await this.ctx(userId);
    if (!c.shop) throw new NotFoundException("Siz hali sartaroshxonaga a'zo emassiz");
    if (!c.isOwner) throw new ForbiddenException('Bu amal faqat sartaroshxona egasi uchun');
    return c.shop;
  }

  /** Retries on the (unlikely) unique collision. 31^8 ≈ 8.5e11 codes. */
  private async withFreshCode<T>(fn: (code: string) => Promise<T>): Promise<T> {
    for (let i = 0; i < 5; i++) {
      try {
        return await fn(newCode());
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue;
        throw e;
      }
    }
    throw new ConflictException("Kod yaratib bo'lmadi, qayta urinib ko'ring");
  }

  async mine(userId: string) {
    const c = await this.ctx(userId);
    if (!c.shop) return null;
    const barbers = await this.prisma.barber.findMany({
      where: { shopId: c.shop.id },
      include: { _count: { select: { services: { where: { active: true } } } } },
      orderBy: { createdAt: 'asc' },
    });
    const sub = await this.prisma.subscription.findUnique({ where: { shopId: c.shop.id } });
    const pro = proState(sub);
    return {
      id: c.shop.id,
      pro: { status: pro.status, activeUntil: pro.activeUntil, daysLeft: pro.daysLeft },
      name: c.shop.name,
      city: c.shop.city,
      address: c.shop.address,
      role: c.isOwner ? ('owner' as const) : ('member' as const),
      inviteCode: c.isOwner ? c.shop.inviteCode : null,
      barbers: barbers.map((b) => ({
        id: b.id,
        displayName: b.displayName,
        isMe: b.id === c.barber.id,
        isOwner: b.userId === c.shop!.ownerId,
        active: b.active,
        servicesCount: b._count.services,
        ratingAvg: b.ratingAvg,
        ratingCount: b.ratingCount,
      })),
    };
  }

  async create(userId: string, dto: CreateShopDto) {
    const c = await this.ctx(userId);
    if (c.shop) throw new ConflictException({ code: 'ALREADY_IN_SHOP', message: "Siz allaqachon sartaroshxonaga a'zosiz" });
    await this.withFreshCode((inviteCode) =>
      this.prisma.$transaction(async (tx) => {
        const shop = await tx.shop.create({
          data: { name: dto.name.trim(), city: dto.city?.trim() || 'Toshkent', address: dto.address?.trim() || null, ownerId: userId, inviteCode },
        });
        await tx.barber.update({ where: { id: c.barber.id }, data: { shopId: shop.id } });
        await this.billing.startTrial(shop.id, userId, tx);
      }),
    );
    return this.mine(userId);
  }

  async update(userId: string, dto: UpdateShopDto) {
    const shop = await this.owned(userId);
    await this.prisma.shop.update({
      where: { id: shop.id },
      data: {
        ...(dto.name ? { name: dto.name.trim() } : {}),
        ...(dto.city ? { city: dto.city.trim() } : {}),
        ...(dto.address !== undefined ? { address: dto.address.trim() || null } : {}),
      },
    });
    return this.mine(userId);
  }

  async rotateInvite(userId: string) {
    const shop = await this.owned(userId);
    await assertShopPro(this.prisma, shop.id, "Ustalarni taklif qilish Pro obunada ishlaydi. Obunani yangilang.");
    await this.withFreshCode((inviteCode) => this.prisma.shop.update({ where: { id: shop.id }, data: { inviteCode } }));
    return this.mine(userId);
  }

  async join(userId: string, dto: JoinShopDto) {
    const c = await this.ctx(userId);
    if (c.shop) throw new ConflictException({ code: 'ALREADY_IN_SHOP', message: "Avval hozirgi sartaroshxonadan chiqing" });
    const shop = await this.prisma.shop.findUnique({ where: { inviteCode: dto.code.toUpperCase() } });
    if (!shop) throw new NotFoundException({ code: 'BAD_CODE', message: "Kod noto'g'ri yoki eskirgan. Egasidan yangi kod so'rang." });
    await assertShopPro(this.prisma, shop.id, "Bu sartaroshxonaning Pro obunasi tugagan. Egasidan obunani yangilashni so'rang.");
    const size = await this.prisma.barber.count({ where: { shopId: shop.id } });
    if (size >= MAX_BARBERS) throw new BadRequestException("Sartaroshxonada joy qolmagan");
    // A Play plan covers a fixed team size; the owner upgrades the plan to add more barbers.
    const sub = await this.prisma.subscription.findUnique({ where: { shopId: shop.id }, select: { seatsLimit: true } });
    if (sub?.seatsLimit != null && size >= sub.seatsLimit)
      throw new BadRequestException({ code: 'SEATS_FULL', message: "Obuna rejasidagi ustalar soni to'lgan. Egasidan rejani kattaroq jamoaga o'tkazishni so'rang." });
    await this.prisma.barber.update({ where: { id: c.barber.id }, data: { shopId: shop.id } });
    return this.mine(userId);
  }

  async leave(userId: string): Promise<void> {
    const c = await this.ctx(userId);
    if (!c.shop) throw new NotFoundException("Siz sartaroshxonaga a'zo emassiz");
    if (c.isOwner) {
      const others = await this.prisma.barber.count({ where: { shopId: c.shop.id, id: { not: c.barber.id } } });
      if (others > 0) throw new BadRequestException("Egasi jamoada boshqa ustalar bor ekan chiqa olmaydi. Avval ularni chiqaring.");
      await this.prisma.$transaction([
        this.prisma.barber.update({ where: { id: c.barber.id }, data: { shopId: null } }),
        this.prisma.shop.update({ where: { id: c.shop.id }, data: { inviteCode: null } }),
      ]);
      return;
    }
    await this.prisma.barber.update({ where: { id: c.barber.id }, data: { shopId: null } });
  }

  async removeBarber(userId: string, barberId: string): Promise<void> {
    const shop = await this.owned(userId);
    const b = await this.prisma.barber.findFirst({ where: { id: barberId, shopId: shop.id } });
    if (!b) throw new NotFoundException('Usta topilmadi');
    if (b.userId === shop.ownerId) throw new BadRequestException("O'zingizni chiqara olmaysiz");
    await this.prisma.barber.update({ where: { id: b.id }, data: { shopId: null } });
  }

  /** The whole shop on one day: per barber bookings, money, free time left and who is in the chair. */
  async day(userId: string, dateKey: string) {
    if (!isDateKey(dateKey)) throw new BadRequestException("Sana noto'g'ri (YYYY-MM-DD)");
    const shop = await this.owned(userId);
    await assertShopPro(this.prisma, shop.id);
    const now = new Date();
    const isToday = dateKey === dateKeyOf(now);
    const nowMin = isToday ? Math.ceil(toLocalMinutes(now, dateKey)) : 0;
    const start = localMidnightUtc(dateKey);
    const barbers = await this.prisma.barber.findMany({
      where: { shopId: shop.id, active: true },
      include: {
        bookings: {
          where: { status: { not: 'CANCELLED' }, startsAt: { gte: start, lt: new Date(start.getTime() + 864e5) } },
          include: { customer: { select: { name: true } }, service: { select: { name: true } } },
          orderBy: { startsAt: 'asc' },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
    const rows = await Promise.all(
      barbers.map(async (b) => {
        const load = await this.availability.loadDay(b.id, dateKey);
        const free = load.free
          .map((r) => ({ start: Math.max(r.start, nowMin), end: r.end }))
          .filter((r) => r.end > r.start);
        const live = b.bookings.filter((x) => x.status !== 'NO_SHOW');
        return {
          barber: { id: b.id, displayName: b.displayName },
          working: load.working,
          freeMin: free.reduce((s, r) => s + r.end - r.start, 0),
          summary: {
            count: live.length,
            done: live.filter((x) => x.status === 'COMPLETED').length,
            noShow: b.bookings.length - live.length,
            incomeUzs: live.reduce((s, x) => s + x.priceUzs, 0),
          },
          bookings: b.bookings.map((x) => ({
            id: x.id,
            startMin: toLocalMinutes(x.startsAt, dateKey),
            endMin: toLocalMinutes(x.endsAt, dateKey),
            status: x.status,
            source: x.source,
            customer: x.customer.name,
            service: x.service.name,
          })),
        };
      }),
    );
    return {
      date: dateKey,
      totals: {
        count: rows.reduce((s, r) => s + r.summary.count, 0),
        incomeUzs: rows.reduce((s, r) => s + r.summary.incomeUzs, 0),
        freeMin: rows.reduce((s, r) => s + r.freeMin, 0),
      },
      barbers: rows,
    };
  }

  /** Completed-work money and reliability per barber over [from, to] (local dates, inclusive). */
  async stats(userId: string, from: string, to: string) {
    if (!isDateKey(from) || !isDateKey(to) || from > to) throw new BadRequestException("Sana oralig'i noto'g'ri");
    if (addDays(from, MAX_STATS_DAYS) < to) throw new BadRequestException(`Oraliq ${MAX_STATS_DAYS} kundan oshmasin`);
    const shop = await this.owned(userId);
    await assertShopPro(this.prisma, shop.id);
    const gte = localMidnightUtc(from);
    const lt = localMidnightUtc(addDays(to, 1));
    const barbers = await this.prisma.barber.findMany({ where: { shopId: shop.id }, orderBy: { createdAt: 'asc' } });
    const ids = barbers.map((b) => b.id);
    const [grouped, online, newCustomers] = await Promise.all([
      this.prisma.booking.groupBy({
        by: ['barberId', 'status'],
        where: { barberId: { in: ids }, startsAt: { gte, lt } },
        _count: { _all: true },
        _sum: { priceUzs: true },
      }),
      this.prisma.booking.groupBy({
        by: ['barberId'],
        where: { barberId: { in: ids }, startsAt: { gte, lt }, source: 'ONLINE', status: { not: 'CANCELLED' } },
        _count: { _all: true },
      }),
      this.prisma.customer.groupBy({
        by: ['barberId'],
        where: { barberId: { in: ids }, createdAt: { gte, lt } },
        _count: { _all: true },
      }),
    ]);
    const rows = barbers.map((b) => {
      const g = (st: string) => grouped.find((x) => x.barberId === b.id && x.status === st);
      const completed = g('COMPLETED')?._count._all ?? 0;
      const noShow = g('NO_SHOW')?._count._all ?? 0;
      const cancelled = g('CANCELLED')?._count._all ?? 0;
      const booked = grouped.filter((x) => x.barberId === b.id && x.status !== 'CANCELLED').reduce((s, x) => s + x._count._all, 0);
      return {
        barber: { id: b.id, displayName: b.displayName, ratingAvg: b.ratingAvg, ratingCount: b.ratingCount },
        completed,
        incomeUzs: g('COMPLETED')?._sum.priceUzs ?? 0,
        noShow,
        cancelled,
        booked,
        onlineShare: booked ? (online.find((x) => x.barberId === b.id)?._count._all ?? 0) / booked : 0,
        newCustomers: newCustomers.find((x) => x.barberId === b.id)?._count._all ?? 0,
      };
    });
    const sum = (k: 'completed' | 'incomeUzs' | 'noShow' | 'cancelled' | 'booked' | 'newCustomers') => rows.reduce((s, r) => s + r[k], 0);
    return {
      from,
      to,
      totals: {
        completed: sum('completed'),
        incomeUzs: sum('incomeUzs'),
        noShow: sum('noShow'),
        cancelled: sum('cancelled'),
        booked: sum('booked'),
        newCustomers: sum('newCustomers'),
        avgTicketUzs: sum('completed') ? Math.round(sum('incomeUzs') / sum('completed')) : 0,
      },
      barbers: rows.sort((a, b) => b.incomeUzs - a.incomeUzs),
    };
  }
}

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('BARBER')
@Controller('me/shop')
export class ShopsController {
  constructor(private readonly shops: ShopsService) {}

  @Get()
  mine(@CurrentUser() u: AuthUser) {
    return this.shops.mine(u.id);
  }

  @Post()
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateShopDto) {
    return this.shops.create(u.id, dto);
  }

  @Patch()
  update(@CurrentUser() u: AuthUser, @Body() dto: UpdateShopDto) {
    return this.shops.update(u.id, dto);
  }

  @Post('invite')
  rotate(@CurrentUser() u: AuthUser) {
    return this.shops.rotateInvite(u.id);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('join')
  join(@CurrentUser() u: AuthUser, @Body() dto: JoinShopDto) {
    return this.shops.join(u.id, dto);
  }

  @Post('leave')
  @HttpCode(204)
  leave(@CurrentUser() u: AuthUser) {
    return this.shops.leave(u.id);
  }

  @Delete('barbers/:id')
  @HttpCode(204)
  remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.shops.removeBarber(u.id, id);
  }

  @Get('day')
  day(@CurrentUser() u: AuthUser, @Query('date') date: string) {
    return this.shops.day(u.id, date);
  }

  @Get('stats')
  stats(@CurrentUser() u: AuthUser, @Query('from') from: string, @Query('to') to: string) {
    return this.shops.stats(u.id, from, to);
  }
}

@Module({
  imports: [AvailabilityModule, BillingModule],
  controllers: [ShopsController],
  providers: [ShopsService],
})
export class ShopsModule {}
