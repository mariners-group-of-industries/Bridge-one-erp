import type { z } from "zod";
import type { offlineSaleSchema, OfflineSaleInput } from "../schemas/pos-offline.schema";

export type OfflineSaleDraft = z.input<typeof offlineSaleSchema>;
export interface QueuedOfflineSale extends OfflineSaleDraft {
  subtotal: number;
  vatAmount: number;
  total: number;
  changeAmount: number;
  lineDetails: { itemId: string; itemName: string; category: string; qty: number; rate: number; amount: number }[];
}
interface StoredBill { key: string; counterId: string; bill: QueuedOfflineSale }
let database: Promise<IDBDatabase> | undefined;

function openQueue(): Promise<IDBDatabase> {
  if (!database) database = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("Offline storage is unavailable. Enable browser storage before taking offline payments."));
    const request = indexedDB.open("bridgeone-pos", 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore("bills", { keyPath: "key" });
      store.createIndex("counterId", "counterId");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open offline storage."));
    request.onblocked = () => reject(new Error("Close other POS tabs to finish updating offline storage."));
  }).catch((error) => { database = undefined; throw error; });
  return database;
}

/** Resolve only when the transaction commits. A successful put alone is not durable. */
async function write(change: (store: IDBObjectStore) => void): Promise<void> {
  const db = await openQueue();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("bills", "readwrite");
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error ?? new Error("Could not save the offline bill. Check storage and retry."));
    change(tx.objectStore("bills"));
  });
}
async function migrateLegacy(counterId: string) {
  if (typeof window === "undefined") return;
  const key = `erp_pos_offline_queue_${counterId}`;
  const raw = window.localStorage.getItem(key);
  if (!raw) return;
  const rows = JSON.parse(raw) as QueuedOfflineSale[];
  if (!Array.isArray(rows) || rows.some((bill) => !bill?.clientRef)) throw new Error("The old offline queue is damaged. Keep this browser's data and contact support.");
  await write((store) => {
    const marker = `legacy-migration:${counterId}`;
    const imported = store.get(marker);
    imported.onsuccess = () => {
      if (imported.result) return;
      for (const bill of rows) store.put({ key: `${counterId}:${bill.clientRef}`, counterId, bill } satisfies StoredBill);
      store.put({ key: marker, counterId: "__migration__" });
    };
  });
  window.localStorage.removeItem(key);
}
export async function loadOfflineQueue(counterId: string): Promise<QueuedOfflineSale[]> {
  if (typeof window === "undefined") return [];
  await migrateLegacy(counterId);
  const db = await openQueue();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("bills", "readonly");
    const request = tx.objectStore("bills").index("counterId").getAll(counterId);
    request.onsuccess = () => resolve((request.result as StoredBill[]).map((row) => row.bill).sort((a, b) => a.soldAt.localeCompare(b.soldAt)));
    request.onerror = () => reject(request.error);
  });
}
export async function enqueueOfflineSale(counterId: string, bill: QueuedOfflineSale): Promise<QueuedOfflineSale[]> {
  await migrateLegacy(counterId);
  await write((store) => store.put({ key: `${counterId}:${bill.clientRef}`, counterId, bill } satisfies StoredBill));
  return loadOfflineQueue(counterId);
}
/** Only acknowledged bills are deleted; bills added during upload survive. */
export async function acknowledgeOfflineSales(counterId: string, refs: readonly string[]): Promise<QueuedOfflineSale[]> {
  await write((store) => { for (const ref of refs) store.delete(`${counterId}:${ref}`); });
  return loadOfflineQueue(counterId);
}
export function toOfflineSyncPayload(q: QueuedOfflineSale): OfflineSaleInput {
  return {
    clientRef: q.clientRef, offlineNumber: q.offlineNumber, soldAt: q.soldAt,
    sessionId: q.sessionId, orderType: q.orderType ?? "PICKUP",
    customerName: q.customerName, customerMobile: q.customerMobile,
    tableRef: q.tableRef, cashier: q.cashier, discount: q.discount ?? 0,
    vatPercent: q.vatPercent ?? 0, paymentMethod: q.paymentMethod,
    paidAmount: q.paidAmount, lines: q.lines, exemptItemIds: q.exemptItemIds,
  };
}
export function isNetworkOfflineError(error: unknown): boolean {
  // Never turn a definite HTTP rejection into an offline sale.
  if (error && typeof error === "object" && "status" in error) return (error as { status: unknown }).status === 0;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  if (error instanceof TypeError) return true;
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error ?? "").toLowerCase();
  return msg.includes("failed to fetch") || msg.includes("networkerror") || msg.includes("load failed") || msg.includes("network request failed");
}
