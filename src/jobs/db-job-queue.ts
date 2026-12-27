import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { JobName, JobOptions, JobQueue } from './job-queue';

/** Jobs as rows in Postgres; JobsTicker runs the due ones. */
@Injectable()
export class DbJobQueue implements JobQueue {
  constructor(private readonly prisma: PrismaService) {}

  async add(name: JobName, data: Record<string, unknown>, o: JobOptions = {}): Promise<void> {
    await this.prisma.job.createMany({
      data: [
        {
          id: o.jobId ?? randomUUID(),
          name,
          data: data as Prisma.InputJsonValue,
          runAt: new Date(Date.now() + Math.max(0, o.delayMs ?? 0)),
          maxAttempts: o.attempts ?? 3,
          backoffMs: o.backoffMs ?? 15_000,
        },
      ],
      skipDuplicates: true,
    });
  }

  async remove(jobId: string): Promise<void> {
    // A job already running finishes; the runner re-checks the notification's state anyway.
    await this.prisma.job.deleteMany({ where: { id: jobId, OR: [{ lockedUntil: null }, { lockedUntil: { lt: new Date() } }] } });
  }
}
