import { ConflictException } from '@nestjs/common';

/**
 * The booking_no_overlap EXCLUDE constraint raises SQLSTATE 23P01. Depending on the
 * Prisma code path it surfaces as P2010 (raw) or as an unknown request error whose
 * message names the constraint, so both are checked.
 */
export function isOverlapViolation(e: unknown): boolean {
  const err = e as { code?: string; meta?: { code?: string; message?: string }; message?: string };
  if (err?.meta?.code === '23P01') return true;
  const text = `${err?.message ?? ''} ${err?.meta?.message ?? ''}`;
  return text.includes('booking_no_overlap') || text.includes('23P01');
}

export function slotTaken(): ConflictException {
  return new ConflictException({
    code: 'SLOT_TAKEN',
    message: "Bu vaqt band bo'ldi. Boshqa vaqtni tanlang.",
  });
}
