import { NextResponse } from "next/server";
import { db } from "@/lib/prisma/client";
import { apiHandler } from "@/lib/api/handler";
import { uuidOrNull } from "@/lib/accounting/ids";
import { nextMonthlyDocNo, resolveOfficeNameById } from "@/lib/doc-serial";
import type { Actor } from "@/lib/auth/actor";
import { scopedOfficeIds } from "@/lib/auth/business-unit-scope";
import { hasApprovalPipeline } from "@/lib/approval/engine";
import { denyUnless } from "@/lib/permissions/require";

/** Statuses of a transfer request that still waits for approval. */
const REQUEST_STATUSES = new Set(["SUBMITTED", "DRAFT", "PENDING_APPROVAL"]);

async function handleGET(_request: Request, _context: unknown, actor: Actor) {
  try {
    const prisma = db();
    const officeIds = await scopedOfficeIds(actor);
    const transfers = await prisma.fundTransfer.findMany({
      where: officeIds
        ? { OR: [{ fromOfficeId: { in: officeIds } }, { toOfficeId: { in: officeIds } }] }
        : undefined,
      orderBy: [{ requestDate: "desc" }, { createdAt: "desc" }],
    });
    return NextResponse.json({ success: true, data: transfers });
  } catch (error) {
    console.error("Failed to fetch fund transfers:", error);
    return NextResponse.json({ success: false, error: "Failed to fetch fund transfers" }, { status: 500 });
  }
}

async function handlePOST(request: Request, _context: unknown, actor: Actor) {
  try {
    const body = await request.json();
    // A direct transfer (saved already approved or completed) skips approval, so it needs Approve.
    if (!REQUEST_STATUSES.has(String(body.status || "SUBMITTED").toUpperCase())) {
      const denied = denyUnless(actor, "/accounts/fund-transfers", "approve");
      if (denied) return denied;
    }
    const prisma = db();

    const requestedAmount = Number(body.requestedAmount || 0);
    if (!requestedAmount || requestedAmount <= 0) {
      return NextResponse.json({ success: false, error: "Transfer amount must be positive." }, { status: 400 });
    }

    const reqDate = body.requestDate ? new Date(body.requestDate) : new Date();
    const validReqDate = Number.isNaN(reqDate.getTime()) ? new Date() : reqDate;
    const expDate = body.expectedDate ? new Date(body.expectedDate) : null;
    const fromOfficeId = uuidOrNull(body.fromOfficeId);
    const toOfficeId = uuidOrNull(body.toOfficeId);
    const fromOffice = fromOfficeId
      ? await prisma.office.findUnique({ where: { id: fromOfficeId }, select: { businessUnitId: true } })
      : null;
    const needsApproval = await hasApprovalPipeline(prisma, "Fund Transfer", {
      businessUnitId: fromOffice?.businessUnitId ?? null,
      amount: requestedAmount,
    });
    const effectiveStatus = needsApproval ? "SUBMITTED" : (body.status || "SUBMITTED");
    const reqStatus = String(effectiveStatus).toUpperCase();
    const isCompleted = reqStatus === "COMPLETED" || reqStatus === "RECEIVED";
    const isDispatched = isCompleted || reqStatus === "IN_TRANSIT";
    const fromOfficeNameResolved =
      (typeof body.fromOfficeName === "string" && body.fromOfficeName.trim()) ||
      (await resolveOfficeNameById(prisma, fromOfficeId)) ||
      (typeof body.toOfficeName === "string" && body.toOfficeName.trim()) ||
      (await resolveOfficeNameById(prisma, toOfficeId));
    const toOfficeNameResolved =
      (typeof body.toOfficeName === "string" && body.toOfficeName.trim()) ||
      (await resolveOfficeNameById(prisma, toOfficeId)) ||
      fromOfficeNameResolved;
    const txDateInput = body.requestDate || validReqDate;
    const num = await nextMonthlyDocNo("FT", fromOfficeNameResolved, txDateInput, async (stem) =>
      (
        await prisma.fundTransfer.findFirst({
          where: { transferNumber: { startsWith: stem } },
          orderBy: { transferNumber: "desc" },
          select: { transferNumber: true },
        })
      )?.transferNumber,
    );
    const outCode = isDispatched
      ? await nextMonthlyDocNo("FTO", fromOfficeNameResolved, txDateInput, async (stem) =>
          (
            await prisma.fundTransfer.findFirst({
              where: { outCode: { startsWith: stem } },
              orderBy: { outCode: "desc" },
              select: { outCode: true },
            })
          )?.outCode,
        )
      : null;
    const receiveCode = isCompleted
      ? await nextMonthlyDocNo("FTR", toOfficeNameResolved, txDateInput, async (stem) =>
          (
            await prisma.fundTransfer.findFirst({
              where: { receiveCode: { startsWith: stem } },
              orderBy: { receiveCode: "desc" },
              select: { receiveCode: true },
            })
          )?.receiveCode,
        )
      : null;

    const created = await prisma.fundTransfer.create({
      data: {
        transferNumber: num,
        requestCode: body.requestCode || num,
        outCode,
        receiveCode,
        requestDate: validReqDate,
        expectedDate: expDate && !Number.isNaN(expDate.getTime()) ? expDate : null,
        fromOfficeId,
        fromOfficeName: body.fromOfficeName || "",
        toOfficeId,
        toOfficeName: body.toOfficeName || "",
        fromAccountId: uuidOrNull(body.fromAccountId),
        fromAccountName: body.fromAccountName || "",
        toAccountId: uuidOrNull(body.toAccountId),
        toAccountName: body.toAccountName || "",
        requestedAmount,
        approvedAmount: Number(body.approvedAmount || 0),
        transferredAmount: Number(body.transferredAmount || 0),
        receivedAmount: 0,
        responsiblePerson: body.responsiblePerson || "",
        purpose: body.purpose || "",
        status: effectiveStatus,
      },
    });

    return NextResponse.json({ success: true, data: created }, { status: 201 });
  } catch (error) {
    console.error("Failed to create fund transfer:", error);
    return NextResponse.json({ success: false, error: "Failed to create fund transfer" }, { status: 500 });
  }
}

export const GET = apiHandler("accounts:read", handleGET);
export const POST = apiHandler("accounts:write", handlePOST);

