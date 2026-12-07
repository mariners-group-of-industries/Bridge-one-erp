import type { Prisma } from "@/generated/prisma/client";
import { notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { COLLECTION_METHOD_LABELS } from "../../collections/schemas/collection.schema";
import { money } from "../../dashboard/lib/aggregate";
import { fromDbDate, toDbDate } from "../../lib/dates";
import { customerBalances } from "../../lib/receivables";
import { customerInArea, customersInArea, scopedBusinessUnitIds } from "../../lib/scope";
import { territoryCustomerWhere } from "../../lib/territory";
import { paths } from "../../paths";
import {
  customerLedgerQuerySchema,
  customerSalesQuerySchema,
  type CustomerLedger,
  type CustomerLedgerEntry,
  type CustomerSalesGroup,
  type CustomerSalesReport,
  type CustomerSalesRow,
  type JournalDetail,
  type SalesAreaTree,
} from "../schemas/customer-sales.schema";

const LIVE = "SUBMITTED" as const;
const num = (value: Prisma.Decimal | null | undefined) => (value ? value.toNumber() : 0);
const round3 = (value: number) => Math.round(value * 1000) / 1000;
/** VAT / AIT deducted at source by the customer (collection deductions named so). */
const VAT_AIT = /\b(vat|ait|tds|tax)\b/i;
/** Vouchers the sales documents post (see lib/accounting/posting.service). */
const SALES_SOURCES = ["SALES_DELIVERY", "SALES_RETURN", "SALES_COLLECTION"] as const;
const VOUCHER_TYPES: Record<string, string> = {
  SALES_DELIVERY: "Sales (Auto)",
  SALES_RETURN: "Sales Return (Auto)",
  SALES_COLLECTION: "Collection (Auto)",
  CUSTOMER_SALES: "Sales (Auto)",
  CUSTOMER_SALES_RETURN: "Sales Return",
  CUSTOMER_COLLECTION: "Bank Receive",
  CUSTOMER_OPENING: "Partner Opening Balance",
  CUSTOMER_VAT_AIT: "VAT Adjustment",
  CUSTOMER_ADJUSTMENT: "Journal Voucher",
};
/**
 * Posted vouchers not made from a sales document (manual journals, imported
 * Managerium ledgers) with a line against a customer. Their transType says which
 * report column they belong to; anything else counts as an adjustment.
 */
const glVoucherWhere = (officeId?: string): Prisma.JournalVoucherWhereInput => ({
  status: "POSTED",
  OR: [{ sourceType: null }, { sourceType: { notIn: [...SALES_SOURCES] } }],
  ...(officeId ? { officeId } : {}),
});
type GlColumn = "opening" | "sales" | "returns" | "collection" | "vatAit" | "adjustment";
function glColumn(voucher: { transType: string | null; journalType: string }): GlColumn {
  switch (voucher.transType) {
    case "CUSTOMER_OPENING":
      return "opening";
    case "CUSTOMER_SALES":
      return "sales";
    case "CUSTOMER_SALES_RETURN":
      return "returns";
    case "CUSTOMER_COLLECTION":
      return "collection";
    case "CUSTOMER_VAT_AIT":
      return "vatAit";
    default:
      return voucher.journalType === "RECEIPT" ? "collection" : "adjustment";
  }
}

type Totals = Omit<CustomerSalesRow, "customerId" | "code" | "name" | "customerGroup" | "salesForce" | "closing" | "overdue" | "netWeight" | "netQty" | "netSales"> & {
  weight: number;
};
const blank = (): Totals => ({ opening: 0, salesQty: 0, sales: 0, returnQty: 0, returns: 0, collection: 0, adjustment: 0, vatAit: 0, weight: 0 });

/** Customer Sales (Details): one row per customer with any balance or activity, grouped by sales area. */
export async function customerSalesReport(actor: Actor, raw: unknown): Promise<CustomerSalesReport> {
  const query = customerSalesQuerySchema.parse(raw);
  const unitIds = await scopedBusinessUnitIds(actor);
  const [territory, tree] = await Promise.all([territoryCustomerWhere(query.areaId), salesAreaTree(actor)]);
  const customerWhere: Prisma.CustomerWhereInput = {
    businessUnitId: { in: unitIds },
    ...(query.customerId ? { id: query.customerId } : {}),
    ...(query.customerGroupId ? { customerGroupId: query.customerGroupId } : {}),
    ...territory,
    AND: [await customersInArea(actor)],
  };
  // Sales Setup path of each Sales territory: the linked node and its parents (National > Division > Base).
  const nodeById = new Map(tree.nodes.map((node) => [node.id, node]));
  const pathOfArea = new Map<string, string[]>();
  for (const node of tree.nodes) {
    if (!node.salesAreaId) continue;
    const path: string[] = [];
    for (let at: (typeof tree.nodes)[number] | undefined = node; at; at = at.parentId ? nodeById.get(at.parentId) : undefined) path.unshift(at.name);
    pathOfArea.set(node.salesAreaId, path);
  }
  const scope = {
    businessUnitId: { in: unitIds },
    status: LIVE,
    ...(query.officeId ? { officeId: query.officeId } : {}),
    customer: customerWhere,
  };
  const from = toDbDate(query.from);
  const to = toDbDate(query.to);
  const period = { gte: from, lte: to };
  const weightLines = query.netWeight ? { select: { qty: true, item: { select: { netWeight: true } } } } : { take: 0, select: { qty: true, item: { select: { netWeight: true } } } };

  const [customers, openDelivered, openReturned, openCollected, deliveries, returns, collections] = await Promise.all([
    db().customer.findMany({
      where: customerWhere,
      select: {
        id: true,
        code: true,
        name: true,
        customerGroup: { select: { name: true } },
        territoryId: true,
        territory: { select: { name: true } },
        salesPerson: { select: { name: true } },
      },
    }),
    db().salesDelivery.groupBy({ by: ["customerId"], where: { ...scope, deliveryDate: { lt: from } }, _sum: { totalAmount: true } }),
    db().salesReturn.groupBy({ by: ["customerId"], where: { ...scope, returnDate: { lt: from } }, _sum: { totalAmount: true } }),
    db().salesCollection.groupBy({ by: ["customerId"], where: { ...scope, collectionDate: { lt: from } }, _sum: { amount: true } }),
    db().salesDelivery.findMany({ where: { ...scope, deliveryDate: period }, select: { customerId: true, totalQty: true, totalAmount: true, lines: weightLines } }),
    db().salesReturn.findMany({ where: { ...scope, returnDate: period }, select: { customerId: true, totalQty: true, totalAmount: true, lines: weightLines } }),
    db().salesCollection.findMany({
      where: { ...scope, collectionDate: period },
      select: { customerId: true, amount: true, adjustAccountId: true, deductions: { select: { expense: true, amount: true } } },
    }),
  ]);

  const totals = new Map<string, Totals>();
  const at = (customerId: string) => {
    let value = totals.get(customerId);
    if (!value) totals.set(customerId, (value = blank()));
    return value;
  };
  const weightOf = (lines: { qty: Prisma.Decimal; item: { netWeight: Prisma.Decimal | null } }[]) => lines.reduce((sum, line) => sum + num(line.qty) * num(line.item.netWeight), 0);
  for (const row of openDelivered) at(row.customerId).opening += num(row._sum.totalAmount);
  for (const row of openReturned) at(row.customerId).opening -= num(row._sum.totalAmount);
  for (const row of openCollected) at(row.customerId).opening -= num(row._sum.amount);
  for (const row of deliveries) {
    const value = at(row.customerId);
    value.salesQty += num(row.totalQty);
    value.sales += num(row.totalAmount);
    value.weight += weightOf(row.lines);
  }
  for (const row of returns) {
    const value = at(row.customerId);
    value.returnQty += num(row.totalQty);
    value.returns += num(row.totalAmount);
    value.weight -= weightOf(row.lines);
  }
  for (const row of collections) {
    const value = at(row.customerId);
    const vatAit = row.deductions.filter((deduction) => VAT_AIT.test(deduction.expense)).reduce((sum, deduction) => sum + num(deduction.amount), 0);
    value.vatAit += vatAit;
    if (row.adjustAccountId) value.adjustment += num(row.amount) - vatAit;
    else value.collection += num(row.amount) - vatAit;
  }
  // Journal vouchers against the customers (manual journals, imported ledgers): before From Date into
  // the opening balance, in the period into the column their type names (opening balances stay opening).
  const glLines = customers.length
    ? await db().journalVoucherLine.findMany({
        where: {
          partnerType: "CUSTOMER",
          partnerId: { in: customers.map((customer) => customer.id) },
          voucher: { ...glVoucherWhere(query.officeId), transactionDate: { lte: to } },
        },
        select: { partnerId: true, debit: true, credit: true, voucher: { select: { transactionDate: true, transType: true, journalType: true } } },
      })
    : [];
  for (const line of glLines) {
    const value = at(line.partnerId!);
    const debit = num(line.debit);
    const credit = num(line.credit);
    const column = line.voucher.transactionDate < from ? "opening" : glColumn(line.voucher);
    if (column === "opening") value.opening += debit - credit;
    else if (column === "sales") value.sales += debit - credit;
    else value[column] += credit - debit;
  }

  const active = customers.filter((customer) => {
    const value = totals.get(customer.id);
    return value && [value.opening, value.sales, value.returns, value.collection, value.adjustment, value.vatAit].some((amount) => Math.abs(amount) >= 0.005);
  });
  const aged = active.length ? await customerBalances({ businessUnitIds: unitIds, asOf: to, customerIds: active.map((customer) => customer.id) }) : new Map();

  const groups = new Map<string, CustomerSalesGroup>();
  for (const customer of active) {
    const value = totals.get(customer.id)!;
    const path = query.groupWise
      ? [customer.customerGroup?.name ?? "No Customer Group"]
      : ((customer.territoryId ? pathOfArea.get(customer.territoryId) : undefined) ??
        // A territory not placed in the Sales Setup tree, or no territory at all.
        [customer.territory ? `${customer.territory.name} (not in Sales Setup)` : "No Sales Territory"]);
    const key = path.join("\u0000");
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { path, rows: [] }));
    const netSales = money(value.sales - value.returns);
    const opening = money(value.opening);
    group.rows.push({
      customerId: customer.id,
      code: customer.code,
      name: customer.name,
      customerGroup: customer.customerGroup?.name ?? null,
      salesForce: customer.salesPerson?.name ?? null,
      opening,
      salesQty: round3(value.salesQty),
      sales: money(value.sales),
      returnQty: round3(value.returnQty),
      returns: money(value.returns),
      netQty: round3(value.salesQty - value.returnQty),
      netSales,
      collection: money(value.collection),
      adjustment: money(value.adjustment),
      vatAit: money(value.vatAit),
      closing: money(opening + netSales - value.collection - value.adjustment - value.vatAit),
      overdue: money(aged.get(customer.id)?.overdue ?? 0),
      netWeight: query.netWeight ? round3(value.weight) : null,
    });
  }
  const byText = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base" });
  return {
    groups: [...groups.values()]
      .sort((a, b) => a.path.reduce((order, part, index) => order || byText(part, b.path[index] ?? ""), 0))
      .map((group) => ({ ...group, rows: group.rows.sort((a, b) => byText(a.name, b.name)) })),
  };
}

/**
 * The Sales Setup tree (Configuration › Sales Config › Sales Setup) of the actor's business units, from
 * the top layer down to the layer customers are linked to (the one marked as the Sales territory).
 */
export async function salesAreaTree(actor: Actor): Promise<{ layers: SalesAreaTree["layers"]; nodes: (SalesAreaTree["nodes"][number] & { salesAreaId: string | null })[] }> {
  const unitIds = await scopedBusinessUnitIds(actor);
  const layers = await db().salesTerritoryLayer.findMany({
    where: { businessUnitId: { in: unitIds } },
    select: { id: true, businessUnitId: true, level: true, name: true, isTerritory: true },
    orderBy: { level: "asc" },
  });
  // Per business unit, the layers above and including its territory layer (all of them when none is marked).
  const shown = layers.filter((layer) => {
    const territory = layers.find((candidate) => candidate.businessUnitId === layer.businessUnitId && candidate.isTerritory);
    return !territory || layer.level <= territory.level;
  });
  const nodes = shown.length
    ? await db().salesTerritoryNode.findMany({
        where: { layerId: { in: shown.map((layer) => layer.id) }, isActive: true },
        select: { id: true, layerId: true, parentId: true, name: true, salesAreaId: true },
        orderBy: { name: "asc" },
      })
    : [];
  return { layers: shown.map(({ id, level, name }) => ({ id, level, name })), nodes };
}

/** The customer's sales, returns and collections in the period, each with its journal voucher. */
export async function customerSalesLedger(actor: Actor, raw: unknown): Promise<CustomerLedger> {
  const query = customerLedgerQuerySchema.parse(raw);
  const unitIds = await scopedBusinessUnitIds(actor);
  const customer = await db().customer.findFirst({ where: { id: query.customerId, businessUnitId: { in: unitIds }, AND: [await customersInArea(actor)] }, select: { code: true, name: true } });
  if (!customer) throw notFound("Customer");
  const scope = { businessUnitId: { in: unitIds }, status: LIVE, customerId: query.customerId, ...(query.officeId ? { officeId: query.officeId } : {}) };
  const period = { gte: toDbDate(query.from), lte: toDbDate(query.to) };
  const office = { select: { name: true } } as const;
  const before = { lt: toDbDate(query.from) };
  const productLines = {
    select: { uom: true, qty: true, rate: true, vatPercent: true, vatAmount: true, amount: true, item: { select: { code: true, name: true } } },
  } as const;
  const items = (lines: { uom: string | null; qty: Prisma.Decimal; rate: Prisma.Decimal; vatPercent: Prisma.Decimal; vatAmount: Prisma.Decimal; amount: Prisma.Decimal; item: { code: string; name: string } }[]) =>
    lines.map((line) => ({
      code: line.item.code,
      name: line.item.name,
      uom: line.uom,
      qty: round3(num(line.qty)),
      rate: num(line.rate),
      vatPercent: num(line.vatPercent),
      vatAmount: num(line.vatAmount),
      amount: num(line.amount),
    }));
  const [deliveries, returns, collections, glVouchers, openDelivered, openReturned, openCollected, openGl] = await Promise.all([
    db().salesDelivery.findMany({
      where: { ...scope, deliveryDate: period },
      select: { id: true, number: true, challanNo: true, deliveryDate: true, totalAmount: true, office, salesOrder: { select: { id: true, number: true } }, lines: productLines },
    }),
    db().salesReturn.findMany({
      where: { ...scope, returnDate: period },
      select: { id: true, number: true, returnDate: true, totalAmount: true, office, delivery: { select: { number: true } }, lines: productLines },
    }),
    db().salesCollection.findMany({ where: { ...scope, collectionDate: period }, select: { id: true, number: true, collectionDate: true, amount: true, method: true, reference: true, moneyReceiptNo: true, office } }),
    db().journalVoucher.findMany({
      where: { ...glVoucherWhere(query.officeId), transactionDate: period, lines: { some: { partnerType: "CUSTOMER", partnerId: query.customerId } } },
      select: {
        id: true,
        voucherNumber: true,
        transactionDate: true,
        officeName: true,
        narration: true,
        lines: { select: { accountName: true, narration: true, debit: true, credit: true, partnerType: true, partnerId: true }, orderBy: { lineNo: "asc" } },
      },
    }),
    // Opening balance, worked out as the Customer Sales report does.
    db().salesDelivery.aggregate({ where: { ...scope, deliveryDate: before }, _sum: { totalAmount: true } }),
    db().salesReturn.aggregate({ where: { ...scope, returnDate: before }, _sum: { totalAmount: true } }),
    db().salesCollection.aggregate({ where: { ...scope, collectionDate: before }, _sum: { amount: true } }),
    db().journalVoucherLine.aggregate({
      where: { partnerType: "CUSTOMER", partnerId: query.customerId, voucher: { ...glVoucherWhere(query.officeId), transactionDate: before } },
      _sum: { debit: true, credit: true },
    }),
  ]);
  const opening = money(
    num(openDelivered._sum.totalAmount) - num(openReturned._sum.totalAmount) - num(openCollected._sum.amount) + num(openGl._sum.debit) - num(openGl._sum.credit),
  );
  const vouchers = await db().journalVoucher.findMany({
    where: { sourceType: { in: [...SALES_SOURCES] }, sourceId: { in: [...deliveries, ...returns, ...collections].map((row) => row.id) } },
    select: { id: true, voucherNumber: true, sourceId: true, lines: { select: { accountName: true, debit: true, credit: true }, orderBy: { lineNo: "asc" } } },
  });
  const voucherOf = new Map(vouchers.map((voucher) => [voucher.sourceId, voucher]));
  /** Accounts on the other side of the customer's entry (credits for a sale, debits for a receipt). */
  const contra = (id: string, side: "debit" | "credit", fallback: string) => {
    const voucher = voucherOf.get(id);
    const names = voucher ? [...new Set(voucher.lines.filter((line) => num(line[side]) > 0).map((line) => line.accountName))] : [];
    return names.length ? names.join(", ") : fallback;
  };

  type Draft = Omit<CustomerLedgerEntry, "balance">;
  const entries: Draft[] = [
    ...deliveries.map((row) => ({
      date: fromDbDate(row.deliveryDate),
      office: row.office?.name ?? null,
      voucherId: voucherOf.get(row.id)?.id ?? null,
      transactionNo: voucherOf.get(row.id)?.voucherNumber ?? row.number,
      link: row.salesOrder ? paths.order(row.salesOrder.id) : paths.delivery(row.id),
      items: items(row.lines),
      contraAccounts: contra(row.id, "credit", "Sales revenue"),
      narration: [`Sales Invoice: ${row.number}`, row.salesOrder && `Sales Order: ${row.salesOrder.number}`, row.challanNo && `Challan: ${row.challanNo}`].filter(Boolean).join(", "),
      debit: num(row.totalAmount),
      credit: 0,
    })),
    ...returns.map((row) => ({
      date: fromDbDate(row.returnDate),
      office: row.office?.name ?? null,
      voucherId: voucherOf.get(row.id)?.id ?? null,
      transactionNo: voucherOf.get(row.id)?.voucherNumber ?? row.number,
      link: paths.salesReturn(row.id),
      items: items(row.lines),
      contraAccounts: contra(row.id, "debit", "Sales return"),
      narration: [`Sales Return: ${row.number}`, row.delivery && `Sales Invoice: ${row.delivery.number}`].filter(Boolean).join(", "),
      debit: 0,
      credit: num(row.totalAmount),
    })),
    ...collections.map((row) => ({
      date: fromDbDate(row.collectionDate),
      office: row.office?.name ?? null,
      voucherId: voucherOf.get(row.id)?.id ?? null,
      transactionNo: voucherOf.get(row.id)?.voucherNumber ?? row.number,
      link: paths.collection(row.id),
      items: [],
      contraAccounts: contra(row.id, "debit", COLLECTION_METHOD_LABELS[row.method]),
      narration: [`Collection: ${row.number} (${COLLECTION_METHOD_LABELS[row.method]})`, row.moneyReceiptNo && `MR: ${row.moneyReceiptNo}`, row.reference].filter(Boolean).join(", "),
      debit: 0,
      credit: num(row.amount),
    })),
    // Journal vouchers against the customer that no sales document made (manual, imported ledgers).
    ...glVouchers.flatMap((voucher) => {
      const own = voucher.lines.filter((line) => line.partnerType === "CUSTOMER" && line.partnerId === query.customerId);
      const debit = own.reduce((sum, line) => sum + num(line.debit), 0);
      const credit = own.reduce((sum, line) => sum + num(line.credit), 0);
      const others = voucher.lines.filter((line) => !own.includes(line));
      return [
        {
          date: fromDbDate(voucher.transactionDate),
          office: voucher.officeName,
          voucherId: voucher.id,
          transactionNo: voucher.voucherNumber,
          link: null,
          items: [],
          contraAccounts: [...new Set(others.map((line) => line.narration || line.accountName))].join(", "),
          narration: voucher.narration,
          debit: money(debit),
          credit: money(credit),
        },
      ];
    }),
  ].sort((a, b) => a.date.localeCompare(b.date) || b.debit - a.debit || a.transactionNo.localeCompare(b.transactionNo));

  let balance = opening;
  const withBalance = entries.map((entry) => {
    balance = money(balance + entry.debit - entry.credit);
    return { ...entry, balance };
  });
  const totalDebit = money(entries.reduce((sum, entry) => sum + entry.debit, 0));
  const totalCredit = money(entries.reduce((sum, entry) => sum + entry.credit, 0));
  const during = money(totalDebit - totalCredit);
  return { customer, opening, entries: withBalance, totalDebit, totalCredit, balance: during, closing: money(opening + during) };
}

/** A voucher posted from a sales document of the actor's business units (Account Journal Details). */
export async function salesJournalDetail(actor: Actor, id: string): Promise<JournalDetail> {
  const unitIds = await scopedBusinessUnitIds(actor);
  const voucher = await db().journalVoucher.findFirst({
    where: { id },
    select: {
      id: true,
      voucherNumber: true,
      transactionDate: true,
      journalType: true,
      transType: true,
      sourceType: true,
      sourceId: true,
      officeName: true,
      narration: true,
      createdBy: true,
      preparedBy: true,
      lines: { select: { accountCode: true, accountName: true, narration: true, debit: true, credit: true, partnerType: true, partnerId: true }, orderBy: { lineNo: "asc" } },
    },
  });
  if (!voucher) throw notFound("Voucher");
  const area = await customerInArea(actor);
  let owned: number;
  if (SALES_SOURCES.includes(voucher.sourceType as (typeof SALES_SOURCES)[number]) && voucher.sourceId) {
    const where = { id: voucher.sourceId, businessUnitId: { in: unitIds }, ...area };
    owned =
      voucher.sourceType === "SALES_DELIVERY"
        ? await db().salesDelivery.count({ where })
        : voucher.sourceType === "SALES_RETURN"
          ? await db().salesReturn.count({ where })
          : await db().salesCollection.count({ where });
  } else {
    // A journal against a customer of the actor's business units (and sales area).
    const customerIds = voucher.lines.filter((line) => line.partnerType === "CUSTOMER" && line.partnerId).map((line) => line.partnerId!);
    owned = customerIds.length ? await db().customer.count({ where: { id: { in: customerIds }, businessUnitId: { in: unitIds }, AND: [await customersInArea(actor)] } }) : 0;
  }
  if (!owned) throw notFound("Voucher");
  const lines = voucher.lines.map((line) => ({ accountCode: line.accountCode, accountName: line.accountName, remarks: line.narration, debit: num(line.debit), credit: num(line.credit) }));
  return {
    id: voucher.id,
    voucherNumber: voucher.voucherNumber,
    date: fromDbDate(voucher.transactionDate),
    voucherType: VOUCHER_TYPES[voucher.sourceType ?? ""] ?? VOUCHER_TYPES[voucher.transType ?? ""] ?? voucher.journalType,
    officeName: voucher.officeName,
    narration: voucher.narration,
    createdBy: voucher.preparedBy ?? voucher.createdBy,
    lines,
    totalDebit: money(lines.reduce((sum, line) => sum + line.debit, 0)),
    totalCredit: money(lines.reduce((sum, line) => sum + line.credit, 0)),
  };
}
