import { Prisma } from "@/generated/prisma/client";
import { badRequest } from "@/lib/api/errors";
import { inWindow, nowWallClock, toWallClock } from "../lib/promo-dates";
import type { PosSetupKind } from "./pos-setup.service";

/**
 * The terminal's pricing: item prices from the item master, then the business unit's
 * POS setup (product discounts, auto special discounts, VAT discounts, the VAT rate,
 * vouchers and loyalty points). The terminal shows a quote from here and the sale is
 * priced again here when it is saved, so the browser never decides a price.
 */

type Tx = Prisma.TransactionClient;
type Data = Record<string, unknown>;

export interface PriceLineModifierInput {
  groupId: string;
  optionId: string;
}

export interface PriceRequest {
  counterId?: string;
  lines: { itemId: string; qty: number; rate: number; discount: number; modifiers?: PriceLineModifierInput[] }[];
  /** Extra bill discount the cashier typed. */
  discount: number;
  /** Used only when the business unit has no VAT entry in Sales Setup. */
  vatPercent: number;
  customerName?: string;
  customerMobile?: string;
  voucherCode?: string;
  redeemPoints?: number;
  redeemOtp?: string;
}

export interface AppliedPromotion {
  kind: "PRODUCT_DISCOUNT" | "SPECIAL_DISCOUNT" | "VAT_DISCOUNT" | "VOUCHER" | "POINTS_REDEEMED" | "POINTS_EARNED";
  recordId: string;
  name: string;
  amount: number;
  points?: number;
}

export interface PricedLine {
  itemId: string;
  qty: number;
  rate: number;
  /** Product-offer discount plus the cashier's line discount. */
  discount: number;
  productDiscount: number;
  amount: number;
  vatExempt: boolean;
}

export interface PricedSale {
  lines: PricedLine[];
  subtotal: number;
  specialDiscount: number;
  manualDiscount: number;
  /** Bill discount (special + cashier's). */
  discount: number;
  taxable: number;
  vatPercent: number;
  /** The VAT rate came from Sales Setup (the cashier's VAT % was not used). */
  vatFromSetup: boolean;
  vatAmount: number;
  total: number;
  voucherAmount: number;
  pointsRedeemed: number;
  pointsAmount: number;
  /** What the customer still pays after voucher and points. */
  amountDue: number;
  pointsEarned: number;
  promotions: AppliedPromotion[];
  /** Rows to update when the sale is saved. */
  usage: { voucherRowId?: string; voucherCode?: string; otpRowId?: string };
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => {
  const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
};
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const same = (a: unknown, b: unknown) => str(a).toLowerCase() === str(b).toLowerCase() && str(a) !== "";
const isActive = (d: Data) => str(d.status) === "" || str(d.status) === "Active";
const isAll = (v: unknown) => str(v) === "" || /^all\b/i.test(str(v));

/** "15%" → 15 % of the base; "100 ৳" / "100" → 100 taka. */
function discountValue(spec: unknown, base: number): number {
  const s = str(spec) || String(spec ?? "");
  const n = num(s);
  if (n <= 0) return 0;
  return s.includes("%") ? (base * Math.min(n, 100)) / 100 : n;
}

const PROMO_KINDS: PosSetupKind[] = [
  "PRODUCT_DISCOUNT",
  "SPECIAL_DISCOUNT",
  "VAT_DISCOUNT",
  "VAT_SETUP",
  "VOUCHER",
  "POINT_OFFER",
  "REDEEM_OTP",
  "MODIFIER_GROUP",
  "OUTLET_OVERRIDE",
];

async function loadPromoRecords(tx: Tx, businessUnitId: string) {
  const rows = await tx.posSetupRecord.findMany({
    where: { businessUnitId, kind: { in: PROMO_KINDS } },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: { id: true, kind: true, recordKey: true, data: true },
  });
  const byKind = new Map<string, { rowId: string; key: string; data: Data }[]>();
  for (const r of rows) {
    const data = (r.data && typeof r.data === "object" && !Array.isArray(r.data) ? r.data : {}) as Data;
    const list = byKind.get(r.kind) ?? [];
    list.push({ rowId: r.id, key: r.recordKey, data });
    byKind.set(r.kind, list);
  }
  return (kind: PosSetupKind) => byKind.get(kind) ?? [];
}

/**
 * Loyalty points a customer has: earned minus redeemed on completed sales of the business unit,
 * less what part returns took back (points earned on returned goods) and plus what they gave back
 * (points spent on returned goods).
 */
export async function pointsBalance(tx: Tx, businessUnitId: string, mobile: string): Promise<number> {
  const [row] = await tx.$queryRaw<{ earned: number | null; redeemed: number | null; reversed: number | null; restored: number | null }[]>(Prisma.sql`
    WITH s AS (
      SELECT "id", "promotions" FROM "pos_sales"
       WHERE "businessUnitId" = ${businessUnitId}::uuid AND "customerMobile" = ${mobile} AND "status" = 'COMPLETED'
    ), r AS (
      SELECT ret."pointsReversed", ret."pointsRestored" FROM "pos_sale_returns" ret JOIN s ON s."id" = ret."saleId"
    )
    SELECT (SELECT COALESCE(SUM(COALESCE(("promotions"->>'pointsEarned')::numeric, 0)), 0) FROM s)::float8 AS earned,
           (SELECT COALESCE(SUM(COALESCE(("promotions"->>'pointsRedeemed')::numeric, 0)), 0) FROM s)::float8 AS redeemed,
           (SELECT COALESCE(SUM("pointsReversed"), 0) FROM r)::float8 AS reversed,
           (SELECT COALESCE(SUM("pointsRestored"), 0) FROM r)::float8 AS restored`);
  return Math.max(0, num(row?.earned) - num(row?.reversed) - (num(row?.redeemed) - num(row?.restored)));
}

/** Locks the business unit's vouchers and OTPs until the transaction ends (one checkout uses them at a time). */
export async function lockPromotionUsage(tx: Tx, businessUnitId: string): Promise<void> {
  await tx.$queryRaw(Prisma.sql`
    SELECT 1 FROM "pos_setup_records"
     WHERE "businessUnitId" = ${businessUnitId}::uuid AND "kind" IN ('VOUCHER', 'REDEEM_OTP')
       FOR UPDATE`);
}

export async function priceSale(tx: Tx, businessUnitId: string, req: PriceRequest, now: Date = new Date()): Promise<PricedSale> {
  const clock = nowWallClock(now);
  const records = await loadPromoRecords(tx, businessUnitId);
  const promotions: AppliedPromotion[] = [];

  const itemIds = [...new Set(req.lines.map((l) => l.itemId))];
  const items = await tx.item.findMany({
    where: { id: { in: itemIds }, businessUnitId },
    select: { id: true, code: true, barcode: true, name: true, salesRate: true, category: { select: { name: true } } },
  });
  if (items.length !== itemIds.length) throw badRequest("Some items are not sold in this business unit.");
  const itemById = new Map(items.map((i) => [i.id, i]));

  // ── Product discounts: the best active offer per item ──
  const productOffers = records("PRODUCT_DISCOUNT").filter(
    (r) => isActive(r.data) && Array.isArray(r.data.items) && inWindow(clock, r.data.fromDateTime, r.data.toDateTime, "DMY"),
  );
  const unitOffer = (itemId: string, rate: number) => {
    let best: { value: number; rowKey: string; name: string } | null = null;
    for (const offer of productOffers) {
      for (const it of offer.data.items as Data[]) {
        if (str(it.itemId) !== itemId) continue;
        const value = Math.min(rate, /^(amount|fixed)$/i.test(str(it.discountBy)) ? num(it.discountValue) : (rate * Math.min(num(it.discountValue), 100)) / 100);
        if (value > 0 && (!best || value > best.value)) best = { value, rowKey: offer.key, name: str(offer.data.offerName) || "Product discount" };
      }
    }
    return best;
  };

  // ── VAT discounts: lines that carry no VAT now ──
  const vatOffers = records("VAT_DISCOUNT").filter((r) => isActive(r.data) && inWindow(clock, r.data.startTime, r.data.endTime, "DMY"));
  const vatOfferFor = (item: (typeof items)[number]) =>
    vatOffers.find((r) => {
      const codes = str(r.data.itemBarcode)
        .split(",")
        .map((c) => c.trim().toLowerCase())
        .filter(Boolean);
      if (codes.length) return codes.includes(item.code.toLowerCase()) || (!!item.barcode && codes.includes(item.barcode.toLowerCase()));
      return isAll(r.data.category) || same(r.data.category, item.category?.name);
    });

  // ── Outlet price overrides & paid modifier options ──
  const outletPriceByItem = new Map<string, number>();
  if (req.counterId) {
    for (const r of records("OUTLET_OVERRIDE")) {
      if (!isActive(r.data) || str(r.data.counterId) !== req.counterId) continue;
      if (r.data.available === false) continue;
      const ovPrice = r.data.overridePrice;
      if (typeof ovPrice === "number" && Number.isFinite(ovPrice) && ovPrice >= 0) {
        outletPriceByItem.set(str(r.data.itemId), ovPrice);
      }
    }
  }
  const modifierPriceMap = new Map<string, number>();
  for (const r of records("MODIFIER_GROUP")) {
    if (!isActive(r.data) || !Array.isArray(r.data.options)) continue;
    for (const opt of r.data.options as Data[]) {
      const optId = str(opt.id);
      if (optId) modifierPriceMap.set(`${r.key}:${optId}`, Math.max(0, num(opt.price)));
    }
  }

  const build = (withOffers: boolean, withManual: boolean) =>
    req.lines.map((l) => {
      const item = itemById.get(l.itemId)!;
      const master = num(item.salesRate);
      const override = outletPriceByItem.get(l.itemId);
      const baseRate = override !== undefined ? override : master > 0 ? master : l.rate;
      const modExtra = (l.modifiers ?? []).reduce((s, m) => s + (modifierPriceMap.get(`${m.groupId}:${m.optionId}`) ?? 0), 0);
      // The item master (or outlet override) + verified modifier options sets the authoritative rate.
      const rate = r2(baseRate + modExtra);
      const gross = l.qty * rate;
      const offer = withOffers ? unitOffer(l.itemId, rate) : null;
      const productDiscount = r2(Math.min(gross, offer ? offer.value * l.qty : 0));
      const manual = withManual ? r2(Math.min(Math.max(0, l.discount), gross - productDiscount)) : 0;
      return { line: l, item, rate, gross, offer, productDiscount, manual, amount: r2(gross - productDiscount - manual) };
    });

  let lines = build(true, true);
  const sum = (ls: typeof lines) => r2(ls.reduce((t, l) => t + l.amount, 0));
  let subtotal = sum(lines);

  // ── Special discount: the largest auto-applied one the bill qualifies for ──
  const specials = records("SPECIAL_DISCOUNT").filter((r) => {
    const d = r.data;
    if (!isActive(d) || d.isAutoApplied !== true || d.isRequiredApproval === true) return false;
    const from = str(d.fromDate) ? `${str(d.fromDate)} ${str(d.startTime) === "-" ? "" : str(d.startTime)}` : "";
    const to = str(d.toDate) ? `${str(d.toDate)} ${str(d.endTime) === "-" ? "" : str(d.endTime)}` : "";
    return inWindow(clock, from.trim(), to.trim(), "DMY");
  });
  const qualifies = (d: Data, base: number) => base >= num(d.minAmount) && (num(d.maxAmount) <= 0 || base <= num(d.maxAmount));
  const pickSpecial = (base: number) => {
    let best: { rec: (typeof specials)[number]; value: number } | null = null;
    for (const rec of specials) {
      if (!qualifies(rec.data, base)) continue;
      const value = r2(Math.min(base, discountValue(rec.data.amountOrPercentage, base)));
      if (value > 0 && (!best || value > best.value)) best = { rec, value };
    }
    return best;
  };
  let special = pickSpecial(subtotal);
  if (special?.rec.data.isOnlyDiscountApplied === true) {
    // "Only this discount": product offers and the cashier's discounts do not stack with it.
    lines = build(false, false);
    subtotal = sum(lines);
    special = pickSpecial(subtotal);
  }
  const exclusive = special?.rec.data.isOnlyDiscountApplied === true;
  const specialDiscount = special?.value ?? 0;
  const manualDiscount = exclusive ? 0 : r2(Math.min(Math.max(0, req.discount), subtotal - specialDiscount));
  const discount = r2(specialDiscount + manualDiscount);

  for (const l of lines) {
    if (l.offer && l.productDiscount > 0) {
      const prev = promotions.find((p) => p.kind === "PRODUCT_DISCOUNT" && p.recordId === l.offer!.rowKey);
      if (prev) prev.amount = r2(prev.amount + l.productDiscount);
      else promotions.push({ kind: "PRODUCT_DISCOUNT", recordId: l.offer.rowKey, name: l.offer.name, amount: l.productDiscount });
    }
  }
  if (special) promotions.push({ kind: "SPECIAL_DISCOUNT", recordId: special.rec.key, name: str(special.rec.data.offerName) || "Special discount", amount: specialDiscount });

  // ── VAT: the rate from Sales Setup, none on VAT-discounted lines ──
  const vatEntry = records("VAT_SETUP")
    .filter((r) => isActive(r.data))
    .sort((a, b) => str(b.data.effectiveDate).localeCompare(str(a.data.effectiveDate)))
    .find((r) => !str(r.data.effectiveDate) || (toWallClock(r.data.effectiveDate, "DMY") ?? "") <= clock);
  const vatPercent = vatEntry ? Math.min(100, Math.max(0, num(vatEntry.data.vatPercent))) : req.vatPercent;
  const taxable = r2(Math.max(0, subtotal - discount));
  let exemptAmount = 0;
  const priced: PricedLine[] = lines.map((l) => {
    const vatOffer = vatPercent > 0 ? vatOfferFor(l.item) : undefined;
    if (vatOffer) {
      exemptAmount += l.amount;
      const prev = promotions.find((p) => p.kind === "VAT_DISCOUNT" && p.recordId === vatOffer.key);
      const vatSaved = subtotal > 0 ? r2(((l.amount * taxable) / subtotal) * (vatPercent / 100)) : 0;
      if (prev) prev.amount = r2(prev.amount + vatSaved);
      else promotions.push({ kind: "VAT_DISCOUNT", recordId: vatOffer.key, name: `VAT discount (${str(vatOffer.data.category) || "items"})`, amount: vatSaved });
    }
    return {
      itemId: l.line.itemId,
      qty: l.line.qty,
      rate: l.rate,
      discount: r2(l.productDiscount + l.manual),
      productDiscount: l.productDiscount,
      amount: l.amount,
      vatExempt: !!vatOffer,
    };
  });
  const vatBase = subtotal > 0 ? taxable * (1 - exemptAmount / subtotal) : 0;
  const vatAmount = r2((vatBase * vatPercent) / 100);
  const total = r2(taxable + vatAmount);

  // ── Voucher ──
  const usage: PricedSale["usage"] = {};
  let voucherAmount = 0;
  const code = str(req.voucherCode);
  if (code) {
    const voucher = records("VOUCHER").find((r) => str(r.data.voucherCode).toLowerCase() === code.toLowerCase());
    if (!voucher) throw badRequest(`Voucher ${code} was not found.`);
    const d = voucher.data;
    if (!isActive(d)) throw badRequest(`Voucher ${code} is not active.`);
    if (!inWindow(clock, d.activationDate, d.expiryDate, "MDY")) throw badRequest(`Voucher ${code} is not valid today.`);
    const count = Math.max(1, num(d.count));
    const pending = d.pendingAmount === undefined ? num(d.amount) : num(d.pendingAmount);
    if (num(d.usedCount) >= count || pending <= 0) throw badRequest(`Voucher ${code} is used up.`);
    if (total < num(d.minSalesAmount)) throw badRequest(`Voucher ${code} needs a bill of at least ${num(d.minSalesAmount).toFixed(2)}.`);
    if (!isAll(d.customer)) {
      const forCustomer = same(d.customer, req.customerMobile) || same(d.customer, req.customerName);
      if (!forCustomer) throw badRequest(`Voucher ${code} belongs to another customer.`);
    }
    voucherAmount = r2(Math.min(pending, num(d.amount) / count, total));
    usage.voucherRowId = voucher.rowId;
    usage.voucherCode = str(d.voucherCode);
    promotions.push({ kind: "VOUCHER", recordId: voucher.key, name: `${str(d.voucherType) || "Voucher"} ${str(d.voucherCode)}`, amount: voucherAmount });
  }

  // ── Loyalty points ──
  const pointOffer = records("POINT_OFFER").find(
    (r) => isActive(r.data) && num(r.data.perOrderValue) > 0 && inWindow(clock, r.data.fromDate, r.data.toDate, "MDY"),
  );
  const mobile = str(req.customerMobile);
  let pointsRedeemed = 0;
  let pointsAmount = 0;
  const wanted = Math.floor(Math.max(0, req.redeemPoints ?? 0));
  if (wanted > 0) {
    if (!mobile) throw badRequest("Enter the customer's mobile number to redeem points.");
    if (!pointOffer || num(pointOffer.data.perPointValue) <= 0) throw badRequest("No point offer is running, so points cannot be redeemed.");
    const otp = records("REDEEM_OTP").find(
      (r) =>
        str(r.data.mobileNo) === mobile &&
        str(r.data.otp) === str(req.redeemOtp) &&
        str(r.data.status) === "Active" &&
        (toWallClock(r.data.expiredDateTime, "DMY", true) ?? "") >= clock,
    );
    if (!str(req.redeemOtp) || !otp) throw badRequest("The redeem OTP is wrong or has expired.");
    const balance = await pointsBalance(tx, businessUnitId, mobile);
    if (wanted > balance) throw badRequest(`The customer has only ${balance} points.`);
    const perPoint = num(pointOffer.data.perPointValue);
    pointsRedeemed = Math.min(wanted, Math.floor((total - voucherAmount) / perPoint));
    pointsAmount = r2(pointsRedeemed * perPoint);
    usage.otpRowId = otp.rowId;
    if (pointsRedeemed > 0) {
      promotions.push({ kind: "POINTS_REDEEMED", recordId: pointOffer.key, name: str(pointOffer.data.offerName) || "Points", amount: pointsAmount, points: pointsRedeemed });
    }
  }
  const amountDue = r2(Math.max(0, total - voucherAmount - pointsAmount));

  let pointsEarned = 0;
  if (pointOffer && mobile) {
    const excluded = new Set(
      (Array.isArray(pointOffer.data.excludedItems) ? (pointOffer.data.excludedItems as Data[]) : []).map((x) => str(x.barcode).toLowerCase()).filter(Boolean),
    );
    const excludedAmount = lines.filter((l) => excluded.has(l.item.code.toLowerCase()) || (!!l.item.barcode && excluded.has(l.item.barcode.toLowerCase()))).reduce((t, l) => t + l.amount, 0);
    const eligible = Math.max(0, amountDue - (subtotal > 0 ? (excludedAmount / subtotal) * amountDue : 0));
    pointsEarned = Math.floor(eligible / num(pointOffer.data.perOrderValue)) * Math.max(0, num(pointOffer.data.offerPoint));
    if (num(pointOffer.data.cap) > 0) pointsEarned = Math.min(pointsEarned, num(pointOffer.data.cap));
    if (pointsEarned > 0) promotions.push({ kind: "POINTS_EARNED", recordId: pointOffer.key, name: str(pointOffer.data.offerName) || "Points", amount: 0, points: pointsEarned });
  }

  return {
    lines: priced,
    subtotal,
    specialDiscount,
    manualDiscount,
    discount,
    taxable,
    vatPercent,
    vatFromSetup: !!vatEntry,
    vatAmount,
    total,
    voucherAmount,
    pointsRedeemed,
    pointsAmount,
    amountDue,
    pointsEarned,
    promotions,
    usage,
  };
}

/** Records the voucher use and spends the OTP (inside the sale's transaction, after lockPromotionUsage). */
export async function commitPromotionUsage(tx: Tx, priced: PricedSale, by: string): Promise<void> {
  if (priced.usage.voucherRowId && priced.voucherAmount > 0) {
    const row = await tx.posSetupRecord.findUniqueOrThrow({ where: { id: priced.usage.voucherRowId }, select: { data: true } });
    const d = row.data as Data;
    const pending = d.pendingAmount === undefined ? num(d.amount) : num(d.pendingAmount);
    await tx.posSetupRecord.update({
      where: { id: priced.usage.voucherRowId },
      data: {
        data: { ...d, usedCount: num(d.usedCount) + 1, usedAmount: r2(num(d.usedAmount) + priced.voucherAmount), pendingAmount: r2(Math.max(0, pending - priced.voucherAmount)) } as Prisma.InputJsonObject,
        updatedBy: by,
      },
    });
  }
  if (priced.usage.otpRowId) {
    const row = await tx.posSetupRecord.findUniqueOrThrow({ where: { id: priced.usage.otpRowId }, select: { data: true } });
    await tx.posSetupRecord.update({
      where: { id: priced.usage.otpRowId },
      data: { data: { ...(row.data as Data), status: "Used" } as Prisma.InputJsonObject, updatedBy: by },
    });
  }
}

/** Gives a voided sale's voucher amount back (its points stop counting because the sale is voided). */
/**
 * A part return puts the returned share of a voucher back on it. The last return of the bill
 * (`final`) also gives back the use, as a void does.
 */
export async function restoreVoucherShare(tx: Tx, businessUnitId: string, promotions: unknown, amount: number, final: boolean, by: string): Promise<void> {
  const applied = (promotions && typeof promotions === "object" ? (promotions as { applied?: AppliedPromotion[] }).applied : undefined) ?? [];
  const voucher = applied.find((p) => p.kind === "VOUCHER");
  const back = r2(amount);
  if (!voucher || (back <= 0 && !final)) return;
  await lockPromotionUsage(tx, businessUnitId);
  const row = await tx.posSetupRecord.findUnique({
    where: { businessUnitId_kind_recordKey: { businessUnitId, kind: "VOUCHER", recordKey: voucher.recordId } },
    select: { id: true, data: true },
  });
  if (!row) return;
  const d = row.data as Data;
  await tx.posSetupRecord.update({
    where: { id: row.id },
    data: {
      data: {
        ...d,
        usedCount: final ? Math.max(0, num(d.usedCount) - 1) : num(d.usedCount),
        usedAmount: r2(Math.max(0, num(d.usedAmount) - back)),
        pendingAmount: r2(Math.min(num(d.amount), num(d.pendingAmount) + back)),
      } as Prisma.InputJsonObject,
      updatedBy: by,
    },
  });
}

export async function releasePromotionUsage(tx: Tx, businessUnitId: string, promotions: unknown, by: string): Promise<void> {
  const applied = (promotions && typeof promotions === "object" ? (promotions as { applied?: AppliedPromotion[] }).applied : undefined) ?? [];
  const voucher = applied.find((p) => p.kind === "VOUCHER");
  if (!voucher || voucher.amount <= 0) return;
  await lockPromotionUsage(tx, businessUnitId);
  const row = await tx.posSetupRecord.findUnique({
    where: { businessUnitId_kind_recordKey: { businessUnitId, kind: "VOUCHER", recordKey: voucher.recordId } },
    select: { id: true, data: true },
  });
  if (!row) return;
  const d = row.data as Data;
  await tx.posSetupRecord.update({
    where: { id: row.id },
    data: {
      data: {
        ...d,
        usedCount: Math.max(0, num(d.usedCount) - 1),
        usedAmount: r2(Math.max(0, num(d.usedAmount) - voucher.amount)),
        pendingAmount: r2(Math.min(num(d.amount), num(d.pendingAmount) + voucher.amount)),
      } as Prisma.InputJsonObject,
      updatedBy: by,
    },
  });
}
