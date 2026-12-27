import { Controller, Get, Headers, HttpCode, Post, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle } from '@nestjs/throttler';
import { timingSafeEqual } from 'node:crypto';
import { JobsTicker } from './jobs-ticker';

/**
 * Runs due background jobs. Called once a minute with `Authorization: Bearer <CRON_SECRET>`:
 * by Supabase pg_cron (POST) or Vercel Cron (GET, which sends that header by itself).
 */
@SkipThrottle()
@Controller('internal')
export class TickController {
  constructor(
    private readonly ticker: JobsTicker,
    private readonly config: ConfigService,
  ) {}

  private check(auth: string | undefined) {
    const want = this.config.get<string>('CRON_SECRET') ?? '';
    const got = Buffer.from(auth?.startsWith('Bearer ') ? auth.slice(7) : '');
    if (want.length < 16 || got.length !== Buffer.byteLength(want) || !timingSafeEqual(got, Buffer.from(want))) throw new UnauthorizedException();
  }

  @Post('tick')
  @HttpCode(200)
  post(@Headers('authorization') auth: string | undefined) {
    this.check(auth);
    return this.ticker.tick();
  }

  @Get('tick')
  get(@Headers('authorization') auth: string | undefined) {
    this.check(auth);
    return this.ticker.tick();
  }
}
