/**
 * Background jobs behind one interface, so the API runs with Redis (BullMQ, the worker process)
 * or without it (jobs stored in Postgres and run by POST /internal/tick, for serverless hosting).
 */
export const JOB_QUEUE = Symbol('JOB_QUEUE');

export type JobName = 'send' | 'waitlist-check' | 'barber-notice';

export interface JobOptions {
  /** Same id while a job waits: the second add is ignored (dedupe), and remove() finds it. */
  jobId?: string;
  delayMs?: number;
  attempts?: number;
  /** First retry after this; doubles on each failure. */
  backoffMs?: number;
}

export interface JobQueue {
  add(name: JobName, data: Record<string, unknown>, opts?: JobOptions): Promise<void>;
  remove(jobId: string): Promise<void>;
}

/** Use Redis only when it is configured. */
export const useRedis = (env: NodeJS.ProcessEnv = process.env) => !!env.REDIS_URL;
