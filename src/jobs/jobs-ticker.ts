import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { NotificationJobs, JobData } from '../notifications/notification-jobs';
import { PrismaService } from '../prisma/prisma.service';

interface ClaimedJob {
  id: string;
  name: string;
  data: Prisma.JsonValue;
  attempts: number;
  maxAttempts: number;
  backoffMs: number;
}

/** Retry n (1-based) waits backoff × 2^(n-1), at most an hour. */
export const retryDelayMs = (backoffMs: number, attempt: number) => Math.min(3600_000, backoffMs * 2 ** Math.max(0, attempt - 1));

/**
 * Runs due jobs from the Job table: called every minute (Supabase pg_cron → POST /internal/tick)
 * when there is no Redis worker. Rows are claimed with SKIP LOCKED and a 2-minute lease, so
 * overlapping ticks never run one job twice, and a tick that died frees its jobs on its own.
 */
@Injectable()
export class JobsTicker {
  private readonly log = new Logger(JobsTicker.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: NotificationJobs,
  ) {}

  async tick(now = new Date(), budgetMs = 40_000): Promise<{ ran: number; failed: number; digests: number }> {
    const started = Date.now();
    let ran = 0;
    let failed = 0;
    while (Date.now() - started < budgetMs) {
      const batch = await this.prisma.$queryRaw<ClaimedJob[]>`
        UPDATE "Job" SET "lockedUntil" = now() + interval '2 minutes', "attempts" = "attempts" + 1
        WHERE "id" IN (
          SELECT "id" FROM "Job"
          WHERE "runAt" <= now() AND ("lockedUntil" IS NULL OR "lockedUntil" < now())
          ORDER BY "runAt" LIMIT 20
          FOR UPDATE SKIP LOCKED
        )
        RETURNING "id", "name", "data", "attempts", "maxAttempts", "backoffMs"`;
      if (!batch.length) break;
      for (const j of batch) {
        const data = (j.data ?? {}) as JobData;
        try {
          await this.jobs.run(j.name, data);
          await this.prisma.job.deleteMany({ where: { id: j.id } });
          ran++;
        } catch (e) {
          failed++;
          const err = e as Error;
          if (j.attempts >= j.maxAttempts) {
            await this.jobs.failedPermanently(j.name, data, err);
            await this.prisma.job.deleteMany({ where: { id: j.id } });
          } else {
            await this.prisma.job.updateMany({
              where: { id: j.id },
              data: { lockedUntil: null, runAt: new Date(Date.now() + retryDelayMs(j.backoffMs, j.attempts)), lastError: err.message.slice(0, 500) },
            });
          }
        }
      }
    }
    const digests = await this.jobs.runDigests(now).catch((e) => {
      this.log.error(`digests failed: ${(e as Error).message}`);
      return 0;
    });
    return { ran, failed, digests };
  }
}
