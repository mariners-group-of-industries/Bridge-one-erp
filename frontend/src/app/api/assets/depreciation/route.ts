import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { badRequest, notFound } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { db } from "@/lib/prisma/client";
import { nextMonthlyDocNo, resolveOfficeNameById } from "@/lib/doc-serial";

const r2 = (n: number) => Math.round(n * 100) / 100;
const toIsoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

function computePeriodDep(asset: {
  capitalizedCost: unknown;
  purchaseCost: unknown;
  salvageValue: unknown;
  usefulLifeYears: number;
  depreciationMethod: string;
  depreciationRate: unknown;
  netBookValue: unknown;
}, periodType: string): { openingNbv: number; amount: number; closingNbv: number } {
  const cost = Number(asset.capitalizedCost || asset.purchaseCost || 0);
  const salvage = Number(asset.salvageValue || 0);
  const openingNbv = Number(asset.netBookValue || 0);
  if (asset.depreciationMethod === "NON_DEPRECIABLE" || openingNbv <= salvage || cost <= 0) {
    return { openingNbv, amount: 0, closingNbv: openingNbv };
  }

  const periodsPerYear = periodType === "YEARLY" ? 1 : periodType === "QUARTERLY" ? 4 : 12;
  let annualDep = 0;

  if (asset.depreciationMethod === "REDUCING_BALANCE") {
    const rate = Number(asset.depreciationRate || 20) / 100;
    annualDep = openingNbv * rate;
  } else {
    const life = Math.max(1, asset.usefulLifeYears || 5);
    annualDep = Math.max(0, cost - salvage) / life;
  }

  const rawDep = r2(annualDep / periodsPerYear);
  const maxAllowed = r2(Math.max(0, openingNbv - salvage));
  const amount = Math.min(rawDep, maxAllowed);
  return { openingNbv, amount, closingNbv: r2(openingNbv - amount) };
}

export const GET = apiHandler("purchase:read", async (request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  const prisma = db();
  const { searchParams } = new URL(request.url);
  const preview = searchParams.get("preview") === "1";

  if (preview) {
    const periodType = searchParams.get("periodType") || "MONTHLY";
    const assets = await prisma.asset.findMany({
      where: {
        businessUnitId: { in: unitIds },
        lifecycleStatus: "ACTIVE",
        depreciationMethod: { not: "NON_DEPRECIABLE" },
      },
      orderBy: { assetTag: "asc" },
    });

    const lines = assets
      .map((a) => {
        const calc = computePeriodDep(a, periodType);
        return {
          assetId: a.id,
          assetTag: a.assetTag,
          assetName: a.assetName,
          method: a.depreciationMethod,
          openingNbv: calc.openingNbv,
          depreciationAmount: calc.amount,
          closingNbv: calc.closingNbv,
        };
      })
      .filter((x) => x.depreciationAmount > 0);

    return ok({
      assetCount: lines.length,
      totalDepreciation: r2(lines.reduce((s, l) => s + l.depreciationAmount, 0)),
      lines,
    });
  }

  const runs = await prisma.assetDepreciationRun.findMany({
    where: { businessUnitId: { in: unitIds } },
    include: { entries: { orderBy: { assetTag: "asc" } } },
    orderBy: { createdAt: "desc" },
  });

  return ok(
    runs.map((r) => ({
      ...r,
      runDate: toIsoDate(r.runDate),
      totalDepreciation: Number(r.totalDepreciation),
      reversedAt: r.reversedAt ? r.reversedAt.toISOString() : null,
      createdAt: r.createdAt.toISOString(),
      entries: r.entries.map((e) => ({
        ...e,
        openingNbv: Number(e.openingNbv),
        depreciationAmount: Number(e.depreciationAmount),
        closingNbv: Number(e.closingNbv),
      })),
    }))
  );
});

/** Post a depreciation run for a periodKey (e.g. "2026-11") and bookType ("FINANCIAL" | "TAX"). */
export const POST = apiHandler("purchase:write", async (request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  if (!unitIds.length) throw badRequest("No business unit assigned.");
  const prisma = db();
  const body = (await request.json()) as { periodKey?: string; periodType?: string; bookType?: string };

  const periodKey = String(body.periodKey ?? "").trim();
  const periodType = String(body.periodType ?? "MONTHLY");
  const bookType = String(body.bookType ?? "FINANCIAL");
  if (!periodKey) throw badRequest("Accounting Period (e.g. 2026-11) is required.");

  const businessUnitId = unitIds[0];

  // Prevent duplicate posting for the same period & book
  const dup = await prisma.assetDepreciationRun.findFirst({
    where: { businessUnitId, periodKey, bookType, status: "POSTED" },
  });
  if (dup) throw badRequest(`Depreciation for ${periodKey} (${bookType} book) has already been posted (${dup.runNo}).`);

  const assets = await prisma.asset.findMany({
    where: {
      businessUnitId,
      lifecycleStatus: "ACTIVE",
      depreciationMethod: { not: "NON_DEPRECIABLE" },
    },
    orderBy: { assetTag: "asc" },
  });

  const lines = assets
    .map((a) => {
      const calc = computePeriodDep(a, periodType);
      return { asset: a, ...calc };
    })
    .filter((x) => x.amount > 0);

  if (!lines.length) throw badRequest("No depreciable active assets with remaining book value found.");

  const totalDep = r2(lines.reduce((s, l) => s + l.amount, 0));
  const distinctOfficeIds = [...new Set(lines.map((l) => l.asset.officeId).filter((id): id is string => Boolean(id)))];
  const runOfficeName = distinctOfficeIds.length === 1 ? await resolveOfficeNameById(prisma, distinctOfficeIds[0]) : null;
  const runNo = await nextMonthlyDocNo("DEP", runOfficeName, periodKey, async (stem) =>
    (
      await prisma.assetDepreciationRun.findFirst({
        where: { runNo: { startsWith: stem } },
        orderBy: { runNo: "desc" },
        select: { runNo: true },
      })
    )?.runNo,
  );
  const jvRef = runNo.replace(/^DEP-/, "JV-");

  const created = await prisma.$transaction(async (tx) => {
    // Delete any previously reversed run for the same periodKey+bookType before creating fresh posted run
    await tx.assetDepreciationRun.deleteMany({
      where: { businessUnitId, periodKey, bookType, status: "REVERSED" },
    });

    const run = await tx.assetDepreciationRun.create({
      data: {
        businessUnitId,
        runNo,
        periodKey,
        periodType,
        bookType,
        runDate: new Date(),
        assetCount: lines.length,
        totalDepreciation: totalDep,
        journalVoucherRef: jvRef,
        status: "POSTED",
        postedBy: actor.name ?? actor.id,
        entries: {
          create: lines.map((l) => ({
            assetId: l.asset.id,
            assetTag: l.asset.assetTag,
            assetName: l.asset.assetName,
            periodKey,
            bookType,
            method: l.asset.depreciationMethod,
            openingNbv: l.openingNbv,
            depreciationAmount: l.amount,
            closingNbv: l.closingNbv,
          })),
        },
      },
      include: { entries: true },
    });

    // Update Asset Master NBV & Accumulated Depreciation for FINANCIAL book
    if (bookType === "FINANCIAL") {
      for (const l of lines) {
        await tx.asset.update({
          where: { id: l.asset.id },
          data: {
            accumulatedDepreciation: r2(Number(l.asset.accumulatedDepreciation) + l.amount),
            netBookValue: l.closingNbv,
            activityLogs: {
              create: {
                action: "DEPRECIATED",
                description: `Period ${periodKey} depreciation posted: ৳${l.amount.toLocaleString("en-IN")} (New NBV: ৳${l.closingNbv.toLocaleString("en-IN")}) · ${jvRef}.`,
                actorName: actor.name ?? actor.id,
              },
            },
          },
        });
      }
    }

    return run;
  });

  return ok({
    ...created,
    runDate: toIsoDate(created.runDate),
    totalDepreciation: Number(created.totalDepreciation),
    createdAt: created.createdAt.toISOString(),
  });
});

/** Authorized Reversal of a Posted Depreciation Run. */
export const PATCH = apiHandler("purchase:write", async (request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  const prisma = db();
  const body = (await request.json()) as { id?: string; action?: string };
  if (!body.id || body.action !== "REVERSE") throw badRequest("Provide run id and action=REVERSE.");

  const run = await prisma.assetDepreciationRun.findFirst({
    where: { id: body.id, businessUnitId: { in: unitIds } },
    include: { entries: true },
  });
  if (!run) throw notFound("Depreciation run not found.");
  if (run.status === "REVERSED") throw badRequest("This run is already reversed.");

  await prisma.$transaction(async (tx) => {
    await tx.assetDepreciationRun.update({
      where: { id: run.id },
      data: {
        status: "REVERSED",
        reversedBy: actor.name ?? actor.id,
        reversedAt: new Date(),
      },
    });

    if (run.bookType === "FINANCIAL") {
      for (const e of run.entries) {
        const asset = await tx.asset.findUnique({ where: { id: e.assetId } });
        if (!asset) continue;
        const amt = Number(e.depreciationAmount);
        await tx.asset.update({
          where: { id: asset.id },
          data: {
            accumulatedDepreciation: Math.max(0, r2(Number(asset.accumulatedDepreciation) - amt)),
            netBookValue: r2(Number(asset.netBookValue) + amt),
            activityLogs: {
              create: {
                action: "DEPRECIATION_REVERSED",
                description: `Reversed depreciation run ${run.runNo} (${run.periodKey}): restored ৳${amt.toLocaleString("en-IN")}.`,
                actorName: actor.name ?? actor.id,
              },
            },
          },
        });
      }
    }
  });

  return ok({ reversed: true });
});
