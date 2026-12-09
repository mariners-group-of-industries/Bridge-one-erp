import { NextResponse } from "next/server";
import { db } from "@/lib/prisma/client";
import { apiHandler } from "@/lib/api/handler";
import type { Actor } from "@/lib/auth/actor";
import { denyUnless } from "@/lib/permissions/require";
import { bankingFeatureOf } from "@/features/accounts/paths";
import { bankUnitWhere } from "@/lib/accounting/unit-scope";
import { Prisma } from "@/generated/prisma/client";

async function handlePATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
  actor: Actor
) {
  try {
    const { id } = await params;
    const body = await request.json();
    const entityType = String(body?.entityType || "");
    const denied = denyUnless(actor, bankingFeatureOf(entityType), "edit");
    if (denied) return denied;
    const prisma = db();
    // Records of another business unit are not found.
    const unit = bankUnitWhere(actor);

    if (entityType === "chequeIssue") {
      const updated = await prisma.chequeIssue.update({
        where: { id, ...unit },
        data: {
          status: body.status,
          cancellationReason: body.cancellationReason ?? undefined,
        },
      });
      return NextResponse.json({ success: true, data: updated });
    }

    if (entityType === "chequeBook") {
      const updated = await prisma.chequeBook.update({
        where: { id, ...unit },
        data: {
          bookName: body.bookName ?? undefined,
          status: body.status ?? undefined,
        },
      });
      return NextResponse.json({ success: true, data: updated });
    }

    if (entityType === "receivedCheque") {
      const updated = await prisma.receivedCheque.update({
        where: { id, ...unit },
        data: {
          depositStatus: body.depositStatus,
          depositDate: body.depositDate ? new Date(body.depositDate) : undefined,
        },
      });
      return NextResponse.json({ success: true, data: updated });
    }

    const updated = await prisma.bankAccount.update({
      where: { id, ...unit },
      data: {
        reconciliationStatus: body.reconciliationStatus ?? undefined,
        isActive: body.isActive !== undefined ? Boolean(body.isActive) : undefined,
      },
    });
    return NextResponse.json({ success: true, data: updated });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
      return NextResponse.json({ success: false, error: "Banking record not found." }, { status: 404 });
    }
    console.error("Failed to update banking record:", error);
    return NextResponse.json(
      { success: false, error: "Failed to update banking record" },
      { status: 500 }
    );
  }
}

export const PATCH = apiHandler("accounts:write", handlePATCH);

