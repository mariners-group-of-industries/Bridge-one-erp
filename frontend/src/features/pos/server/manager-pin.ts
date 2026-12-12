import { verify as argon2Verify } from "argon2";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

/**
 * The POS manager PIN is kept only as a salted scrypt hash (`scrypt$<salt>$<hash>`), never
 * returned to a browser. Older setups kept it in `managerPin`, as plain text or as an argon2
 * hash; both still work, and saving the settings moves it to `managerPinHash`.
 */

const KEY_LEN = 32;

export function hashManagerPin(pin: string): string {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("base64url")}$${scryptSync(pin, salt, KEY_LEN).toString("base64url")}`;
}

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
}

/** A stored PIN that is already a hash (ours, or argon2 from an older version). */
export const isHashedPin = (value: string) => value.startsWith("scrypt$") || value.startsWith("$argon2");

function scryptMatches(pin: string, stored: string): boolean {
  const [scheme, salt, hash] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const want = Buffer.from(hash, "base64url");
  const got = scryptSync(pin, Buffer.from(salt, "base64url"), want.length || KEY_LEN);
  return got.length === want.length && timingSafeEqual(got, want);
}

async function storedMatches(pin: string, stored: string): Promise<boolean> {
  if (stored.startsWith("scrypt$")) return scryptMatches(pin, stored);
  if (stored.startsWith("$argon2")) return argon2Verify(stored, pin).catch(() => false);
  return sameText(pin, stored);
}

/** Whether `pin` matches the stored PIN: the hash, else an old setup's `managerPin` (hash or plain). */
export async function managerPinMatches(pin: string, stored: { hash: string; legacy: string }): Promise<boolean> {
  if (stored.hash) return storedMatches(pin, stored.hash);
  return !!stored.legacy && storedMatches(pin, stored.legacy);
}

// ── Wrong-PIN lockout ───────────────────────────────────────────────────────
// Per business unit, in this server process: after MAX_FAILS wrong PINs within WINDOW_MS,
// every PIN check of the unit is refused for LOCK_MS, so the PIN cannot be guessed by trying.

const MAX_FAILS = 5;
const WINDOW_MS = 10 * 60_000;
const LOCK_MS = 5 * 60_000;
const attempts = new Map<string, { fails: number; since: number; lockedUntil: number }>();

/** Minutes left on a lockout, or 0 when PINs may be tried. */
export function pinLockMinutes(businessUnitId: string, now = Date.now()): number {
  const a = attempts.get(businessUnitId);
  return a && a.lockedUntil > now ? Math.ceil((a.lockedUntil - now) / 60_000) : 0;
}

export function recordPinResult(businessUnitId: string, ok: boolean, now = Date.now()): void {
  if (ok) {
    attempts.delete(businessUnitId);
    return;
  }
  const a = attempts.get(businessUnitId);
  const cur = !a || now - a.since > WINDOW_MS ? { fails: 0, since: now, lockedUntil: 0 } : a;
  cur.fails += 1;
  if (cur.fails >= MAX_FAILS) {
    cur.lockedUntil = now + LOCK_MS;
    cur.fails = 0;
    cur.since = now;
  }
  attempts.set(businessUnitId, cur);
}

/** Test hook: forget every lockout. */
export function resetPinAttempts(): void {
  attempts.clear();
}
