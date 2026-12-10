import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { setAuthCookie } from "@/lib/auth/cookies";
import { signIn } from "@/lib/auth/sign-in";

const Body = z.object({
  phone: z.string().min(1),
  password: z.string().min(1),
});

export async function POST(req: NextRequest) {
  try {
    const parsed = Body.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid request." }, { status: 400 });
    }

    const result = await signIn(req, parsed.data.phone, parsed.data.password, "/api/auth/login");
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

    await setAuthCookie(result.token, result.expiresAt);
    return NextResponse.json(result.user);
  } catch (err) {
    console.error("[LOGIN ERROR]", err);
    // Internal details stay in the server log.
    return NextResponse.json({ error: "Sign-in failed. Please try again." }, { status: 500 });
  }
}
