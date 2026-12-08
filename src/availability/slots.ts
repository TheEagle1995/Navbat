/**
 * Pure slot arithmetic. No I/O, no dates: everything is minutes since local midnight,
 * which keeps the algorithm trivially testable.
 */
export interface Range {
  start: number;
  end: number;
}

/** Sort, drop empty ranges and merge overlapping or touching ones. */
export function normalizeRanges(ranges: Range[]): Range[] {
  const sorted = ranges
    .filter((r) => r.end > r.start)
    .map((r) => ({ start: r.start, end: r.end }))
    .sort((a, b) => a.start - b.start);
  const out: Range[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else out.push(r);
  }
  return out;
}

export function subtractRange(base: Range[], cut: Range): Range[] {
  const out: Range[] = [];
  for (const r of base) {
    if (cut.end <= r.start || cut.start >= r.end) {
      out.push(r);
      continue;
    }
    if (cut.start > r.start) out.push({ start: r.start, end: cut.start });
    if (cut.end < r.end) out.push({ start: cut.end, end: r.end });
  }
  return out;
}

/** Working hours minus everything that is busy (bookings, time off). */
export function freeRanges(working: Range[], busy: Range[]): Range[] {
  let free = normalizeRanges(working);
  for (const b of normalizeRanges(busy)) free = subtractRange(free, b);
  return free;
}

export interface SlotParams {
  durationMin: number;
  /** Extra free time required after the service (cleaning up, resting). */
  bufferMin: number;
  /** Grid for start times: slots begin at multiples of this many minutes. */
  stepMin: number;
  /** Earliest allowed start, e.g. "now" when looking at today. */
  earliestMin?: number;
}

/** All start times (minutes) at which `durationMin + bufferMin` fits inside a free range. */
export function computeSlots(free: Range[], p: SlotParams): number[] {
  const need = p.durationMin + p.bufferMin;
  const out: number[] = [];
  for (const r of free) {
    const from = Math.max(r.start, p.earliestMin ?? Number.NEGATIVE_INFINITY);
    for (let t = Math.ceil(from / p.stepMin) * p.stepMin; t + need <= r.end; t += p.stepMin) {
      out.push(t);
    }
  }
  return out;
}

/** First start time >= fromMin at the given granularity, or null when nothing fits. */
export function nearestFreeStart(
  free: Range[],
  p: { durationMin: number; bufferMin: number; fromMin: number; granularityMin: number },
): number | null {
  const need = p.durationMin + p.bufferMin;
  for (const r of free) {
    const t = Math.ceil(Math.max(r.start, p.fromMin) / p.granularityMin) * p.granularityMin;
    if (t + need <= r.end) return t;
  }
  return null;
}

export function rangeContains(ranges: Range[], start: number, end: number): boolean {
  return ranges.some((r) => start >= r.start && end <= r.end);
}
