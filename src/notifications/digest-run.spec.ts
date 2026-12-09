import { describe, expect, it, vi } from 'vitest';
import { NotificationsProcessor } from './notifications.processor';

function setup(claims: number[]) {
  const sent: string[] = [];
  const prisma = {
    barber: {
      findMany: vi.fn(async () => [{ id: 'b1', digestMin: 510, user: { telegramId: 42n, locale: 'ru' } }]),
      updateMany: vi.fn(async () => ({ count: claims.shift() ?? 0 })),
    },
    workingHours: { findMany: vi.fn(async () => [{ startMin: 540, endMin: 1140 }]) },
    timeOff: { findMany: vi.fn(async () => []) },
    booking: { findMany: vi.fn(async () => []) },
  };
  const telegram = { sendMessage: vi.fn(async (_c: unknown, text: string) => void sent.push(text)) };
  const p = new NotificationsProcessor(prisma as never, telegram as never, {} as never, {} as never, { get: () => undefined } as never);
  return { p, prisma, sent };
}

describe('morning summaries', () => {
  it('sends once per barber per day, in their language', async () => {
    const { p, sent } = setup([1, 0]);
    const now = new Date('2026-12-09T03:35:00Z'); // 08:35 in Tashkent
    expect(await p.runDigests(now)).toBe(1);
    expect(await p.runDigests(now)).toBe(0); // second worker / second tick loses the claim
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('На сегодня записей пока нет');
  });

  it('asks only for summaries due within the last hour', async () => {
    const { p, prisma } = setup([1]);
    await p.runDigests(new Date('2026-12-09T03:35:00Z'));
    const where = (prisma.barber.findMany.mock.calls[0] as unknown as [{ where: { digestMin: { lte: number; gte: number } } }])[0].where;
    expect(where.digestMin).toMatchObject({ lte: 515, gte: 455 });
  });
});
