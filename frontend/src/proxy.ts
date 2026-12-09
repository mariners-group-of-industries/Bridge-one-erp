import { NextResponse, type NextRequest } from "next/server";

/**
 * Own web addresses for the guest QR menu and the Waiter App, served by this same ERP.
 *
 *   POS_MENU_HOST=menu.marinozz.com      →  menu.marinozz.com/<token>  shows  /menu/<token>
 *   POS_WAITER_HOST=waiter.marinozz.com  →  waiter.marinozz.com/      shows  /pos/waiter
 *
 * Point both DNS names at the ERP server. On those hosts only the pages and APIs the
 * site needs are reachable; every other ERP page answers 404, so the back office never
 * shows under the guest or waiter address. With neither variable set, nothing changes.
 */

const hostsOf = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);

const MENU_HOSTS = hostsOf(process.env.POS_MENU_HOST);
const WAITER_HOSTS = hostsOf(process.env.POS_WAITER_HOST);

/** Files from /public (logo, icons) and Next.js assets: needed by both sites. */
const isAsset = (path: string) => path.startsWith("/_next/") || /\.[a-z0-9]{2,5}$/i.test(path);

const MENU_APIS = ["/api/pos/qr/"];
const WAITER_APIS = ["/api/auth/", "/api/pos/waiter", "/api/pos/qr-menu/orders/"];

const notFound = () => new NextResponse("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });

export function proxy(request: NextRequest) {
  const host = (request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? "").split(":")[0].toLowerCase();
  const path = request.nextUrl.pathname;

  if (MENU_HOSTS.includes(host)) {
    if (isAsset(path) || MENU_APIS.some((p) => path.startsWith(p)) || path.startsWith("/menu/")) return NextResponse.next();
    // menu.example.com/<token> → /menu/<token>. The bare address has no table, so it has nothing to show.
    const token = path.slice(1);
    if (token && !token.includes("/") && !path.startsWith("/api/")) return NextResponse.rewrite(new URL(`/menu/${token}`, request.url));
    return notFound();
  }

  if (WAITER_HOSTS.includes(host)) {
    if (isAsset(path) || WAITER_APIS.some((p) => path.startsWith(p))) return NextResponse.next();
    if (path === "/" || path === "/pos/waiter") return NextResponse.rewrite(new URL("/pos/waiter", request.url));
    if (path.startsWith("/api/")) return notFound();
    // Built from the visitor's own host, so the browser stays on the waiter address behind a reverse proxy.
    const proto = request.headers.get("x-forwarded-proto")?.split(",")[0].trim() || request.nextUrl.protocol.replace(":", "");
    const visible = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? request.nextUrl.host;
    return NextResponse.redirect(`${proto}://${visible}/`);
  }

  return NextResponse.next();
}
