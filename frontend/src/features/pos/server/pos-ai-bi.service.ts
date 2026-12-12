import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { recipesForUnit } from "./pos-config.service";
import { getReorderSuggestions, listPosWastage } from "./pos-inventory-smart.service";
import { resolveSetupUnit } from "./pos-setup.service";

const num = (v: unknown) => Number(v ?? 0);
const r2 = (n: number) => Math.round(n * 100) / 100;

export interface PosAiInsightItem {
  id: string;
  category: "SALES" | "STOCK" | "PROFITABILITY" | "ANOMALY" | "CUSTOMERS";
  severity: "info" | "warning" | "positive";
  title: string;
  summary: string;
  evidence: string;
  recommendation: string;
}

export interface PosAiInsightsPayload {
  advisoryOnly: true;
  generatedAt: string;
  answer?: string;
  insights: PosAiInsightItem[];
  tierBreakdown: { platinum: number; gold: number; silver: number; regular: number };
}

/**
 * Generates data-grounded advisory POS insights (sales momentum, depletion forecast,
 * menu profitability, void/discount anomaly, wastage & customer tiers). Never mutates data.
 */
export async function getPosAiInsights(actor: Actor, businessUnitId?: string | null, question?: string | null): Promise<PosAiInsightsPayload> {
  const unitId = await resolveSetupUnit(actor, businessUnitId);
  const now = new Date();
  const d7 = new Date(now.getTime() - 7 * 86_400_000);
  const d14 = new Date(now.getTime() - 14 * 86_400_000);

  const [sales14, soldLines14, recipes, reorders, wastages, customerSpend] = await Promise.all([
    db().posSale.findMany({
      where: { businessUnitId: unitId, soldAt: { gte: d14, lte: now } },
      select: { status: true, total: true, discount: true, soldAt: true },
    }),
    db().posSaleLine.findMany({
      where: { sale: { businessUnitId: unitId, status: "COMPLETED", soldAt: { gte: d14, lte: now } } },
      select: { itemId: true, qty: true, amount: true, item: { select: { name: true, purchasePrice: true } } },
    }),
    recipesForUnit(db(), unitId),
    getReorderSuggestions(actor, unitId),
    listPosWastage(actor, unitId),
    db().posSale.groupBy({
      by: ["customerMobile"],
      where: { businessUnitId: unitId, status: "COMPLETED", customerMobile: { not: null } },
      _sum: { total: true },
    }),
  ]);

  let thisWeekRev = 0;
  let prevWeekRev = 0;
  let thisWeekDisc = 0;
  let voidCount = 0;
  for (const s of sales14) {
    if (s.status === "VOIDED") {
      if (s.soldAt >= d7) voidCount += 1;
      continue;
    }
    if (s.soldAt >= d7) {
      thisWeekRev += num(s.total);
      thisWeekDisc += num(s.discount);
    } else {
      prevWeekRev += num(s.total);
    }
  }
  thisWeekRev = r2(thisWeekRev);
  prevWeekRev = r2(prevWeekRev);

  const insights: PosAiInsightItem[] = [];

  // 1. Sales Momentum
  const deltaPct = prevWeekRev > 0 ? r2(((thisWeekRev - prevWeekRev) / prevWeekRev) * 100) : null;
  insights.push({
    id: "sales-momentum",
    category: "SALES",
    severity: deltaPct !== null && deltaPct >= 5 ? "positive" : deltaPct !== null && deltaPct <= -10 ? "warning" : "info",
    title: "7-Day Sales Momentum",
    summary:
      deltaPct !== null
        ? `Sales ${deltaPct >= 0 ? "up" : "down"} ${Math.abs(deltaPct)}% vs prior 7 days (৳${thisWeekRev.toLocaleString()} vs ৳${prevWeekRev.toLocaleString()}).`
        : `Last 7 days sales total ৳${thisWeekRev.toLocaleString()}.`,
    evidence: `7d revenue: ৳${thisWeekRev} | Prior 7d: ৳${prevWeekRev}`,
    recommendation: deltaPct !== null && deltaPct < 0 ? "Review peak-hour staffing and activate targeted item combos." : "Keep top-moving items stocked before weekend rush.",
  });

  // 2. Stock Depletion Alert
  const urgentStock = reorders.filter((r) => r.daysLeft !== null && r.daysLeft <= 3);
  if (urgentStock.length > 0) {
    const top = urgentStock[0];
    insights.push({
      id: "stock-depletion",
      category: "STOCK",
      severity: "warning",
      title: "Low Stock Depletion Risk",
      summary: `${urgentStock.length} item(s) may run out within 3 days, led by ${top.itemName} (${top.onHand} ${top.uom} left).`,
      evidence: `${top.itemName}: ${top.onHand} ${top.uom} on hand, avg ${top.dailyRunRate}/day (~${top.daysLeft}d left)`,
      recommendation: `Raise a purchase requisition for ~${top.suggestedReorderQty} ${top.uom} of ${top.itemName}.`,
    });
  }

  // 3. Menu Margin Engineering
  const dishPerf = new Map<string, { name: string; qty: number; rev: number; cost: number }>();
  for (const l of soldLines14) {
    const rec = recipes.get(l.itemId);
    const unitCost = rec ? rec.reduce((s, ing) => s + ing.qty * (ing.unitCost ?? 0), 0) : num(l.item.purchasePrice);
    const cur = dishPerf.get(l.itemId) ?? { name: l.item.name, qty: 0, rev: 0, cost: 0 };
    cur.qty += num(l.qty);
    cur.rev += num(l.amount);
    cur.cost += num(l.qty) * unitCost;
    dishPerf.set(l.itemId, cur);
  }
  const ranked = [...dishPerf.values()]
    .filter((d) => d.rev > 0)
    .map((d) => ({ ...d, marginPct: r2(((d.rev - d.cost) / d.rev) * 100), profit: r2(d.rev - d.cost) }))
    .sort((a, b) => b.profit - a.profit);
  if (ranked.length > 0) {
    const star = ranked[0];
    insights.push({
      id: "menu-star",
      category: "PROFITABILITY",
      severity: "positive",
      title: `Top Profit Contributor: ${star.name}`,
      summary: `${star.name} generated ৳${star.profit.toLocaleString()} gross contribution (${star.marginPct}% margin) over 14 days.`,
      evidence: `Sold ${star.qty} units | Revenue ৳${r2(star.rev)} | Est. direct cost ৳${r2(star.cost)}`,
      recommendation: "Pin this item to Cashier Favourites and bundle it in combos to lift average ticket size.",
    });
  }

  // 4. Anomaly / Wastage Check
  const discRate = thisWeekRev + thisWeekDisc > 0 ? r2((thisWeekDisc / (thisWeekRev + thisWeekDisc)) * 100) : 0;
  const recentWastageCost = r2(wastages.filter((w) => new Date(w.createdAt) >= d7).reduce((s, w) => s + num(w.totalCost), 0));
  if (voidCount >= 3 || discRate >= 10 || recentWastageCost > 0) {
    insights.push({
      id: "control-anomaly",
      category: "ANOMALY",
      severity: voidCount >= 3 || discRate >= 10 ? "warning" : "info",
      title: "Void, Discount & Wastage Monitor",
      summary: `Last 7d: ${voidCount} voided bill(s), ${discRate}% discount share, ৳${recentWastageCost.toLocaleString()} recorded wastage.`,
      evidence: `Voids: ${voidCount} | Discounts: ৳${r2(thisWeekDisc)} | Wastage: ৳${recentWastageCost}`,
      recommendation: "Review void reasons in Delete History and ensure Manager PIN is enabled for >15% discounts.",
    });
  }

  // 5. Customer Tiers (CRM Sec 08)
  const tierBreakdown = { platinum: 0, gold: 0, silver: 0, regular: 0 };
  for (const c of customerSpend) {
    const spend = num(c._sum.total);
    if (spend >= 50_000) tierBreakdown.platinum += 1;
    else if (spend >= 20_000) tierBreakdown.gold += 1;
    else if (spend >= 5_000) tierBreakdown.silver += 1;
    else tierBreakdown.regular += 1;
  }

  // Optional Natural-Language Query Answer
  let answer: string | undefined;
  const q = (question ?? "").trim().toLowerCase();
  if (q) {
    if (/stock|reorder|short|low/.test(q)) {
      answer = urgentStock.length
        ? `${urgentStock.length} item(s) need restocking soon (top: ${urgentStock[0].itemName} — ${urgentStock[0].onHand} left).`
        : "No critical 3-day stock depletion detected across active items.";
    } else if (/margin|profit|star|dish|top/.test(q)) {
      answer = ranked.length
        ? `Top contributor is ${ranked[0].name} with ৳${ranked[0].profit.toLocaleString()} profit (${ranked[0].marginPct}% margin).`
        : "Not enough completed sales lines in the last 14 days to rank menu profit.";
    } else if (/void|discount|fraud|waste|wastage/.test(q)) {
      answer = `Last 7 days: ${voidCount} void(s), ${discRate}% discount ratio, and ৳${recentWastageCost.toLocaleString()} wastage.`;
    } else if (/customer|tier|vip|loyalty/.test(q)) {
      answer = `Active loyalty base: ${tierBreakdown.platinum} Platinum, ${tierBreakdown.gold} Gold, ${tierBreakdown.silver} Silver, ${tierBreakdown.regular} Regular.`;
    } else {
      answer = `Last 7 days sales: ৳${thisWeekRev.toLocaleString()} (${deltaPct !== null ? `${deltaPct >= 0 ? "+" : ""}${deltaPct}% vs prior week` : "no prior week baseline"}).`;
    }
  }

  return {
    advisoryOnly: true,
    generatedAt: now.toISOString(),
    ...(answer ? { answer } : {}),
    insights,
    tierBreakdown,
  };
}
