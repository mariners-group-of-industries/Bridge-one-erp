"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Building2 } from "lucide-react";
import { useToast } from "@/components/ui/toast";
import { apiRequest } from "@/lib/api/client";

/**
 * POS setup lists live in the database, per business unit (`pos_setup_records`).
 * Wrap a page in <PosSetupProvider>, pick the unit with <PosBusinessUnitPicker>,
 * and read / save a list with usePosSetupList(kind).
 */

interface BusinessUnitOption {
  id: string;
  name: string;
}

interface PosSetupContextValue {
  units: BusinessUnitOption[];
  unitId: string | null;
  setUnitId: (id: string) => void;
}

const PosSetupContext = createContext<PosSetupContextValue | null>(null);
const UNIT_PREF_KEY = "erp_pos_setup_business_unit";

export function PosSetupProvider({ children }: { children: ReactNode }) {
  const [units, setUnits] = useState<BusinessUnitOption[]>([]);
  const [picked, setPicked] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    apiRequest<BusinessUnitOption[]>("/api/pos/setup/business-units")
      .then((list) => {
        if (!alive) return;
        setUnits(list);
        const saved = typeof window !== "undefined" ? window.localStorage.getItem(UNIT_PREF_KEY) : null;
        setPicked(list.find((u) => u.id === saved)?.id ?? list[0]?.id ?? null);
      })
      .catch(() => {
        if (alive) setUnits([]);
      });
    return () => {
      alive = false;
    };
  }, []);

  const setUnitId = useCallback((id: string) => {
    setPicked(id);
    try {
      window.localStorage.setItem(UNIT_PREF_KEY, id);
    } catch {
      /* the choice just isn't remembered */
    }
  }, []);

  const value = useMemo(() => ({ units, unitId: picked, setUnitId }), [units, picked, setUnitId]);
  return <PosSetupContext.Provider value={value}>{children}</PosSetupContext.Provider>;
}

function usePosSetupContext(): PosSetupContextValue {
  const ctx = useContext(PosSetupContext);
  if (!ctx) throw new Error("Wrap the page in <PosSetupProvider>.");
  return ctx;
}

/** The business unit the setup lists belong to (a select when the user has more than one). */
export function PosBusinessUnitPicker({ className = "" }: { className?: string }) {
  const { units, unitId, setUnitId } = usePosSetupContext();
  if (units.length === 0) return null;
  if (units.length === 1) {
    return (
      <span className={`inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 ${className}`}>
        <Building2 className="size-3.5" aria-hidden />
        {units[0].name}
      </span>
    );
  }
  return (
    <label className={`inline-flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300 ${className}`}>
      <Building2 className="size-3.5" aria-hidden />
      <span className="sr-only sm:not-sr-only">Business unit</span>
      <select
        value={unitId ?? ""}
        onChange={(e) => setUnitId(e.target.value)}
        className="h-8 min-w-40 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
      >
        {units.map((u) => (
          <option key={u.id} value={u.id}>
            {u.name}
          </option>
        ))}
      </select>
    </label>
  );
}

export type PosSetupListKind =
  | "SPECIAL_DISCOUNT"
  | "PRODUCT_DISCOUNT"
  | "OFFER"
  | "VAT_DISCOUNT"
  | "VOUCHER"
  | "POINT_OFFER"
  | "POINT_REDEMPTION"
  | "COUNTER_MESSAGE"
  | "CURRENCY_NOTE"
  | "SEQUENCE"
  | "ACTIVATION_KEY"
  | "REDEEM_OTP"
  | "FLOOR"
  | "TABLE"
  | "SELLING_PRICE_UPDATE"
  | "ITEM_SALES_SETUP"
  | "VAT_SETUP"
  | "SALES_TARGET"
  | "RETURN_POLICY"
  | "RECIPE"
  | "POS_CONFIG"
  | "MODIFIER_GROUP"
  | "COMBO_MEAL"
  | "OUTLET_OVERRIDE";

const listUrl = (kind: PosSetupListKind, unitId: string) =>
  `/api/pos/setup/records/${kind.toLowerCase().replace(/_/g, "-")}?businessUnitId=${encodeURIComponent(unitId)}`;

export interface PosSetupList<T> {
  items: T[];
  /** Saves the whole list (shown at once; put back and reported if the server refuses it). */
  save: (items: T[]) => Promise<boolean>;
  loading: boolean;
  saving: boolean;
}

/** One setup list of the selected business unit, loaded from and saved to the database. */
export function usePosSetupList<T extends { id: string }>(kind: PosSetupListKind): PosSetupList<T> {
  const { unitId } = usePosSetupContext();
  const toast = useToast();
  const [items, setItems] = useState<T[]>([]);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const itemsRef = useRef<T[]>([]);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);
  const key = unitId ? `${unitId}:${kind}` : null;

  useEffect(() => {
    if (!unitId || !key) return;
    let alive = true;
    apiRequest<T[]>(listUrl(kind, unitId))
      .then((list) => {
        if (!alive) return;
        setItems(list);
        setLoadedFor(key);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setItems([]);
        setLoadedFor(key);
        toast.error(err instanceof Error ? err.message : "Could not load the list.");
      });
    return () => {
      alive = false;
    };
  }, [kind, unitId, key, toast]);

  const save = useCallback(
    async (next: T[]) => {
      if (!unitId) {
        toast.error("Select a business unit first.");
        return false;
      }
      const before = itemsRef.current;
      setItems(next);
      setSaving(true);
      try {
        const stored = await apiRequest<T[]>(listUrl(kind, unitId), { method: "PUT", body: JSON.stringify({ items: next }) });
        setItems(stored);
        return true;
      } catch (err) {
        setItems(before);
        toast.error(err instanceof Error ? err.message : "Could not save. Your change was not kept.");
        return false;
      } finally {
        setSaving(false);
      }
    },
    [kind, unitId, toast],
  );

  return { items, save, loading: !key || loadedFor !== key, saving };
}

export interface PosSetupItemOption {
  id: string;
  code: string;
  barcode: string | null;
  name: string;
  category: string;
  salesRate: number;
  purchasePrice: number;
}

/** Item lookup for offer forms: the unit's category names, and a search by code / barcode / name or category. */
export function usePosSetupItems() {
  const { unitId } = usePosSetupContext();
  const [categoriesFor, setCategoriesFor] = useState<{ unitId: string; names: string[] } | null>(null);

  useEffect(() => {
    if (!unitId) return;
    let alive = true;
    apiRequest<{ categories: string[] }>(`/api/pos/setup/items?businessUnitId=${encodeURIComponent(unitId)}`)
      .then((r) => alive && setCategoriesFor({ unitId, names: r.categories }))
      .catch(() => alive && setCategoriesFor({ unitId, names: [] }));
    return () => {
      alive = false;
    };
  }, [unitId]);

  const search = useCallback(
    async (q: string, category?: string): Promise<PosSetupItemOption[]> => {
      if (!unitId) return [];
      const params = new URLSearchParams({ businessUnitId: unitId });
      if (q.trim()) params.set("q", q.trim());
      if (category && category !== "All") params.set("category", category);
      const r = await apiRequest<{ items: PosSetupItemOption[] }>(`/api/pos/setup/items?${params}`);
      return r.items;
    },
    [unitId],
  );

  return { categories: categoriesFor?.unitId === unitId ? categoriesFor.names : [], search };
}

/** The business unit picked on the page (null until the list of units has loaded). */
export function usePosSetupUnitId(): string | null {
  return usePosSetupContext().unitId;
}
