import { NextResponse } from "next/server";
import { inPickedUnit } from "@/lib/accounting/unit-scope";
import { AppError } from "@/lib/api/errors";
import { db } from "@/lib/prisma/client";
import { apiHandler } from "@/lib/api/handler";
import { applyVoucherLinesToAccounts, createVoucherInTx } from "@/lib/accounting/accounts-service";
import type { Actor } from "@/lib/auth/actor";
import { denyUnless } from "@/lib/permissions/require";
import { approvalNote, recordApproval, recordRejection } from "@/lib/approval/engine";
import { decideAdvance } from "@/features/sales/collections/services/collection.service";

async function handlePATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
  actor: Actor
) {
  try {
    const { id } = await params;
    const body = await request.json();
    const action = String(body?.action || "").toUpperCase();
    // Posting a voucher is its approval; rejecting is the approver's call too.
    if (action === "POST" || action === "REJECT") {
      const denied = denyUnless(actor, "/accounts/journal", "approve");
      if (denied) return denied;
    }
    if (action === "CHANGE_DATE") {
      const denied = denyUnless(actor, "/accounts/journal", "edit");
      if (denied) return denied;
    }
    const prisma = db();

    const voucher = await prisma.journalVoucher.findUnique({
      where: { id },
      include: { lines: true },
    });
    if (!voucher || !(await inPickedUnit(actor, voucher.officeId))) {
      return NextResponse.json({ success: false, error: "Journal voucher not found" }, { status: 404 });
    }

    // An advance collection's voucher waits for the advance's own approval
    // (Sales Collection pipeline: Account Officer → Manager → CEO).
    const advanceId = voucher.sourceType === "SALES_COLLECTION" && voucher.status === "PENDING" ? voucher.sourceId : null;
    if (advanceId && (action === "POST" || action === "REJECT")) {
      const reason = String(body?.reason ?? body?.comment ?? "").trim() || null;
      await decideAdvance(actor, advanceId, action === "POST" ? "approve" : "reject", reason);
      const after = await prisma.journalVoucher.findUnique({ where: { id }, include: { lines: true } });
      return NextResponse.json({ success: true, data: after ?? { ...voucher, status: "REJECTED" } });
    }

    if (action === "REJECT") {
      if (voucher.status !== "PENDING" && voucher.status !== "PENDING_APPROVAL") {
        return NextResponse.json({ success: false, error: "Only vouchers waiting for approval can be rejected." }, { status: 400 });
      }
      const reason = String(body?.reason ?? body?.comment ?? "").trim();
      if (!reason) return NextResponse.json({ success: false, error: "Enter why it is rejected." }, { status: 400 });
      const rejected = await prisma.$transaction(async (tx) => {
        const office = voucher.officeId ? await tx.office.findUnique({ where: { id: voucher.officeId }, select: { businessUnitId: true } }) : null;
        await recordRejection(tx, actor, { feature: "Journal Voucher", documentId: id, businessUnitId: office?.businessUnitId ?? null, amount: Number(voucher.totalDebit), comment: reason });
        return tx.journalVoucher.update({ where: { id }, data: { status: "REJECTED" }, include: { lines: true } });
      });
      return NextResponse.json({ success: true, data: rejected });
    }

    if (action === "POST") {
      if (voucher.status === "POSTED") {
        return NextResponse.json({ success: true, data: voucher });
      }
      if (voucher.status === "REVERSED") {
        return NextResponse.json({ success: false, error: "Reversed vouchers cannot be posted." }, { status: 400 });
      }

      const updated = await prisma.$transaction(async (tx) => {
        // Configuration › Approval Setup ("Journal Voucher"): every stage approves before the voucher posts.
        const office = voucher.officeId ? await tx.office.findUnique({ where: { id: voucher.officeId }, select: { businessUnitId: true } }) : null;
        const gate = await recordApproval(tx, actor, {
          feature: "Journal Voucher",
          documentId: id,
          businessUnitId: office?.businessUnitId ?? null,
          amount: Number(voucher.totalDebit),
        });
        if (!gate.final) return { ...voucher, approvalNote: approvalNote(gate) };
        const res = await tx.journalVoucher.update({
          where: { id },
          data: {
            status: "POSTED",
            approvedBy: actor.name || "Admin",
            postedAt: new Date(),
          },
          include: { lines: true },
        });
        await applyVoucherLinesToAccounts(tx, res.lines, 1);
        return res;
      });
      return NextResponse.json({ success: true, data: updated });
    }

    if (action === "CHANGE_DATE") {
      const dateStr = String(body?.transactionDate ?? "").trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
        return NextResponse.json({ success: false, error: "Enter a valid transaction date (YYYY-MM-DD)." }, { status: 400 });
      }
      const nextDate = new Date(`${dateStr}T00:00:00.000Z`);
      if (Number.isNaN(nextDate.getTime())) {
        return NextResponse.json({ success: false, error: "Invalid transaction date." }, { status: 400 });
      }
      const year = nextDate.getUTCFullYear();
      const month = nextDate.getUTCMonth();
      const fyStart = month >= 6 ? year : year - 1;
      const fiscalYear = `${fyStart}-${fyStart + 1}`;
      const updated = await prisma.journalVoucher.update({
        where: { id },
        data: { transactionDate: nextDate, fiscalYear },
        include: { lines: true },
      });
      return NextResponse.json({ success: true, data: updated });
    }

    if (action === "REVERSE") {
      if (voucher.status !== "POSTED") {
        return NextResponse.json({ success: false, error: "Only POSTED vouchers can be reversed." }, { status: 400 });
      }
      if (voucher.reversedById) {
        return NextResponse.json({ success: false, error: "Voucher is already reversed." }, { status: 400 });
      }

      const result = await prisma.$transaction(async (tx) => {
        const reversal = await createVoucherInTx(tx, {
          voucherNumber: `REV-${voucher.voucherNumber}`,
          transactionDate: new Date(),
          officeId: voucher.officeId,
          officeName: voucher.officeName,
          fiscalYear: voucher.fiscalYear,
          journalType: "REVERSAL",
          narration: `Reversal of ${voucher.voucherNumber}: ${body.reason || "Adjustment"}`,
          referenceNumber: voucher.voucherNumber,
          status: "POSTED",
          createdBy: actor.name || "Admin",
          approvedBy: actor.name || "Admin",
          lines: voucher.lines.map((l) => ({
            accountId: l.accountId,
            accountCode: l.accountCode,
            accountName: l.accountName,
            debit: Number(l.credit),
            credit: Number(l.debit),
            narration: `Rev: ${l.narration || voucher.voucherNumber}`,
            costCenterId: l.costCenterId,
          })),
        });

        await tx.journalVoucher.update({
          where: { id: reversal.id },
          data: { reversalOfId: voucher.id },
        });
        await tx.journalVoucher.update({
          where: { id: voucher.id },
          data: { status: "REVERSED", reversedById: reversal.id },
        });
        return reversal;
      });

      return NextResponse.json({ success: true, data: result });
    }

    return NextResponse.json({ success: false, error: "Unsupported journal action" }, { status: 400 });
  } catch (error) {
    // An approval refusal ("waiting for stage 2 …") is the approver's answer, not a server failure.
    if (error instanceof AppError) return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    console.error("Failed to update Journal Voucher:", error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : "Failed to update Journal Voucher" },
      { status: 500 }
    );
  }
}

async function handleDELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
  actor: Actor
) {
  try {
    const { id } = await params;
    const prisma = db();
    const voucher = await prisma.journalVoucher.findUnique({ where: { id } });
    if (!voucher || !(await inPickedUnit(actor, voucher.officeId))) {
      return NextResponse.json({ success: false, error: "Voucher not found" }, { status: 404 });
    }
    if (voucher.sourceType) {
      return NextResponse.json({ success: false, error: "This voucher was made by its document. Approve or reject it instead of deleting it." }, { status: 400 });
    }
    if (voucher.status === "POSTED") {
      return NextResponse.json(
        { success: false, error: "Cannot delete a POSTED voucher. Use Reverse instead." },
        { status: 400 }
      );
    }
    await prisma.journalVoucher.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Failed to delete Journal Voucher:", error);
    return NextResponse.json({ success: false, error: "Failed to delete Journal Voucher" }, { status: 500 });
  }
}

export const PATCH = apiHandler("accounts:write", handlePATCH);
export const DELETE = apiHandler("accounts:write", handleDELETE);

