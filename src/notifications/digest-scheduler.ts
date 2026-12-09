import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Queue } from 'bullmq';
import { NOTIFICATIONS_QUEUE } from './notifications.service';

/** Worker only: a repeating job that sends the barbers' morning summaries when they are due. */
@Injectable()
export class DigestScheduler implements OnModuleInit {
  private readonly log = new Logger(DigestScheduler.name);

  constructor(@InjectQueue(NOTIFICATIONS_QUEUE) private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.queue.upsertJobScheduler('barber-digest', { every: 5 * 60_000 }, { name: 'barber-digest', opts: { removeOnComplete: true, removeOnFail: 100 } });
    } catch (e) {
      this.log.error(`could not schedule summaries: ${(e as Error).message}`);
    }
  }
}
