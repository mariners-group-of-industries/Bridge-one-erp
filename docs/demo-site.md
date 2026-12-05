# Customer demo site ("BridgeOne Demo")

A separate copy of the ERP for showing prospects: its own database, filled with
made-up data, rebuilt every night. It never touches the live database.

| | Live ERP | Demo site |
|---|---|---|
| Database | Neon (live) | **separate** Neon database |
| Deployed by | Vercel project, `development` branch | **separate** Vercel project, same branch |
| Data | real | fictional, reset nightly at 00:00 Dhaka |

## Demo login

| Login (phone) | Password | Access |
|---|---|---|
| `01700000001` | `Demo@1234` | Master administrator (every module) |

## What the seed creates

| Module | Demo data |
|---|---|
| Company | **BridgeOne Demo** / *BridgeOne Demo Foods*: Head Office, Gazipur Factory, Central Sales Office, Chattogram Depot (8 warehouses) |
| Masters | 21 items, 36 employees, 10 sales force, 10 customers (4 distributors), 6 suppliers |
| Accounts | Chart of accounts, every auto-posting role mapped, a demo bank account, opening balances, the month's expense vouchers; every document below posted to the ledger |
| Purchase & Inventory | Requisitions, purchase orders in each status, goods receipts, a supplier payment, transfer / store issue / stock adjustment / store requisition |
| HR & Payroll | Salaries, HR policies, attendance devices, calendars and punches (last month and this month), leave, overtime, last month's payroll (one approved, one draft) |
| Sales | Quotations, orders, deliveries, returns, collections, a bill |
| RTM | Territory tree (National › Division › Territory › Base Point › Route › Market), 20 outlets, prices and offers, a week of SR orders, deliveries and collections |
| Production | Work centers, BOMs, production orders and entries |
| Assets | 15 assets in 5 categories, assignments to staff, maintenance work orders |
| POS | 2 counters and today's walk-in sales |

Dates are relative to the day of the reset. All names, phone numbers, NIDs and addresses are invented.

## Demo mode (`NEXT_PUBLIC_DEMO_MODE=true`)

Set only on the demo Vercel project. It:

- shows a "Demo site" banner above the navbar and a one-click demo login on the sign-in page;
- stops visitors from locking each other out: the shared demo login's phone, password,
  access and status can't be changed, and it can't be deleted (`src/lib/prisma/demo-guard.ts`).
  Everything else stays editable; the nightly reset puts it back.

## One-time setup

1. **Database**: in Neon, create a new project (or database) for the demo. Copy the
   connection string; this is `DEMO_DATABASE_URL`. Do not reuse the live one.
2. **First build** (from `frontend/`, with *only* the demo URL; do not pass `--env-file=.env`):
   ```sh
   DEMO_DATABASE_URL="postgresql://…demo…" npm run demo:site -- reset
   ```
   It refuses to run if that database holds any company other than *BridgeOne Demo*.
3. **Vercel**: create a second project from the same repository (root `frontend/`,
   production branch `development`). Copy the live project's environment variables, then
   change `DATABASE_URL` (and `DIRECT_URL`) to the demo database and add
   `NEXT_PUBLIC_DEMO_MODE=true`. Use fresh values for
   secrets such as `JWT_SECRET`. Leave device, SMS and e-mail integrations unset. Add
   a domain such as `demo.brg1.io`.
4. **Nightly reset**: in GitHub → Settings → Secrets and variables → Actions:
   - secret `DEMO_DATABASE_URL` = the demo connection string
   - variable `DEMO_RESET_ENABLED` = `true`

   The *Demo site reset* workflow then runs every night; *Run workflow* resets on demand.

## Commands

```sh
npm run demo:site -- check   # is DEMO_DATABASE_URL safe to reset?
npm run demo:site -- seed    # fill a freshly migrated, empty demo database
npm run demo:site -- reset   # check → prisma migrate reset → seed
```

`reset` re-applies every migration, so the demo always matches the code on `development`.
