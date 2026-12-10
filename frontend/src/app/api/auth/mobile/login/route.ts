import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { signIn } from "@/lib/auth/sign-in";

/** A mobile login lasts 12 hours; then the app asks for the phone and password again. */
const MOBILE_SESSION_HOURS = 12;

const Body = z.object({
  phone: z.string().min(1),
  password: z.string().min(1),
});

/**
 * Sign-in for the Bridge One mobile app. Same check and session as the web login, but the
 * session token comes back in the body (no cookie): the app sends it on every request as
 * `Authorization: Bearer <token>`, and gets the user's own permissions, offices and SR area.
 */
export async function POST(req: NextRequest) {
  try {
    const parsed = Body.safeParse(await req.json());
    if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });

    const result = await signIn(req, parsed.data.phone, parsed.data.password, "/api/auth/mobile/login", MOBILE_SESSION_HOURS);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

    return NextResponse.json({ token: result.token, expiresAt: result.expiresAt.toISOString(), user: result.user });
  } catch (err) {
    console.error("[MOBILE LOGIN ERROR]", err);
    return NextResponse.json({ error: "Sign-in failed. Please try again." }, { status: 500 });
  }
}
