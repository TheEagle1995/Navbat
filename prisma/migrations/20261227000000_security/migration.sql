-- CreateTable
CREATE TABLE "TrialClaim" (
    "phoneHash" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TrialClaim_pkey" PRIMARY KEY ("phoneHash")
);

-- Invite codes were readable on the public barber page before this release: issue new ones.
UPDATE "Shop"
SET "inviteCode" = upper(substr(md5(random()::text || "id"::text || clock_timestamp()::text), 1, 10))
WHERE "inviteCode" IS NOT NULL;
