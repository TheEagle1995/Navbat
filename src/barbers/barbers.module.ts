import { BillingModule } from '../billing/billing.module';
import { NotificationsModule } from '../notifications/notifications.module';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Module,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthModule } from '../auth/auth.module';
import { AuthUser, CurrentUser, JwtAuthGuard, Roles, RolesGuard } from '../auth/auth.guard';
import { CreateManualBookingDto, WalkInDto } from '../bookings/bookings.dto';
import { BookingsModule } from '../bookings/bookings.module';
import { BookingsService } from '../bookings/bookings.service';
import {
  CreateServiceDto,
  CreateTimeOffDto,
  PutWorkingHoursDto,
  RegisterBarberDto,
  UpdateBarberProfileDto,
  UpdateServiceDto,
} from './barbers.dto';
import { BarbersService } from './barbers.service';

@Controller('barbers')
export class BarbersController {
  constructor(private readonly barbers: BarbersService) {}

  @Get()
  list(@Query('q') q?: string) {
    return this.barbers.list(q);
  }

  /** Any signed-in user can become a barber; returns a fresh token carrying the new role. */
  @UseGuards(JwtAuthGuard)
  @Post('register')
  register(@CurrentUser() u: AuthUser, @Body() dto: RegisterBarberDto) {
    return this.barbers.register(u.id, dto);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.barbers.getPublic(id);
  }
}

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('BARBER')
@Controller('me/barber')
export class MeBarberController {
  constructor(
    private readonly barbers: BarbersService,
    private readonly bookings: BookingsService,
  ) {}

  /** `?barberId=` lets a shop owner read a team member's plan settings (read only). */
  @Get()
  profile(@CurrentUser() u: AuthUser, @Query('barberId') as?: string) {
    return this.barbers.getSelf(u.id, as);
  }

  @Patch()
  update(@CurrentUser() u: AuthUser, @Body() dto: UpdateBarberProfileDto) {
    return this.barbers.updateProfile(u.id, dto);
  }

  @Put('working-hours')
  hours(@CurrentUser() u: AuthUser, @Body() dto: PutWorkingHoursDto) {
    return this.barbers.putWorkingHours(u.id, dto);
  }

  @Post('time-off')
  addTimeOff(@CurrentUser() u: AuthUser, @Body() dto: CreateTimeOffDto) {
    return this.barbers.addTimeOff(u.id, dto);
  }

  @Delete('time-off/:id')
  @HttpCode(204)
  removeTimeOff(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.barbers.removeTimeOff(u.id, id);
  }

  @Post('services')
  createService(@CurrentUser() u: AuthUser, @Body() dto: CreateServiceDto) {
    return this.barbers.createService(u.id, dto);
  }

  @Patch('services/:id')
  updateService(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateServiceDto) {
    return this.barbers.updateService(u.id, id, dto);
  }

  @Delete('services/:id')
  @HttpCode(204)
  removeService(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.barbers.removeService(u.id, id);
  }

  /** Seven days at a glance: `from` is a local date (default today). */
  @Get('week')
  week(@CurrentUser() u: AuthUser, @Query('from') from?: string, @Query('barberId') as?: string) {
    return this.barbers.week(u.id, from, as);
  }

  /** The morning Telegram summary as it reads now, and the notification settings. */
  @Get('digest')
  digest(@CurrentUser() u: AuthUser) {
    return this.barbers.digest(u.id);
  }

  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @Post('digest/test')
  digestTest(@CurrentUser() u: AuthUser) {
    return this.barbers.sendDigestNow(u.id);
  }

  /** Daily plan. `date` is a local date, YYYY-MM-DD (Asia/Tashkent). */
  @Get('bookings')
  day(@CurrentUser() u: AuthUser, @Query('date') date: string, @Query('barberId') as?: string) {
    return this.bookings.listForBarber(u.id, date, as);
  }

  @Post('bookings')
  addManual(@CurrentUser() u: AuthUser, @Body() dto: CreateManualBookingDto, @Query('barberId') as?: string) {
    return this.bookings.createManual(u.id, dto, as);
  }

  @Post('walk-in')
  walkIn(@CurrentUser() u: AuthUser, @Body() dto: WalkInDto, @Query('barberId') as?: string) {
    return this.bookings.walkIn(u.id, dto, as);
  }
}

@Module({
  imports: [AuthModule, BookingsModule, NotificationsModule, BillingModule],
  controllers: [BarbersController, MeBarberController],
  providers: [BarbersService],
  exports: [BarbersService],
})
export class BarbersModule {}
