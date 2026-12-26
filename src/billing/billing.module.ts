import { Body, Controller, ForbiddenException, Get, Headers, HttpCode, Module, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'crypto';
import { SkipThrottle } from '@nestjs/throttler';
import { IsIn, IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { AuthUser, CurrentUser, JwtAuthGuard, Roles, RolesGuard } from '../auth/auth.guard';
import { BillingService } from './billing.service';
import { ClickRequest, ClickService } from './click.service';
import { PaymeService, RpcRequest } from './payme.service';
import { GooglePlayClient } from './google-play.client';
import { PLAY_TIERS, RtdnPush } from './play';
import { PERIOD_OPTIONS } from './plans';

export class CheckoutDto {
  @IsIn(PERIOD_OPTIONS as unknown as number[]) months!: number;
  @IsOptional() @IsIn(['PAYME', 'CLICK']) provider?: 'PAYME' | 'CLICK';
}
export class GooglePurchaseDto {
  @IsIn(PLAY_TIERS.map((t) => t.productId)) productId!: string;
  @IsString() @Length(10, 512) purchaseToken!: string;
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

  /** The Play app reports a purchase or a restored one; the server verifies it with Google. */
  @Post('google')
  google(@CurrentUser() u: AuthUser, @Body() dto: GooglePurchaseDto) {
    return this.billing.applyGoogle(u.id, dto.productId, dto.purchaseToken);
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
  rpc(@Headers('authorization') auth: string | undefined, @Body() body: RpcRequest | undefined) {
    return this.payme.handle(auth, body ?? null);
  }
}

/** Click calls these with form posts; requests are authenticated by sign_string. */
@SkipThrottle()
@Controller('payments/click')
export class ClickController {
  constructor(private readonly click: ClickService) {}

  @Post('prepare')
  @HttpCode(200)
  prepare(@Body() body: ClickRequest | undefined) {
    // Express 5 leaves the body undefined when nothing was posted.
    return this.click.prepare(body ?? {});
  }

  @Post('complete')
  @HttpCode(200)
  complete(@Body() body: ClickRequest | undefined) {
    return this.click.complete(body ?? {});
  }
}

/**
 * Google Play real-time developer notifications, pushed by Pub/Sub to
 * /api/v1/payments/google/rtdn?token=GOOGLE_RTDN_TOKEN. Always 204 once handled, so Pub/Sub
 * does not retry what was processed.
 */
@SkipThrottle()
@Controller('payments/google')
export class GoogleRtdnController {
  constructor(
    private readonly billing: BillingService,
    private readonly config: ConfigService,
  ) {}

  @Post('rtdn')
  @HttpCode(204)
  async rtdn(@Query('token') token: string | undefined, @Body() body: RtdnPush | undefined): Promise<void> {
    const want = this.config.get<string>('GOOGLE_RTDN_TOKEN') ?? '';
    const a = Buffer.from(token ?? '');
    const b = Buffer.from(want);
    if (!want || a.length !== b.length || !timingSafeEqual(a, b)) throw new ForbiddenException();
    await this.billing.handleRtdn(body ?? {});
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
  controllers: [SubscriptionController, PaymeController, ClickController, GoogleRtdnController, AdminBillingController],
  providers: [BillingService, PaymeService, ClickService, GooglePlayClient],
  exports: [BillingService],
})
export class BillingModule {}
