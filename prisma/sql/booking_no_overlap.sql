-- Database-level protection against double booking (safe under concurrent requests).
-- Idempotent: run after `prisma migrate deploy` (npm run db:overlap).
-- Cancelled and no-show bookings do not block the slot.
-- The API maps SQLSTATE 23P01 (exclusion_violation) to HTTP 409 Conflict.

CREATE EXTENSION IF NOT EXISTS btree_gist;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_no_overlap') THEN
    ALTER TABLE "Booking"
      ADD CONSTRAINT booking_no_overlap
      EXCLUDE USING gist (
        "barberId" WITH =,
        tstzrange("startsAt", "endsAt", '[)') WITH &&
      )
      WHERE ("status" NOT IN ('CANCELLED', 'NO_SHOW'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'booking_time_order') THEN
    ALTER TABLE "Booking"
      ADD CONSTRAINT booking_time_order CHECK ("endsAt" > "startsAt");
  END IF;
END
$$;
