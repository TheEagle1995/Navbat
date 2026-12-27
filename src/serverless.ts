import 'reflect-metadata';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from './app.factory';

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

let ready: Promise<Handler> | null = null;

/** One Nest app per function instance, created on the first request and reused after. */
function app(): Promise<Handler> {
  ready ??= createApp()
    .then(async (a) => {
      await a.init();
      return a.getHttpAdapter().getInstance() as Handler;
    })
    .catch((e) => {
      ready = null; // a cold start that failed (database waking up) is retried next request
      throw e;
    });
  return ready;
}

/** Vercel Node function entry (api/index.js). */
export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const express = await app();
  express(req, res);
}
