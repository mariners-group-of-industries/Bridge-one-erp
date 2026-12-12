import { NextResponse } from "next/server";
import { apiHandler } from "@/lib/api/handler";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { dhakaToday } from "@/features/pos/lib/dhaka-date";
import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";

const num = (v: unknown) => Number(v ?? 0);

async function handleGET(_request: Request, _context: unknown, actor: Actor) {
  const prisma = db();
  // Only the units this user may see (their companies, or the unit picked in the top bar).
  const unitIds = await scopedBusinessUnitIds(actor);
  const units = await prisma.businessUnit.findMany({
    where: { id: { in: unitIds } },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });

  const todayStr = dhakaToday();
  const todayDate = new Date(`${todayStr}T00:00:00.000Z`);

  const rows = await Promise.all(
    units.map(async (u) => {
      const unitOffices = await prisma.office.findMany({
        where: { businessUnitId: u.id },
        select: { id: true },
      });
      const officeIds = unitOffices.map((o) => o.id);

      const [posSalesAgg, runningOrders, pendingPrs, pendingJournals, bankAccounts] = await Promise.all([
        prisma.posSale.aggregate({
          where: { businessUnitId: u.id, status: "COMPLETED", saleDate: todayDate },
          _sum: { total: true },
          _count: { id: true },
        }),
        prisma.posOrder.count({
          where: { businessUnitId: u.id, status: { in: ["OPEN", "HELD", "BILLING"] } },
        }),
        prisma.purchaseRequisition.count({
          where: { businessUnitId: u.id, status: "PENDING" },
        }),
        officeIds.length
          ? prisma.journalVoucher.count({
              where: { officeId: { in: officeIds }, status: "PENDING" },
            })
          : Promise.resolve(0),
        prisma.bankAccount.aggregate({
          where: { businessUnitId: u.id, isActive: true },
          _sum: { currentBalance: true },
        }),
      ]);

      return {
        businessUnitId: u.id,
        code: u.name.slice(0, 4).toUpperCase(),
        name: u.name,
        posSalesToday: num(posSalesAgg._sum?.total),
        posBillsToday: posSalesAgg._count?.id ?? 0,
        runningOrders,
        pendingApprovals: pendingPrs + pendingJournals,
        pendingPrs,
        pendingJournals,
        bankBalance: num(bankAccounts._sum?.currentBalance),
      };
    }),
  );

  const totals = rows.reduce(
    (acc, r) => ({
      posSalesToday: acc.posSalesToday + r.posSalesToday,
      posBillsToday: acc.posBillsToday + r.posBillsToday,
      runningOrders: acc.runningOrders + r.runningOrders,
      pendingApprovals: acc.pendingApprovals + r.pendingApprovals,
      bankBalance: acc.bankBalance + r.bankBalance,
    }),
    { posSalesToday: 0, posBillsToday: 0, runningOrders: 0, pendingApprovals: 0, bankBalance: 0 },
  );

  return NextResponse.json({ success: true, data: { date: todayStr, totals, units: rows } });
}

export const GET = apiHandler("accounts:read", handleGET);
