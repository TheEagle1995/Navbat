import { describe, expect, it, vi } from 'vitest';
import { WaitlistService } from './waitlist.module';

const NOW = new Date('2026-12-08T05:00:00Z'); // 10:00 in Tashkent
const DAY = '2026-12-09';

function entry(id: string, over: Partial<{ fromMin: number; toMin: number; serviceId: string; durationMin: number; telegramId: bigint | null }> = {}) {
  return {
    id,
    serviceId: over.serviceId ?? 's1',
    fromMin: over.fromMin ?? 0,
    toMin: over.toMin ?? 1440,
    user: { telegramId: over.telegramId === undefined ? 100n : over.telegramId },
    barber: { displayName: 'Jasur' },
    service: { name: 'Soch olish', durationMin: over.durationMin ?? 40 },
  };
}

function make(entries: ReturnType<typeof entry>[], slots: Record<string, number[] | Error>) {
  const prisma = { waitlistEntry: { findMany: vi.fn().mockResolvedValue(entries) } };
  const availability = {
    slots: vi.fn(async ({ serviceId }: { serviceId: string }) => {
      const s = slots[serviceId];
      if (s instanceof Error) throw s;
      return { slots: (s ?? []).map((m) => ({ startMin: m })) };
    }),
  };
  return { svc: new WaitlistService(prisma as never, availability as never), prisma, availability };
}

describe('WaitlistService.findMatches', () => {
  it('picks the first slot that fits inside each window', async () => {
    const { svc } = make(
      [entry('a'), entry('b', { fromMin: 840, toMin: 1080 }), entry('c', { fromMin: 600, toMin: 650 })],
      { s1: [615, 900] },
    );
    const r = await svc.findMatches('b1', DAY, NOW);
    expect(r.map((m) => [m.entryId, m.startMin])).toEqual([
      ['a', 615],
      ['b', 900],
      // c: 615 + 40 = 655 > 650, does not fit
    ]);
  });

  it('asks availability once per service and survives a broken service', async () => {
    const { svc, availability } = make(
      [entry('a'), entry('b'), entry('c', { serviceId: 'gone' })],
      { s1: [700], gone: new Error('Xizmat topilmadi') },
    );
    const r = await svc.findMatches('b1', DAY, NOW);
    expect(r.map((m) => m.entryId)).toEqual(['a', 'b']);
    expect(availability.slots).toHaveBeenCalledTimes(2);
  });

  it('ignores past days without touching the database', async () => {
    const { svc, prisma } = make([entry('a')], { s1: [700] });
    expect(await svc.findMatches('b1', '2026-12-07', NOW)).toEqual([]);
    expect(prisma.waitlistEntry.findMany).not.toHaveBeenCalled();
  });

  it('skips clients without Telegram', async () => {
    const { svc } = make([entry('a', { telegramId: null })], { s1: [700] });
    expect(await svc.findMatches('b1', DAY, NOW)).toEqual([]);
  });
});
