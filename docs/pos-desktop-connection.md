# ERP and desktop POS connection

The desktop at `D:\brg1 POS` connects to `https://erp.brg1.io`. Both clients use the ERP's authenticated `/api/pos/terminal` APIs and the selected business unit. Local offline records supplement the ERP database until acknowledged by the server.

## Release order

1. Deploy the ERP changes first. Bootstrap and live responses advertise POS protocol version 2.
2. Update the desktop source/package. New online payments require protocol 2 so an older ERP cannot silently ignore retry ids.
3. Configure the desktop's server as `https://erp.brg1.io`, sign in and select the business unit and counter. A secure counter needs its own device activation on this server.
4. In Accounts → Posting Setup, map **POS gift voucher liability / redemption clearing** and **POS loyalty redemption expense** to the organization's approved ledger accounts when those features are used. Missing mappings remain visible as pending postings; they are never guessed.

No Prisma schema migration is required for this change. Existing online APIs and the original offline upload format remain accepted. Live merchant payment processing is outside this change: CASH, CARD and MFS continue to record payments the cashier confirms externally.

## Retry contract

- Generate a unique `clientRef` before a new operation. Retry the original operation with the same id and figures.
- Direct sales use the unique `PosSale.clientRef` field. Order creation uses the supplied UUID as the order id. Order billing carries a separate bill id, including partial bills.
- A successful retry returns the existing sale/order and never repeats stock deductions or voucher usage. An id belonging to another counter/order is rejected.
- The desktop writes pending order/payment requests to disk before sending. It restores them after restart and retries uncertain responses. Manager PINs are excluded from this journal.
- Browser offline bills use individual IndexedDB records. Upload acknowledgement removes only the acknowledged ids, preserving bills added during upload and in other tabs. Legacy localStorage queues migrate transactionally.
- Definitive HTTP validation errors do not become offline sales. Offline sales cannot use vouchers, loyalty redemptions or split payments and require a previously opened session. Protected large manual discounts require online approval.

## Cash, stock and printing

Drawer writers lock the counter before reading the current session. Due collection and credit-sale voids also lock the shared business-unit ledger. Collections cannot exceed the balance, and credit bills cannot be voided when that would strand collected money.

New bills capture inventory/recipe cost when sold. GL postings and dish-margin reports use this snapshot; older bills use the existing fallback. Voucher and points redemptions balance against their respective configured accounts instead of overstating cash/bank receipts.

New desktop kitchen-print claims are leased for two minutes. The server sets `printedAt` only after a successful printer acknowledgement. Failed prints release their lease; crashed clients' leases expire. The desktop remembers locally printed tickets awaiting acknowledgement to avoid repeating them on the same device. Preview/PDF printers do not count as a physical kitchen print. A crash between physical paper output and durable acknowledgement can still require staff reconciliation, especially across different tills.

## Verification

Run `npm run lint`, `npm run typecheck` and `npm test -- --maxWorkers=2` in `frontend/`. The connected POS tests cover replay, cross-counter Due collection, partial billing, cost snapshots, voucher accounting and kitchen-print acknowledgements.

Run `npm test` in the desktop folder for printer layout, durable storage, payment pricing and request recovery tests. The isolated Electron browser-storage harness additionally exercises actual IndexedDB restart, multiple tabs, aborted writes and queue migration.
