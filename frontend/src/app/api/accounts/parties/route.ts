import { NextResponse } from "next/server";
import { db } from "@/lib/prisma/client";
import { apiHandler } from "@/lib/api/handler";
import type { Actor } from "@/lib/auth/actor";
import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";

/**
 * Choices for the accounts forms (iBOS Journal "Customer/Supplier/Employee" and
 * Expense "Supplier/Principle" / "Sales Order No"): names and codes only.
 * GET ?type=CUSTOMER|SUPPLIER|SALES_ORDER
 */
async function handleGET(request: Request, _context: unknown, actor: Actor) {
  const type = new URL(request.url).searchParams.get("type");
  const prisma = db();
  const unitIds = await scopedBusinessUnitIds(actor);
  const buWhere = { businessUnitId: { in: unitIds } };
  if (type === "SUPPLIER") {
    const data = await prisma.supplier.findMany({ where: { isActive: true, ...buWhere }, select: { id: true, code: true, name: true }, orderBy: { name: "asc" } });
    return NextResponse.json({ success: true, data });
  }
  if (type === "CUSTOMER") {
    const data = await prisma.customer.findMany({ where: { isActive: true, ...buWhere }, select: { id: true, code: true, name: true }, orderBy: { name: "asc" } });
    return NextResponse.json({ success: true, data });
  }
  if (type === "SALES_ORDER") {
    // The latest orders, as iBOS offers them on Create Expense.
    const rows = await prisma.salesOrder.findMany({ where: buWhere, select: { id: true, number: true }, orderBy: { createdAt: "desc" }, take: 200 });
    return NextResponse.json({ success: true, data: rows.map((r) => ({ id: r.id, code: r.number, name: r.number })) });
  }
  return NextResponse.json({ success: false, error: "Unknown list." }, { status: 400 });
}

export const GET = apiHandler("accounts:read", handleGET);
