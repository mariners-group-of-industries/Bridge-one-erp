import { NextResponse } from "next/server";
import { inPickedUnit } from "@/lib/accounting/unit-scope";
import { db } from "@/lib/prisma/client";
import { apiHandler } from "@/lib/api/handler";
import { AppError } from "@/lib/api/errors";
import { createVoucherInTx } from "@/lib/accounting/accounts-service";
import type { Actor } from "@/lib/auth/actor";
import { denyUnless } from "@/lib/permissions/require";
import { approvalNote, approvalTrail, hasApprovalPipeline, recordApproval, recordRejection } from "@/lib/approval/engine";

async function handlePATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
  actor: Actor
) {
  try {
    const { id } = await params;
    const body = await request.json();
    const action = String(body?.action || "").toUpperCase();
    const requestedStatus = String(body?.status || "").toUpperCase();
    // Approving or rejecting an expense / advance is a decision, not an edit.
    if (
      action === "APPROVE" ||
      action === "REJECT" ||
      requestedStatus === "APPROVED" ||
      requestedStatus === "REJECTED"
    ) {
      const denied = denyUnless(actor, "/accounts/expenses", "approve");
      if (denied) return denied;
    }
    const prisma = db();

    const existing = await prisma.expenseRecord.findUnique({ where: { id }, include: { lines: { orderBy: { lineNo: "asc" } } } });
    if (!existing || !(await inPickedUnit(actor, existing.officeId))) {
      return NextResponse.json({ success: false, error: "Expense record not found" }, { status: 404 });
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (action === "PAY" || action === "DISBURSE" || requestedStatus === "PAID") {
        if (existing.status === "PAID" || existing.status === "DISBURSED") return existing;
        if (existing.status.toUpperCase() !== "APPROVED") {
          throw new AppError(409, "CONFLICT", "Record must be approved in Multilayer Approval before payment or disbursement.");
        }

        const targetStatus = existing.recordKind === "ADVANCE" ? "DISBURSED" : "PAID";
        const res = await tx.expenseRecord.update({
          where: { id },
          data: {
            status: targetStatus,
            approvedBy: actor.name,
            paidAt: new Date(),
          },
        });

        const creditAcc =
          (existing.paymentMethod === "CASH"
            ? await tx.account.findFirst({ where: { isGroup: false, code: { in: ["10101001", "1110"] } } })
            : await tx.account.findFirst({
                where: {
                  isGroup: false,
                  OR: [{ accountSubtype: "CASH_AT_BANK" }, { parentCode: "10102" }, { code: "1120" }],
                },
              })) ||
          (await tx.account.findFirst({ where: { isGroup: false, code: { in: ["10101001", "1110"] } } }));
        const debitAcc =
          (existing.accountId && (await tx.account.findUnique({ where: { id: existing.accountId } }))) ||
          (await tx.account.findFirst({ where: { accountType: existing.recordKind === "ADVANCE" ? "ASSET" : "EXPENSE", isGroup: false } }));

        if (debitAcc && creditAcc) {
          await createVoucherInTx(tx, {
            transactionDate: new Date(),
            officeId: existing.officeId,
            officeName: existing.officeName,
            journalType: "PAYMENT",
            narration: `Disbursement/Payment for ${existing.expenseNumber} (${existing.payeeName})`,
            referenceNumber: existing.expenseNumber,
            status: "POSTED",
            createdBy: actor.name || "Accounts User",
            approvedBy: actor.name || "Accounts User",
            lines: [
              // Each expense line is its own debit; without lines the single expense account takes it all.
              ...(existing.lines.length
                ? existing.lines.map((l) => ({ accountId: l.accountId, accountCode: l.accountCode, accountName: l.accountName, debit: Number(l.amount), credit: 0, narration: l.remarks || existing.description }))
                : [{ accountId: debitAcc.id, accountCode: debitAcc.code, accountName: debitAcc.name, debit: Number(existing.amount), credit: 0, narration: existing.description }]),
              { accountId: creditAcc.id, accountCode: creditAcc.code, accountName: creditAcc.name, debit: 0, credit: Number(existing.amount), narration: `Paid via ${existing.paymentMethod}` },
            ],
          });
        }
        return res;
      }

      if (action === "SETTLE") {
        if (!["APPROVED", "DISBURSED", "PAID"].includes(existing.status.toUpperCase())) {
          throw new AppError(409, "CONFLICT", "Record must be approved before settlement.");
        }
        const settleAmt = Number(body.settledAmount ?? existing.amount);
        return tx.expenseRecord.update({
          where: { id },
          data: {
            settledAmount: settleAmt,
            status: "SETTLED",
          },
        });
      }

      if (action === "APPROVE" || requestedStatus === "APPROVED") {
        const office = existing.officeId ? await tx.office.findUnique({ where: { id: existing.officeId }, select: { businessUnitId: true } }) : null;
        const docScope = { businessUnitId: office?.businessUnitId ?? null, amount: Number(existing.amount) };
        const feature =
          existing.recordKind === "ADVANCE" && (await hasApprovalPipeline(tx, "Advance", docScope))
            ? "Advance"
            : "Expense";
        const gate = await recordApproval(tx, actor, {
          feature,
          documentId: id,
          businessUnitId: office?.businessUnitId ?? null,
          amount: Number(existing.amount),
          comment: body.comments || body.comment || null,
        });
        if (!gate.final) {
          return {
            ...existing,
            status: "PENDING",
            approvalNote: approvalNote(gate),
          };
        }
        return tx.expenseRecord.update({
          where: { id },
          data: {
            status: "APPROVED",
            approvedBy: actor.name || "Accounts User",
          },
        });
      }

      if (action === "REJECT" || requestedStatus === "REJECTED") {
        const office = existing.officeId ? await tx.office.findUnique({ where: { id: existing.officeId }, select: { businessUnitId: true } }) : null;
        const docScope = { businessUnitId: office?.businessUnitId ?? null, amount: Number(existing.amount) };
        const feature =
          existing.recordKind === "ADVANCE" && (await hasApprovalPipeline(tx, "Advance", docScope))
            ? "Advance"
            : "Expense";
        await recordRejection(tx, actor, {
          feature,
          documentId: id,
          businessUnitId: office?.businessUnitId ?? null,
          comment: body.comments || body.comment || null,
        });
        return tx.expenseRecord.update({
          where: { id },
          data: {
            status: "REJECTED",
          },
        });
      }

      if (requestedStatus && ["APPROVED", "PAID", "DISBURSED", "SETTLED"].includes(requestedStatus)) {
        throw new AppError(409, "CONFLICT", "Approval decisions must go through Multilayer Approval.");
      }

      return tx.expenseRecord.update({
        where: { id },
        data: {
          status: body.status ?? existing.status,
          approvedBy: existing.approvedBy,
        },
      });
    });

    return NextResponse.json({ success: true, data: updated });
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    console.error("Failed to update expense record:", error);
    return NextResponse.json({ success: false, error: "Failed to update expense record" }, { status: 500 });
  }
}

async function handleGET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
  actor: Actor
) {
  try {
    const { id } = await params;
    const expense = await db().expenseRecord.findUnique({
      where: { id },
      include: { lines: { orderBy: { lineNo: "asc" } } },
    });
    if (!expense || !(await inPickedUnit(actor, expense.officeId))) {
      return NextResponse.json({ success: false, error: "Expense record not found" }, { status: 404 });
    }
    const trail = await approvalTrail("Expense", id);
    return NextResponse.json({ success: true, data: { ...expense, approvalTrail: trail } });
  } catch (error) {
    console.error("Failed to fetch expense record:", error);
    return NextResponse.json({ success: false, error: "Failed to fetch expense record" }, { status: 500 });
  }
}

export const GET = apiHandler("accounts:read", handleGET);
export const PATCH = apiHandler("accounts:write", handlePATCH);
