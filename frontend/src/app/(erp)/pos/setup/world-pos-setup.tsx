"use client";

import React, { useEffect, useState } from "react";
import { ArrowLeft, CheckCircle2, ChefHat, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { PosBusinessUnitPicker, usePosSetupList } from "@/features/pos/components/pos-setup-store";
import { apiRequest, errorMessage } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/section";
import { CONTROL, TextField } from "@/components/ui/form-field";
import { useToast } from "@/components/ui/toast";

interface RecipeIngredientRow {
  itemId: string;
  itemName: string;
  qty: number;
  uom: string;
  unitCost: number;
}

interface RecipeRecord {
  id: string;
  dishItemId: string;
  dishName: string;
  dishCode: string;
  ingredients: RecipeIngredientRow[];
  status: "Active" | "Inactive";
}

interface PosConfigRecord {
  id: string;
  managerPin?: string;
  mushakEnabled?: boolean;
  binNumber?: string;
  foodpandaCommissionPct?: number;
  pathaoCommissionPct?: number;
}

interface ItemSearchHit {
  id: string;
  code: string;
  name: string;
  salesRate: number;
  purchasePrice: number;
  category: string;
}

export function WorldPosSetupSection({ onBack }: { onBack: () => void }) {
  const toast = useToast();
  const [tab, setTab] = useState<"CONFIG" | "RECIPES">("CONFIG");
  const configList = usePosSetupList<PosConfigRecord>("POS_CONFIG");
  const recipeList = usePosSetupList<RecipeRecord>("RECIPE");

  const currentCfg = configList.items[0] ?? { id: "DEFAULT" };
  const cfgKey = `${currentCfg.id}:${currentCfg.managerPin ?? ""}:${String(currentCfg.mushakEnabled ?? false)}:${currentCfg.binNumber ?? ""}:${String(currentCfg.foodpandaCommissionPct ?? 22)}:${String(currentCfg.pathaoCommissionPct ?? 18)}`;

  // Dish Recipe builder state
  const [dishQuery, setDishQuery] = useState("");
  const [dishHits, setDishHits] = useState<ItemSearchHit[]>([]);
  const [selectedDish, setSelectedDish] = useState<ItemSearchHit | null>(null);
  const [ingQuery, setIngQuery] = useState("");
  const [ingHits, setIngHits] = useState<ItemSearchHit[]>([]);
  const [draftIngs, setDraftIngs] = useState<RecipeIngredientRow[]>([]);
  const [savingRecipe, setSavingRecipe] = useState(false);

  useEffect(() => {
    const q = dishQuery.trim();
    if (!q) return;
    const timer = window.setTimeout(() => {
      apiRequest<{ items: ItemSearchHit[] }>(`/api/pos/setup/items?q=${encodeURIComponent(q)}`)
        .then((r) => setDishHits(r.items))
        .catch(() => setDishHits([]));
    }, 220);
    return () => window.clearTimeout(timer);
  }, [dishQuery]);

  useEffect(() => {
    const q = ingQuery.trim();
    if (!q) return;
    const timer = window.setTimeout(() => {
      apiRequest<{ items: ItemSearchHit[] }>(`/api/pos/setup/items?q=${encodeURIComponent(q)}`)
        .then((r) => setIngHits(r.items))
        .catch(() => setIngHits([]));
    }, 220);
    return () => window.clearTimeout(timer);
  }, [ingQuery]);

  async function saveRecipe(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedDish || draftIngs.length === 0) {
      toast.error("Select a menu dish and add at least one ingredient.");
      return;
    }
    setSavingRecipe(true);
    try {
      const next: RecipeRecord = {
        id: `rec-${selectedDish.id}`,
        dishItemId: selectedDish.id,
        dishName: selectedDish.name,
        dishCode: selectedDish.code,
        ingredients: draftIngs,
        status: "Active",
      };
      const filtered = recipeList.items.filter((r) => r.dishItemId !== selectedDish.id);
      await recipeList.save([...filtered, next]);
      toast.success(`Recipe saved for ${selectedDish.name}.`);
      setSelectedDish(null);
      setDishQuery("");
      setDraftIngs([]);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSavingRecipe(false);
    }
  }

  return (
    <div className="min-h-[calc(100vh-3.5rem)] space-y-5 bg-canvas p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button type="button" onClick={onBack} className="rounded-lg p-1.5 text-ink-muted hover:bg-control hover:text-ink" title="Back to POS Setup">
            <ArrowLeft className="size-5" />
          </button>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-ink">Recipes, PIN Guard &amp; Mushak 6.3</h1>
            <p className="text-xs text-ink-muted">Configure auto ingredient deduction, NBR tax headers, manager PIN lock &amp; delivery commissions.</p>
          </div>
        </div>
        <PosBusinessUnitPicker />
      </div>

      <div className="flex gap-2 border-b border-line pb-2">
        <button
          type="button"
          onClick={() => setTab("CONFIG")}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold ${
            tab === "CONFIG" ? "bg-accent text-white" : "bg-surface text-ink-muted hover:text-ink"
          }`}
        >
          <ShieldCheck className="size-4" /> Security, Mushak 6.3 &amp; Channels
        </button>
        <button
          type="button"
          onClick={() => setTab("RECIPES")}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold ${
            tab === "RECIPES" ? "bg-accent text-white" : "bg-surface text-ink-muted hover:text-ink"
          }`}
        >
          <ChefHat className="size-4" /> Dish Recipes &amp; Food Cost ({recipeList.items.length})
        </button>
      </div>

      {tab === "CONFIG" ? (
        <PosConfigForm
          key={cfgKey}
          initial={currentCfg}
          onSave={async (next) => {
            await configList.save([next]);
            toast.success("Terminal rules, PIN & Mushak 6.3 settings saved.");
          }}
          onError={(err) => toast.error(errorMessage(err))}
        />
      ) : (
        <div className="grid gap-5 lg:grid-cols-12">
          <Card className="p-5 lg:col-span-5">
            <h2 className="mb-3 text-sm font-bold text-ink">Link Dish Ingredients (BOM)</h2>
            <form onSubmit={saveRecipe} className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-muted">1. Search Menu Dish</label>
                <input
                  value={selectedDish ? `${selectedDish.name} (${selectedDish.code})` : dishQuery}
                  onChange={(e) => {
                    const v = e.target.value;
                    setSelectedDish(null);
                    setDishQuery(v);
                    if (!v.trim()) setDishHits([]);
                  }}
                  placeholder="Type dish name e.g. Biryani…"
                  className={CONTROL}
                />
                {!selectedDish && dishHits.length > 0 && (
                  <div className="mt-1 max-h-40 overflow-y-auto rounded-lg border border-line bg-surface">
                    {dishHits.slice(0, 10).map((it) => (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => {
                          setSelectedDish(it);
                          const existing = recipeList.items.find((r) => r.dishItemId === it.id);
                          setDraftIngs(existing?.ingredients ?? []);
                          setDishHits([]);
                        }}
                        className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs hover:bg-control"
                      >
                        <span className="font-medium text-ink">{it.name}</span>
                        <span className="text-ink-faint">{it.code}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-muted">2. Add Raw Ingredients</label>
                <input
                  value={ingQuery}
                  onChange={(e) => {
                    const v = e.target.value;
                    setIngQuery(v);
                    if (!v.trim()) setIngHits([]);
                  }}
                  placeholder="Search raw item e.g. Rice, Chicken, Oil…"
                  className={CONTROL}
                />
                {ingHits.length > 0 && (
                  <div className="mt-1 max-h-40 overflow-y-auto rounded-lg border border-line bg-surface">
                    {ingHits.slice(0, 10).map((it) => (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => {
                          if (!draftIngs.some((x) => x.itemId === it.id)) {
                            setDraftIngs((prev) => [
                              ...prev,
                              { itemId: it.id, itemName: it.name, qty: 0.25, uom: "unit", unitCost: it.purchasePrice },
                            ]);
                          }
                          setIngQuery("");
                          setIngHits([]);
                        }}
                        className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs hover:bg-control"
                      >
                        <span className="font-medium text-ink">{it.name}</span>
                        <span className="text-ink-faint">Cost ৳{it.purchasePrice}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {draftIngs.length > 0 && (
                <div className="space-y-2 rounded-xl border border-line bg-canvas p-3">
                  {draftIngs.map((ing, i) => (
                    <div key={ing.itemId} className="flex items-center gap-2 text-xs">
                      <span className="min-w-0 flex-1 truncate font-medium text-ink">{ing.itemName}</span>
                      <input
                        type="number"
                        min={0.001}
                        step="any"
                        value={ing.qty}
                        onChange={(e) => {
                          const q = Math.max(0, Number(e.target.value) || 0);
                          setDraftIngs((prev) => prev.map((x, idx) => (idx === i ? { ...x, qty: q } : x)));
                        }}
                        className="h-7 w-20 rounded border border-line bg-surface px-1.5 text-right tabular-nums"
                      />
                      <button
                        type="button"
                        onClick={() => setDraftIngs((prev) => prev.filter((_, idx) => idx !== i))}
                        className="text-danger hover:opacity-80"
                        aria-label="Remove ingredient"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  ))}
                  <div className="flex items-center justify-between border-t border-line pt-2 text-xs font-semibold">
                    <span>Est. Dish Cost:</span>
                    <span className="tabular-nums">
                      ৳{draftIngs.reduce((s, r) => s + r.qty * r.unitCost, 0).toFixed(2)}
                    </span>
                  </div>
                </div>
              )}

              <Button type="submit" variant="primary" className="w-full" loading={savingRecipe}>
                <Plus className="size-4" /> Save Recipe
              </Button>
            </form>
          </Card>

          <Card className="p-5 lg:col-span-7">
            <h2 className="mb-3 text-sm font-bold text-ink">Configured Dish Recipes</h2>
            {recipeList.items.length === 0 ? (
              <p className="text-xs text-ink-muted">No dish recipes linked yet. When a dish has a recipe, selling it automatically deducts kitchen stock and computes Food Cost %.</p>
            ) : (
              <div className="divide-y divide-line">
                {recipeList.items.map((r) => {
                  const totalCost = r.ingredients.reduce((s, x) => s + x.qty * x.unitCost, 0);
                  return (
                    <div key={r.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                      <div className="min-w-0">
                        <div className="font-bold text-ink">{r.dishName}</div>
                        <div className="text-ink-muted">
                          {r.ingredients.map((i) => `${i.qty} × ${i.itemName}`).join(" · ")} · Cost ৳{totalCost.toFixed(2)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void recipeList.save(recipeList.items.filter((x) => x.id !== r.id))}
                        className="rounded p-1.5 text-danger hover:bg-danger/10"
                        aria-label={`Delete recipe for ${r.dishName}`}
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}

function PosConfigForm({
  initial,
  onSave,
  onError,
}: {
  initial: PosConfigRecord;
  onSave: (next: PosConfigRecord) => Promise<void>;
  onError: (err: unknown) => void;
}) {
  const [managerPin, setManagerPin] = useState(initial.managerPin ?? "");
  const [mushakEnabled, setMushakEnabled] = useState(initial.mushakEnabled === true);
  const [binNumber, setBinNumber] = useState(initial.binNumber ?? "");
  const [foodpandaPct, setFoodpandaPct] = useState(String(initial.foodpandaCommissionPct ?? 22));
  const [pathaoPct, setPathaoPct] = useState(String(initial.pathaoCommissionPct ?? 18));
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave({
        id: "DEFAULT",
        managerPin: managerPin.trim(),
        mushakEnabled,
        binNumber: binNumber.trim(),
        foodpandaCommissionPct: Math.max(0, Math.min(100, Number(foodpandaPct) || 0)),
        pathaoCommissionPct: Math.max(0, Math.min(100, Number(pathaoPct) || 0)),
      });
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="max-w-2xl p-5">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="Manager Approval PIN (Void / Cancel / >15% Disc)"
            type="password"
            maxLength={20}
            placeholder="Leave blank to disable PIN lock"
            value={managerPin}
            onChange={(e) => setManagerPin(e.target.value)}
          />
          <TextField
            label="NBR VAT BIN Number"
            maxLength={60}
            placeholder="e.g. 001234567-0102"
            value={binNumber}
            onChange={(e) => setBinNumber(e.target.value)}
          />
        </div>

        <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-line bg-canvas p-3 text-xs font-medium text-ink">
          <input
            type="checkbox"
            checked={mushakEnabled}
            onChange={(e) => setMushakEnabled(e.target.checked)}
            className="size-4 accent-(--accent-strong)"
          />
          <span>Print &quot;TAX INVOICE · MUSHAK 6.3&quot; &amp; BIN on 80mm thermal receipts</span>
        </label>

        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="Foodpanda Commission (%)"
            type="number"
            min={0}
            max={100}
            step="any"
            value={foodpandaPct}
            onChange={(e) => setFoodpandaPct(e.target.value)}
          />
          <TextField
            label="Pathao Food Commission (%)"
            type="number"
            min={0}
            max={100}
            step="any"
            value={pathaoPct}
            onChange={(e) => setPathaoPct(e.target.value)}
          />
        </div>

        <div className="flex justify-end pt-2">
          <Button type="submit" variant="primary" loading={saving}>
            <CheckCircle2 className="size-4" /> Save Settings
          </Button>
        </div>
      </form>
    </Card>
  );
}
