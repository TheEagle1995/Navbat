import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { NOTIFICATIONS_QUEUE } from '../jobs/bull-job-queue';
import { JobData, NotificationJobs } from './notification-jobs';

/** BullMQ consumer, worker process only (src/worker.ts). */
@Processor(NOTIFICATIONS_QUEUE, { concurrency: 5 })
export class NotificationsProcessor extends WorkerHost {
  constructor(private readonly jobs: NotificationJobs) {
    super();
  }

  process(job: Job<JobData>): Promise<void> {
    return this.jobs.run(job.name, job.data);
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<JobData> | undefined, err: Error): Promise<void> {
    if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) await this.jobs.failedPermanently(job.name, job.data, err);
  }
}
