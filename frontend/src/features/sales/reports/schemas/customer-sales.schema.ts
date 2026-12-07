import { z } from "zod";

/*
 * Customer Sales (Details), as in Managerium's Sales Analytics & Reports: every
 * customer's opening balance, sales, returns, collections and closing balance for
 * a period, grouped by sales area (National > Region > Territory > Base Point),
 * with a drill-down into the customer's ledger and each journal voucher.
 */

const optionalUuid = z.guid().optional();
const flag = z
  .enum(["true", "false"])
  .optional()
  .transform((value) => value === "true");
const range = { error: "From Date must be on or before To Date.", path: ["to"] };

export const customerSalesQuerySchema = z
  .object({
    officeId: optionalUuid,
    from: z.iso.date({ error: "Select From Date." }),
    to: z.iso.date({ error: "Select To Date." }),
    /** A node of the Sales Setup territory tree (National, Division, Base …): its customers and everyone below. */
    areaId: optionalUuid,
    customerGroupId: optionalUuid,
    customerId: optionalUuid,
    /** Group by customer group instead of the sales area path. */
    groupWise: flag,
    /** Add the net weight sold (item net weight x net quantity). */
    netWeight: flag,
  })
  .refine((query) => query.from <= query.to, range);
export type CustomerSalesQuery = z.input<typeof customerSalesQuerySchema>;

export interface CustomerSalesRow {
  customerId: string;
  code: string;
  name: string;
  customerGroup: string | null;
  salesForce: string | null;
  opening: number;
  salesQty: number;
  sales: number;
  returnQty: number;
  returns: number;
  netQty: number;
  netSales: number;
  /** Cash / bank collections (less VAT/AIT deducted). */
  collection: number;
  /** Collections adjusted against another GL ("Adjust With GL"). */
  adjustment: number;
  /** VAT / AIT deducted by the customer on collections. */
  vatAit: number;
  closing: number;
  /** Overdue part of the closing balance on To Date. */
  overdue: number;
  /** Only with `netWeight`. */
  netWeight: number | null;
}

/** The Sales Setup territory tree down to the layer customers are linked to (e.g. National > Division > Base). */
export interface SalesAreaTree {
  layers: { id: string; level: number; name: string }[];
  nodes: { id: string; layerId: string; parentId: string | null; name: string }[];
}

export interface CustomerSalesGroup {
  /** Sales Setup path of the customer's territory, e.g. National > Division > Base (or just the customer group). */
  path: string[];
  rows: CustomerSalesRow[];
}

export interface CustomerSalesReport {
  groups: CustomerSalesGroup[];
}

export const customerLedgerQuerySchema = z
  .object({
    customerId: z.guid({ error: "Select a customer." }),
    officeId: optionalUuid,
    from: z.iso.date({ error: "Select From Date." }),
    to: z.iso.date({ error: "Select To Date." }),
  })
  .refine((query) => query.from <= query.to, range);
export type CustomerLedgerQuery = z.input<typeof customerLedgerQuerySchema>;

export interface CustomerLedgerItem {
  code: string;
  name: string;
  uom: string | null;
  qty: number;
  rate: number;
  vatPercent: number;
  vatAmount: number;
  amount: number;
}

export interface CustomerLedgerEntry {
  date: string;
  office: string | null;
  /** The posted journal voucher (opens its details), else null. */
  voucherId: string | null;
  /** Voucher number, else the document number. */
  transactionNo: string;
  /** Page of the sales document behind the entry (a sale opens its Sales Order), else null. */
  link: string | null;
  /** Products of a sale or return (empty for collections and journal vouchers). */
  items: CustomerLedgerItem[];
  contraAccounts: string;
  narration: string;
  debit: number;
  credit: number;
  /** Running balance within the period. */
  balance: number;
}

export interface CustomerLedger {
  customer: { code: string; name: string };
  /** Balance before From Date (as the Customer Sales report's Opening Balance). */
  opening: number;
  entries: CustomerLedgerEntry[];
  totalDebit: number;
  totalCredit: number;
  /** Debit - credit during the period. */
  balance: number;
  /** opening + balance (as the report's Closing Balance). */
  closing: number;
}

export interface JournalDetailLine {
  accountCode: string;
  accountName: string;
  remarks: string | null;
  debit: number;
  credit: number;
}

export interface JournalDetail {
  id: string;
  voucherNumber: string;
  date: string;
  voucherType: string;
  officeName: string | null;
  narration: string;
  createdBy: string;
  lines: JournalDetailLine[];
  totalDebit: number;
  totalCredit: number;
}
