import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import { JobName, JobOptions, JobQueue } from './job-queue';

export const NOTIFICATIONS_QUEUE = 'notifications';

@Injectable()
export class BullJobQueue implements JobQueue {
  constructor(@InjectQueue(NOTIFICATIONS_QUEUE) private readonly queue: Queue) {}

  async add(name: JobName, data: Record<string, unknown>, o: JobOptions = {}): Promise<void> {
    await this.queue.add(name, data, {
      jobId: o.jobId,
      delay: o.delayMs,
      attempts: o.attempts ?? 3,
      backoff: { type: 'exponential', delay: o.backoffMs ?? 15_000 },
      removeOnComplete: 1000,
      removeOnFail: 5000,
    });
  }

  async remove(jobId: string): Promise<void> {
    await this.queue.remove(jobId).catch(() => 0);
  }
}
