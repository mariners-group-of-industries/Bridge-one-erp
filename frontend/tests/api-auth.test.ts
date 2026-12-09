import { describe, expect, it, vi } from "vitest";

// No session cookie and no token: every request below is anonymous.
vi.mock("@/lib/auth/cookies", () => ({ getAuthCookie: async () => undefined, setAuthCookie: async () => undefined, clearAuthCookie: async () => undefined }));

import { ruleForRequest } from "@/lib/permissions/api-rules";

/**
 * Login, logout, "me" and profile handle their own (missing) session.
 * /api/health is the deploy/uptime liveness probe: it returns only {"status":"ok"}.
 * /api/pos/desktop/update serves the POS desktop installer and its update feed (whitelisted file names).
 * /api/pos/display/[token] is the customer order board: a signed per-counter link, order numbers only.
 * /api/pos/qr/[token] is the guest QR menu: a signed per-table token, menu names and prices, guest orders that wait for staff.
 */
const PUBLIC = ["/api/auth/", "/api/health", "/api/pos/desktop/update/", "/api/pos/display/", "/api/pos/qr/"];
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

const routes = import.meta.glob<Record<string, unknown>>("../src/app/api/**/route.ts");

describe("API authentication", () => {
  it("finds the API routes", () => {
    expect(Object.keys(routes).length).toBeGreaterThan(50);
  });

  it("maps every non-public route to a page permission (src/lib/permissions/api-rules.ts)", () => {
    const unmapped = Object.keys(routes)
      .map((file) => file.replace("../src/app", "").replace(/\/route\.ts$/, ""))
      .filter((path) => !PUBLIC.some((p) => path.startsWith(p)))
      // Catch-all routes (/api/v1/[...route]) are mapped by their sub-paths in API_RULES.
      .filter((path) => !path.includes("[..."))
      .map((path) => path.replace(/\[[^\]]+\]/g, "id"))
      .filter((path) => !ruleForRequest(path));
    expect(unmapped).toEqual([]);
  });

  it("refuses every non-public route without a session or token", async () => {
    const open: string[] = [];
    for (const [file, load] of Object.entries(routes)) {
      const path = file.replace("../src/app", "").replace(/\/route\.ts$/, "");
      if (PUBLIC.some((p) => path.startsWith(p))) continue;
      const mod = await load();
      for (const method of METHODS) {
        const handler = mod[method];
        if (typeof handler !== "function") continue;
        // Dynamic segments get a valid-looking UUID; the request must stop at authentication anyway.
        const url = `http://localhost${path.replace(/\[\.\.\.[^\]]+\]/g, "x").replace(/\[[^\]]+\]/g, "00000000-0000-4000-8000-000000000000")}`;
        const params = Promise.resolve(new Proxy({}, { get: () => "00000000-0000-4000-8000-000000000000" }));
        const response = (await handler(new Request(url, { method, ...(method === "GET" ? {} : { body: "{}", headers: { "content-type": "application/json" } }) }), { params })) as Response;
        if (response.status !== 401) open.push(`${method} ${path} → ${response.status}`);
      }
    }
    expect(open).toEqual([]);
  }, 180_000);
});

