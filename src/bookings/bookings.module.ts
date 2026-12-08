import { Body, Controller, Get, Module, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { AuthUser, CurrentUser, JwtAuthGuard, Roles, RolesGuard } from '../auth/auth.guard';
import { AvailabilityModule } from '../availability/availability.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { WaitlistCoreModule } from '../waitlist/waitlist.module';
import { CreateReviewDto, CreateOnlineBookingDto, RescheduleDto, SetStatusDto } from './bookings.dto';
import { BookingsService } from './bookings.service';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('bookings')
export class BookingsController {
  constructor(private readonly bookings: BookingsService) {}

  @Post()
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateOnlineBookingDto) {
    return this.bookings.createOnline(u.id, dto);
  }

  @Get('me')
  mine(@CurrentUser() u: AuthUser) {
    return this.bookings.listForClient(u.id);
  }

  @Post(':id/reschedule')
  reschedule(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RescheduleDto) {
    return this.bookings.reschedule(u.id, id, dto.startsAt);
  }

  @Post(':id/review')
  review(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateReviewDto) {
    return this.bookings.review(u.id, id, dto);
  }

  @Post(':id/cancel')
  cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.bookings.cancel(u, id);
  }

  @Roles('BARBER')
  @Patch(':id/status')
  status(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SetStatusDto) {
    return this.bookings.setStatus(u.id, id, dto.status);
  }
}

@Module({
  imports: [AvailabilityModule, NotificationsModule, WaitlistCoreModule],
  controllers: [BookingsController],
  providers: [BookingsService],
  exports: [BookingsService],
})
export class BookingsModule {}
