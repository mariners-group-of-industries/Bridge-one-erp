import { NextResponse } from "next/server";
import { inPickedUnit } from "@/lib/accounting/unit-scope";
import { db } from "@/lib/prisma/client";
import { apiHandler } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { createVoucherInTx } from "@/lib/accounting/accounts-service";
import { nextMonthlyDocNo } from "@/lib/doc-serial";
import type { Actor } from "@/lib/auth/actor";
import { denyUnless } from "@/lib/permissions/require";
import { approvalNote, recordApproval, recordRejection } from "@/lib/approval/engine";

async function handlePATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
  actor: Actor
) {
  try {
    const { id } = await params;
    const body = await request.json();
    const action = String(body?.action || "").toUpperCase();
    if (action === "APPROVE" || action === "REJECT") {
      const denied = denyUnless(actor, "/accounts/fund-transfers", "approve");
      if (denied) return denied;
    }
    const prisma = db();

    const transfer = await prisma.fundTransfer.findUnique({ where: { id } });
    if (!transfer || !(await inPickedUnit(actor, transfer.fromOfficeId, transfer.toOfficeId))) {
      return NextResponse.json({ success: false, error: "Fund transfer not found" }, { status: 404 });
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (action === "APPROVE") {
        // Configuration › Approval Setup ("Fund Transfer"): every stage approves before the transfer is approved.
        const office = transfer.fromOfficeId ? await tx.office.findUnique({ where: { id: transfer.fromOfficeId }, select: { businessUnitId: true } }) : null;
        const gate = await recordApproval(tx, actor, {
          feature: "Fund Transfer",
          documentId: id,
          businessUnitId: office?.businessUnitId ?? null,
          amount: Number(body.approvedAmount ?? transfer.requestedAmount),
        });
        if (!gate.final) return { ...transfer, approvalNote: approvalNote(gate) };
        return tx.fundTransfer.update({
          where: { id },
          data: {
            approvedAmount: Number(body.approvedAmount ?? transfer.requestedAmount),
            status: "APPROVED",
          },
        });
      }

      if (action === "REJECT") {
        const office = transfer.fromOfficeId ? await tx.office.findUnique({ where: { id: transfer.fromOfficeId }, select: { businessUnitId: true } }) : null;
        await recordRejection(tx, actor, {
          feature: "Fund Transfer",
          documentId: id,
          businessUnitId: office?.businessUnitId ?? null,
          comment: body.comments || body.comment || body.reason || null,
        });
        return tx.fundTransfer.update({
          where: { id },
          data: { status: "REJECTED" },
        });
      }

      if (action === "DISPATCH") {
        if (transfer.status.toUpperCase() !== "APPROVED") {
          throw new AppError(409, "CONFLICT", "Fund transfer must be approved in Multilayer Approval before dispatch.");
        }
        const sent = Number(body.transferredAmount || transfer.approvedAmount || transfer.requestedAmount);
        const fromAcc =
          (transfer.fromAccountId && (await tx.account.findUnique({ where: { id: transfer.fromAccountId } }))) ||
          (await tx.account.findFirst({ where: { isGroup: false, code: { in: ["1120", "10101001", "1110"] } } }));
        const transitAcc =
          (await tx.account.findFirst({ where: { code: "1150", isGroup: false } })) ||
          (await tx.account.findFirst({ where: { accountType: "ASSET", isGroup: false } }));

        if (fromAcc && transitAcc) {
          await createVoucherInTx(tx, {
            transactionDate: new Date(),
            officeId: transfer.fromOfficeId,
            officeName: transfer.fromOfficeName,
            journalType: "CONTRA",
            narration: `Fund Transfer Dispatched: ${transfer.transferNumber} (${transfer.fromOfficeName} → ${transfer.toOfficeName})`,
            referenceNumber: transfer.transferNumber,
            status: "POSTED",
            createdBy: actor.name || "Accounts User",
            approvedBy: actor.name || "Accounts User",
            lines: [
              { accountId: transitAcc.id, accountCode: transitAcc.code, accountName: transitAcc.name, debit: sent, credit: 0, narration: "Fund in transit" },
              { accountId: fromAcc.id, accountCode: fromAcc.code, accountName: fromAcc.name, debit: 0, credit: sent, narration: "Dispatched from source" },
            ],
          });
        }

        const outCode = await nextMonthlyDocNo("FTO", transfer.fromOfficeName || transfer.toOfficeName, new Date(), async (stem) =>
          (
            await tx.fundTransfer.findFirst({
              where: { outCode: { startsWith: stem } },
              orderBy: { outCode: "desc" },
              select: { outCode: true },
            })
          )?.outCode,
        );

        return tx.fundTransfer.update({
          where: { id },
          data: {
            outCode,
            transferredAmount: sent,
            status: "IN_TRANSIT",
            dispatchedAt: new Date(),
          },
        });
      }

      if (action === "RECEIVE") {
        const curStatus = transfer.status.toUpperCase();
        if (curStatus !== "APPROVED" && curStatus !== "IN_TRANSIT") {
          throw new AppError(409, "CONFLICT", "Fund transfer must be approved before receiving.");
        }
        const received = Number(body.receivedAmount || transfer.transferredAmount || transfer.requestedAmount);
        const toAcc =
          (transfer.toAccountId && (await tx.account.findUnique({ where: { id: transfer.toAccountId } }))) ||
          (await tx.account.findFirst({ where: { isGroup: false, code: { in: ["10101001", "1110", "1120"] } } }));
        const transitAcc =
          (await tx.account.findFirst({ where: { code: "1150", isGroup: false } })) ||
          (await tx.account.findFirst({ where: { accountType: "ASSET", isGroup: false } }));

        if (toAcc && transitAcc) {
          await createVoucherInTx(tx, {
            transactionDate: new Date(),
            officeId: transfer.toOfficeId,
            officeName: transfer.toOfficeName,
            journalType: "CONTRA",
            narration: `Fund Transfer Received: ${transfer.transferNumber} at ${transfer.toOfficeName}`,
            referenceNumber: transfer.transferNumber,
            status: "POSTED",
            createdBy: actor.name || "Accounts User",
            approvedBy: actor.name || "Accounts User",
            lines: [
              { accountId: toAcc.id, accountCode: toAcc.code, accountName: toAcc.name, debit: received, credit: 0, narration: "Received at destination" },
              { accountId: transitAcc.id, accountCode: transitAcc.code, accountName: transitAcc.name, debit: 0, credit: received, narration: "Clear transit balance" },
            ],
          });
        }

        const receiveCode = await nextMonthlyDocNo("FTR", transfer.toOfficeName || transfer.fromOfficeName, new Date(), async (stem) =>
          (
            await tx.fundTransfer.findFirst({
              where: { receiveCode: { startsWith: stem } },
              orderBy: { receiveCode: "desc" },
              select: { receiveCode: true },
            })
          )?.receiveCode,
        );

        return tx.fundTransfer.update({
          where: { id },
          data: {
            receiveCode,
            receivedAmount: received,
            receivedPerson: actor.name,
            status: "RECEIVED",
            receivedAt: new Date(),
          },
        });
      }

      if (action === "RETURN") {
        const amt = Number(transfer.transferredAmount || transfer.requestedAmount);
        if (transfer.status === "IN_TRANSIT" && amt > 0) {
          const fromAcc =
            (transfer.fromAccountId && (await tx.account.findUnique({ where: { id: transfer.fromAccountId } }))) ||
            (await tx.account.findFirst({ where: { isGroup: false, code: { in: ["1120", "10101001", "1110"] } } }));
          const transitAcc = await tx.account.findFirst({ where: { code: "1150", isGroup: false } });
          if (fromAcc && transitAcc) {
            await createVoucherInTx(tx, {
              transactionDate: new Date(),
              officeId: transfer.fromOfficeId,
              officeName: transfer.fromOfficeName,
              journalType: "REVERSAL",
              narration: `Fund Transfer Returned: ${transfer.transferNumber}. Reason: ${body.reason || "Returned"}`,
              referenceNumber: transfer.transferNumber,
              status: "POSTED",
              createdBy: actor.name || "Accounts User",
              approvedBy: actor.name || "Accounts User",
              lines: [
                { accountId: fromAcc.id, accountCode: fromAcc.code, accountName: fromAcc.name, debit: amt, credit: 0, narration: "Returned to source" },
                { accountId: transitAcc.id, accountCode: transitAcc.code, accountName: transitAcc.name, debit: 0, credit: amt, narration: "Clear transit" },
              ],
            });
          }
        }
        const returnCode = await nextMonthlyDocNo("RET", transfer.toOfficeName || transfer.fromOfficeName, new Date(), async (stem) =>
          (
            await tx.fundTransfer.findFirst({
              where: { returnCode: { startsWith: stem } },
              orderBy: { returnCode: "desc" },
              select: { returnCode: true },
            })
          )?.returnCode,
        );

        return tx.fundTransfer.update({
          where: { id },
          data: {
            returnCode,
            status: "RETURNED",
          },
        });
      }

      return transfer;
    });

    return NextResponse.json({ success: true, data: updated });
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    console.error("Failed to update fund transfer:", error);
    return NextResponse.json({ success: false, error: "Failed to update fund transfer" }, { status: 500 });
  }
}

export const PATCH = apiHandler("accounts:write", handlePATCH);
