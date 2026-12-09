-- Due / Credit sales at the POS: the schema had DUE but no migration added it to the enum.
ALTER TYPE "PosPaymentMethod" ADD VALUE IF NOT EXISTS 'DUE';
