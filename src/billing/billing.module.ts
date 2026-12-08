import { Body, Controller, Get, Headers, HttpCode, Module, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { AuthUser, CurrentUser, JwtAuthGuard, Roles, RolesGuard } from '../auth/auth.guard';
import { BillingService } from './billing.service';
import { ClickRequest, ClickService } from './click.service';
import { PaymeService, RpcRequest } from './payme.service';
import { PERIOD_OPTIONS } from './plans';

export class CheckoutDto {
  @IsIn(PERIOD_OPTIONS as unknown as number[]) months!: number;
  @IsOptional() @IsIn(['PAYME', 'CLICK']) provider?: 'PAYME' | 'CLICK';
}
export class ManualActivateDto {
  @IsInt() @Min(1) @Max(24) months!: number;
  @IsInt() @Min(0) amountUzs!: number;
}

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('BARBER')
@Controller('me/shop/subscription')
export class SubscriptionController {
  constructor(private readonly billing: BillingService) {}

  @Get()
  overview(@CurrentUser() u: AuthUser) {
    return this.billing.overview(u.id);
  }

  @Post('checkout')
  checkout(@CurrentUser() u: AuthUser, @Body() dto: CheckoutDto) {
    return this.billing.checkout(u.id, dto.months, dto.provider ?? 'PAYME');
  }

  /** The app polls this after returning from Payme. */
  @Get('payments/:id')
  payment(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.billing.paymentStatus(u.id, id);
  }
}

/** Payme calls this; it authenticates with Basic auth, not with our JWT. */
@SkipThrottle()
@Controller('payments')
export class PaymeController {
  constructor(private readonly payme: PaymeService) {}

  @Post('payme')
  @HttpCode(200)
  rpc(@Headers('authorization') auth: string | undefined, @Body() body: RpcRequest) {
    return this.payme.handle(auth, body);
  }
}

/** Click calls these with form posts; requests are authenticated by sign_string. */
@SkipThrottle()
@Controller('payments/click')
export class ClickController {
  constructor(private readonly click: ClickService) {}

  @Post('prepare')
  @HttpCode(200)
  prepare(@Body() body: ClickRequest) {
    return this.click.prepare(body);
  }

  @Post('complete')
  @HttpCode(200)
  complete(@Body() body: ClickRequest) {
    return this.click.complete(body);
  }
}

/** Cash or transfer payments, recorded by staff. */
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
@Controller('admin/shops')
export class AdminBillingController {
  constructor(private readonly billing: BillingService) {}

  @Post(':id/subscription')
  activate(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ManualActivateDto) {
    return this.billing.manualActivate(u.id, id, dto.months, dto.amountUzs);
  }
}

@Module({
  controllers: [SubscriptionController, PaymeController, ClickController, AdminBillingController],
  providers: [BillingService, PaymeService, ClickService],
  exports: [BillingService],
})
export class BillingModule {}
