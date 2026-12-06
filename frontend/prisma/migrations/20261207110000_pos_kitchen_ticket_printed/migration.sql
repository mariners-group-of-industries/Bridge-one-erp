-- Waiter App: kitchen tokens the till did not print itself are claimed and printed by a till.
ALTER TABLE "pos_kitchen_tickets" ADD COLUMN "printedAt" TIMESTAMPTZ(3);

-- Tokens made so far were printed by the till that sent them.
UPDATE "pos_kitchen_tickets" SET "printedAt" = "createdAt" WHERE "printedAt" IS NULL;
