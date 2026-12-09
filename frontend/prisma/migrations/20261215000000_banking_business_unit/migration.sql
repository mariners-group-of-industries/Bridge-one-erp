-- Banking records belong to one business unit, so each unit sees only its own
-- bank accounts, cheque books, issued cheques and received cheques.
ALTER TABLE "bank_accounts" ADD COLUMN "businessUnitId" UUID;
ALTER TABLE "cheque_books" ADD COLUMN "businessUnitId" UUID;
ALTER TABLE "cheque_issues" ADD COLUMN "businessUnitId" UUID;
ALTER TABLE "received_cheques" ADD COLUMN "businessUnitId" UUID;

CREATE INDEX "bank_accounts_businessUnitId_idx" ON "bank_accounts"("businessUnitId");
CREATE INDEX "cheque_books_businessUnitId_idx" ON "cheque_books"("businessUnitId");
CREATE INDEX "cheque_issues_businessUnitId_idx" ON "cheque_issues"("businessUnitId");
CREATE INDEX "received_cheques_businessUnitId_idx" ON "received_cheques"("businessUnitId");

-- Existing bank accounts: the unit of the office their GL account belongs to.
UPDATE "bank_accounts" b
SET "businessUnitId" = o."businessUnitId"
FROM "accounts" a
JOIN "offices" o ON o."id" = a."officeId"
WHERE a."id" = b."glAccountId" AND b."businessUnitId" IS NULL;

-- Anything else was entered before units were separated: Mariners Group.
UPDATE "bank_accounts"
SET "businessUnitId" = (SELECT "id" FROM "business_units" WHERE lower(trim("name")) = 'mariners group' ORDER BY "createdAt" LIMIT 1)
WHERE "businessUnitId" IS NULL;

-- Cheque books and issued cheques follow their bank account (an issue without one, its cheque book).
UPDATE "cheque_books" c SET "businessUnitId" = b."businessUnitId"
FROM "bank_accounts" b WHERE b."id" = c."bankAccountId" AND c."businessUnitId" IS NULL;
UPDATE "cheque_issues" c SET "businessUnitId" = b."businessUnitId"
FROM "bank_accounts" b WHERE b."id" = c."bankAccountId" AND c."businessUnitId" IS NULL;
UPDATE "cheque_issues" c SET "businessUnitId" = k."businessUnitId"
FROM "cheque_books" k WHERE k."id" = c."chequeBookId" AND c."businessUnitId" IS NULL;

UPDATE "cheque_books"
SET "businessUnitId" = (SELECT "id" FROM "business_units" WHERE lower(trim("name")) = 'mariners group' ORDER BY "createdAt" LIMIT 1)
WHERE "businessUnitId" IS NULL;
UPDATE "cheque_issues"
SET "businessUnitId" = (SELECT "id" FROM "business_units" WHERE lower(trim("name")) = 'mariners group' ORDER BY "createdAt" LIMIT 1)
WHERE "businessUnitId" IS NULL;
UPDATE "received_cheques"
SET "businessUnitId" = (SELECT "id" FROM "business_units" WHERE lower(trim("name")) = 'mariners group' ORDER BY "createdAt" LIMIT 1)
WHERE "businessUnitId" IS NULL;
