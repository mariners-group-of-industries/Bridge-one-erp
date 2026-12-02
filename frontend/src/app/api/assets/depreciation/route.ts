import { badRequest, notFound } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { db } from "@/lib/prisma/client";
import { nextMonthlyDocNo, resolveOfficeNameById } from "@/lib/doc-serial";
import type { Prisma } from "@/generated/prisma/client";
import { assetAccess } from "@/features/assets/server/scope";
import { assertPeriodPostable, depreciationLines } from "@/features/assets/server/depreciation";

const r2 = (n: number) => Math.round(n * 100) / 100;
const toIsoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export const GET = apiHandler("purchase:read", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const unitIds = access.unitIds;
  const prisma = db();
  const { searchParams } = new URL(request.url);
  const preview = searchParams.get("preview") === "1";

  if (preview) {
    const periodType = searchParams.get("periodType") || "MONTHLY";
    // The same lines the post makes for this period (default: the current month / quarter / year).
    const now = new Date();
    const periodKey =
      searchParams.get("periodKey") ||
      (periodType === "YEARLY"
        ? String(now.getFullYear())
        : periodType === "QUARTERLY"
          ? `${now.getFullYear()}-Q${Math.floor(now.getMonth() / 3) + 1}`
          : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`);
    const bookType = searchParams.get("bookType") || "FINANCIAL";
    const lines = (await depreciationLines(prisma, access.direct, periodType, periodKey, bookType)).map((l) => ({
      assetId: l.asset.id,
      assetTag: l.asset.assetTag,
      assetName: l.asset.assetName,
      method: l.asset.depreciationMethod,
      openingNbv: l.openingNbv,
      depreciationAmount: l.amount,
      closingNbv: l.closingNbv,
    }));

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
  const access = await assetAccess(actor);
  const unitIds = access.unitIds;
  if (!unitIds.length) throw badRequest("No business unit assigned.");
  const prisma = db();
  const body = (await request.json()) as { periodKey?: string; periodType?: string; bookType?: string };

  const periodKey = String(body.periodKey ?? "").trim();
  const periodType = String(body.periodType ?? "MONTHLY");
  const bookType = String(body.bookType ?? "FINANCIAL");
  if (!periodKey) throw badRequest("Accounting Period (e.g. 2026-11) is required.");
  if (!["MONTHLY", "QUARTERLY", "YEARLY"].includes(periodType)) throw badRequest("Period type must be MONTHLY, QUARTERLY or YEARLY.");
  if (!["FINANCIAL", "TAX"].includes(bookType)) throw badRequest("Book must be FINANCIAL or TAX.");

  // One run (and one ledger voucher) per business unit; a unit already posted for the period is skipped.
  if (access.officeIds) throw badRequest("Posting depreciation needs access to every office of the business unit.");
  const requestedUnit = (body as { businessUnitId?: string }).businessUnitId;
  const targetUnits = requestedUnit && unitIds.includes(requestedUnit) ? [requestedUnit] : unitIds;
  const posted: Prisma.AssetDepreciationRunGetPayload<{ include: { entries: true } }>[] = [];
  const skipped: string[] = [];
  for (const businessUnitId of targetUnits) {

    // Prevent duplicate posting for the same period & book
    const dup = await prisma.assetDepreciationRun.findFirst({
      where: { businessUnitId, periodKey, bookType, status: "POSTED" },
    });
    if (dup) {
      skipped.push(dup.runNo);
      continue;
    }

    // Not in the future, same period type as before, the next period in order.
    await assertPeriodPostable(prisma, businessUnitId, bookType, periodType, periodKey);
    // Assets in use by the end of the period, each charged with what is left of its life.
    const lines = await depreciationLines(prisma, { businessUnitId }, periodType, periodKey, bookType);

    if (!lines.length) continue;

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
    posted.push(created);
  }

  if (!posted.length) {
    throw badRequest(
      skipped.length
        ? `Depreciation for ${periodKey} (${bookType} book) has already been posted (${skipped.join(", ")}).`
        : "No depreciable active assets with remaining book value found.",
    );
  }
  const serialize = (r: (typeof posted)[number]) => ({
    ...r,
    runDate: toIsoDate(r.runDate),
    totalDepreciation: Number(r.totalDepreciation),
    createdAt: r.createdAt.toISOString(),
  });
  const runs = posted.map(serialize);
  return ok({
    ...runs[0],
    // Several units: the numbers together and the combined total.
    runNo: runs.map((r) => r.runNo).join(", "),
    journalVoucherRef: runs.map((r) => r.journalVoucherRef).join(", "),
    assetCount: runs.reduce((t, r) => t + r.assetCount, 0),
    totalDepreciation: r2(runs.reduce((t, r) => t + r.totalDepreciation, 0)),
    runs,
    skipped,
  });
});

/** Authorized Reversal of a Posted Depreciation Run. */
export const PATCH = apiHandler("purchase:write", async (request, _context, actor) => {
  const access = await assetAccess(actor);
  const unitIds = access.unitIds;
  const prisma = db();
  const body = (await request.json()) as { id?: string; action?: string };
  if (!body.id || body.action !== "REVERSE") throw badRequest("Provide run id and action=REVERSE.");
  if (access.officeIds) throw badRequest("Reversing depreciation needs access to every office of the business unit.");

  const run = await prisma.assetDepreciationRun.findFirst({
    where: { id: body.id, businessUnitId: { in: unitIds } },
    include: { entries: true },
  });
  if (!run) throw notFound("Depreciation run not found.");
  if (run.status === "REVERSED") throw badRequest("This run is already reversed.");
  // Only the latest run of the book can be reversed, so periods stay in order.
  const later = await prisma.assetDepreciationRun.findFirst({
    where: { businessUnitId: run.businessUnitId, bookType: run.bookType, status: "POSTED", createdAt: { gt: run.createdAt } },
    select: { runNo: true },
  });
  if (later) throw badRequest(`Reverse the later run ${later.runNo} first; runs are reversed from the latest.`);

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
