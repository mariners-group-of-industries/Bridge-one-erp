import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClientError } from "@/lib/api/client";
import { enqueueOfflineSale, isNetworkOfflineError, loadOfflineQueue, type QueuedOfflineSale } from "@/features/pos/lib/pos-offline-queue";

afterEach(() => vi.unstubAllGlobals());
describe("browser POS offline safety", () => {
  it("recognizes the API client's network errors with an online network adapter", () => {
    vi.stubGlobal("navigator", { onLine: true });
    expect(isNetworkOfflineError(new ApiClientError(0, "NETWORK_ERROR", "Unable to reach the server."))).toBe(true);
  });
  it("never converts a definite validation rejection into an offline sale", () => {
    vi.stubGlobal("navigator", { onLine: false });
    expect(isNetworkOfflineError(new ApiClientError(400, "VALIDATION_ERROR", "Not enough stock."))).toBe(false);
  });
  it("fails visibly when durable browser storage is unavailable", async () => {
    vi.stubGlobal("window", { localStorage: { getItem: () => null } });
    vi.stubGlobal("indexedDB", undefined);
    await expect(enqueueOfflineSale("counter", { clientRef: "test-bill" } as QueuedOfflineSale)).rejects.toThrow(/Offline storage is unavailable/);
  });
  it("keeps a damaged legacy queue for recovery instead of treating it as empty", async () => {
    let removed = false;
    vi.stubGlobal("window", { localStorage: { getItem: () => '{"damaged":true}', removeItem: () => { removed = true; } } });
    await expect(loadOfflineQueue("counter")).rejects.toThrow(/damaged/);
    expect(removed).toBe(false);
  });
});
