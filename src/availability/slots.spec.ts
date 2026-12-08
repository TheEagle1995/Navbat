import { describe, expect, it } from 'vitest';
import {
  computeSlots,
  freeRanges,
  nearestFreeStart,
  normalizeRanges,
  rangeContains,
  subtractRange,
} from './slots';

const h = (hh: number, mm = 0) => hh * 60 + mm;
const base = { bufferMin: 0, stepMin: 15 };

describe('normalizeRanges', () => {
  it('sorts, merges overlapping and touching ranges, drops empty ones', () => {
    expect(
      normalizeRanges([
        { start: 600, end: 700 },
        { start: 540, end: 600 },
        { start: 650, end: 720 },
        { start: 800, end: 800 },
      ]),
    ).toEqual([{ start: 540, end: 720 }]);
  });
});

describe('subtractRange', () => {
  const r = [{ start: 100, end: 200 }];
  it('splits a range in the middle', () => {
    expect(subtractRange(r, { start: 130, end: 150 })).toEqual([
      { start: 100, end: 130 },
      { start: 150, end: 200 },
    ]);
  });
  it('trims edges and removes fully covered ranges', () => {
    expect(subtractRange(r, { start: 50, end: 120 })).toEqual([{ start: 120, end: 200 }]);
    expect(subtractRange(r, { start: 180, end: 300 })).toEqual([{ start: 100, end: 180 }]);
    expect(subtractRange(r, { start: 0, end: 500 })).toEqual([]);
  });
  it('ignores a cut that does not touch the range', () => {
    expect(subtractRange(r, { start: 200, end: 300 })).toEqual(r);
  });
});

describe('computeSlots', () => {
  it('fills a single working range on the step grid, last slot ends at closing time', () => {
    const slots = computeSlots([{ start: h(9), end: h(13) }], { ...base, durationMin: 30 });
    expect(slots[0]).toBe(h(9));
    expect(slots[slots.length - 1]).toBe(h(12, 30));
    expect(slots).toHaveLength(15);
  });

  it('respects a lunch break (two working ranges)', () => {
    const free = freeRanges(
      [
        { start: h(9), end: h(13) },
        { start: h(14), end: h(18) },
      ],
      [],
    );
    const slots = computeSlots(free, { ...base, durationMin: 60 });
    expect(slots).not.toContain(h(12, 15));
    expect(slots).toContain(h(12));
    expect(slots).toContain(h(14));
  });

  it('removes booked time and aligns the next slot to the grid', () => {
    const free = freeRanges([{ start: h(9), end: h(12) }], [{ start: h(10), end: h(10, 10) }]);
    const slots = computeSlots(free, { ...base, durationMin: 30 });
    expect(slots).toContain(h(9, 30));
    expect(slots).not.toContain(h(9, 45));
    expect(slots).not.toContain(h(10));
    expect(slots).toContain(h(10, 15));
  });

  it('requires the buffer after the service to fit', () => {
    const free = [{ start: h(9), end: h(10) }];
    expect(computeSlots(free, { ...base, durationMin: 45 })).toEqual([h(9), h(9, 15)]);
    expect(computeSlots(free, { ...base, durationMin: 45, bufferMin: 15 })).toEqual([h(9)]);
  });

  it('returns nothing when the service is longer than every gap', () => {
    // gaps left: 9:00-9:45 (45), 10:30-11:00 (30), 11:30-12:00 (30)
    const free = freeRanges([{ start: h(9), end: h(12) }], [{ start: h(9, 45), end: h(10, 30) }, { start: h(11), end: h(11, 30) }]);
    expect(computeSlots(free, { ...base, durationMin: 60 })).toEqual([]);
  });

  it('drops slots before the earliest allowed start (today)', () => {
    const free = [{ start: h(9), end: h(12) }];
    const slots = computeSlots(free, { ...base, durationMin: 30, earliestMin: h(10, 5) });
    expect(slots[0]).toBe(h(10, 15));
  });

  it('never produces a slot that overlaps a busy range', () => {
    const working = [{ start: h(9), end: h(19) }];
    const busy = [
      { start: h(9, 40), end: h(10, 20) },
      { start: h(12), end: h(12, 25) },
      { start: h(15, 10), end: h(16) },
    ];
    const free = freeRanges(working, busy);
    for (const duration of [15, 20, 30, 45, 60]) {
      for (const t of computeSlots(free, { ...base, durationMin: duration })) {
        for (const b of busy) expect(t < b.end && b.start < t + duration).toBe(false);
        expect(t).toBeGreaterThanOrEqual(h(9));
        expect(t + duration).toBeLessThanOrEqual(h(19));
      }
    }
  });
});

describe('nearestFreeStart', () => {
  const free = freeRanges([{ start: h(9), end: h(13) }], [{ start: h(11), end: h(11, 50) }, { start: h(12), end: h(12, 20) }]);
  it('uses the requested granularity (walk-in: 5 minutes)', () => {
    expect(nearestFreeStart(free, { durationMin: 30, bufferMin: 0, fromMin: h(11, 20), granularityMin: 5 })).toBe(h(12, 20));
    expect(nearestFreeStart(free, { durationMin: 10, bufferMin: 0, fromMin: h(11, 20), granularityMin: 5 })).toBe(h(11, 50));
  });
  it('returns null when nothing fits any more', () => {
    expect(nearestFreeStart(free, { durationMin: 60, bufferMin: 0, fromMin: h(11, 20), granularityMin: 5 })).toBeNull();
  });
});

describe('rangeContains', () => {
  it('checks that an interval sits fully inside one free range', () => {
    const free = [{ start: 600, end: 700 }];
    expect(rangeContains(free, 600, 700)).toBe(true);
    expect(rangeContains(free, 650, 710)).toBe(false);
  });
});
