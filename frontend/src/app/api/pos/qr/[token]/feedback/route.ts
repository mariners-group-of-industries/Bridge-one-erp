import { NextResponse } from "next/server";
import { submitGuestAction } from "@/features/pos/server/pos-qr.service";
import { toErrorResponse } from "@/lib/api/handler";

type Ctx = { params: Promise<{ token: string }> };

export async function POST(request: Request, { params }: Ctx) {
  try {
    return NextResponse.json({ data: await submitGuestAction((await params).token, await request.json()) }, { status: 201 });
  } catch (error) {
    return toErrorResponse(error);
  }
}
