-- Branch Config › "Damage Approval Required": a Sales Return can wait for approval.
ALTER TABLE "rtm_returns" ADD COLUMN IF NOT EXISTS "decidedBy" VARCHAR(150);
ALTER TABLE "rtm_returns" ADD COLUMN IF NOT EXISTS "decidedAt" TIMESTAMPTZ(3);
ALTER TABLE "rtm_returns" ADD COLUMN IF NOT EXISTS "decisionNote" VARCHAR(300);
