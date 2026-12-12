"use client";

import React, { useEffect, useState } from "react";
import { ArrowLeft, CheckCircle2, ChefHat, Layers, Plus, ShieldCheck, Trash2, Utensils } from "lucide-react";
import { PosBusinessUnitPicker, usePosSetupList } from "@/features/pos/components/pos-setup-store";
import { posApi } from "@/features/pos/services/pos.api";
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
  /** Sent only when a new PIN is typed; the server never returns it. */
  managerPin?: string;
  /** From the server: a PIN is set. */
  hasManagerPin?: boolean;
  /** Sent to turn the PIN lock off. */
  clearManagerPin?: boolean;
  mushakEnabled?: boolean;
  binNumber?: string;
  foodpandaCommissionPct?: number;
  pathaoCommissionPct?: number;
  /** Minutes after which a kitchen ticket still queued or cooking counts as late (default 20). */
  kitchenLateMinutes?: number;
}

interface ItemSearchHit {
  id: string;
  code: string;
  name: string;
  salesRate: number;
  purchasePrice: number;
  category: string;
}

interface ModifierGroupSetup {
  id: string;
  name: string;
  multiSelect?: boolean;
  categories?: string[];
  options: { id: string; name: string; price: number }[];
  status: "Active" | "Inactive";
}

interface ComboMealSetup {
  id: string;
  name: string;
  price: number;
  components: { itemId: string; itemName: string; qty: number }[];
  status: "Active" | "Inactive";
}

export function WorldPosSetupSection({ onBack }: { onBack: () => void }) {
  const toast = useToast();
  const [tab, setTab] = useState<"CONFIG" | "RECIPES" | "MODIFIERS" | "WASTAGE">("CONFIG");
  const configList = usePosSetupList<PosConfigRecord>("POS_CONFIG");
  const recipeList = usePosSetupList<RecipeRecord>("RECIPE");
  const modifierList = usePosSetupList<ModifierGroupSetup>("MODIFIER_GROUP");
  const comboList = usePosSetupList<ComboMealSetup>("COMBO_MEAL");

  const currentCfg = configList.items[0] ?? { id: "DEFAULT" };
  const cfgKey = `${currentCfg.id}:${String(currentCfg.hasManagerPin ?? false)}:${String(currentCfg.mushakEnabled ?? false)}:${currentCfg.binNumber ?? ""}:${String(currentCfg.foodpandaCommissionPct ?? 22)}:${String(currentCfg.pathaoCommissionPct ?? 18)}:${String(currentCfg.kitchenLateMinutes ?? 20)}`;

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

      <div className="flex flex-wrap gap-2 border-b border-line pb-2">
        <button
          type="button"
          onClick={() => setTab("CONFIG")}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold ${
            tab === "CONFIG" ? "bg-primary text-primary-fg" : "bg-surface text-ink-muted hover:text-ink"
          }`}
        >
          <ShieldCheck className="size-4" /> Security, Mushak 6.3 &amp; Channels
        </button>
        <button
          type="button"
          onClick={() => setTab("RECIPES")}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold ${
            tab === "RECIPES" ? "bg-primary text-primary-fg" : "bg-surface text-ink-muted hover:text-ink"
          }`}
        >
          <ChefHat className="size-4" /> Dish Recipes &amp; Food Cost ({recipeList.items.length})
        </button>
        <button
          type="button"
          onClick={() => setTab("MODIFIERS")}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold ${
            tab === "MODIFIERS" ? "bg-primary text-primary-fg" : "bg-surface text-ink-muted hover:text-ink"
          }`}
        >
          <Layers className="size-4" /> Modifiers &amp; Combos ({modifierList.items.length + comboList.items.length})
        </button>
        <button
          type="button"
          onClick={() => setTab("WASTAGE")}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold ${
            tab === "WASTAGE" ? "bg-primary text-primary-fg" : "bg-surface text-ink-muted hover:text-ink"
          }`}
        >
          <Utensils className="size-4" /> Daily Wastage Log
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
      ) : tab === "MODIFIERS" ? (
        <ModifiersAndCombosPanel
          modifiers={modifierList.items}
          combos={comboList.items}
          onSaveModifiers={async (items) => {
            await modifierList.save(items);
            toast.success("Modifier group saved.");
          }}
          onSaveCombos={async (items) => {
            await comboList.save(items);
            toast.success("Combo meal saved.");
          }}
        />
      ) : tab === "WASTAGE" ? (
        <WastageEntryPanel />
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
  const pinIsSet = initial.hasManagerPin === true;
  const [managerPin, setManagerPin] = useState("");
  const [clearPin, setClearPin] = useState(false);
  const [mushakEnabled, setMushakEnabled] = useState(initial.mushakEnabled === true);
  const [binNumber, setBinNumber] = useState(initial.binNumber ?? "");
  const [foodpandaPct, setFoodpandaPct] = useState(String(initial.foodpandaCommissionPct ?? 22));
  const [pathaoPct, setPathaoPct] = useState(String(initial.pathaoCommissionPct ?? 18));
  const [lateMinutes, setLateMinutes] = useState(String(initial.kitchenLateMinutes ?? 20));
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave({
        id: initial.id || "DEFAULT",
        ...(clearPin ? { clearManagerPin: true } : managerPin.trim() ? { managerPin: managerPin.trim() } : {}),
        mushakEnabled,
        binNumber: binNumber.trim(),
        foodpandaCommissionPct: Math.max(0, Math.min(100, Number(foodpandaPct) || 0)),
        pathaoCommissionPct: Math.max(0, Math.min(100, Number(pathaoPct) || 0)),
        kitchenLateMinutes: Math.max(5, Math.min(180, Math.round(Number(lateMinutes)) || 20)),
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
            autoComplete="new-password"
            placeholder={pinIsSet ? "PIN is set. Type a new one to change it" : "No PIN. Type one to turn on the lock"}
            hint={pinIsSet ? "Leave blank to keep the current PIN." : "4 to 20 characters."}
            disabled={clearPin}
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

        {pinIsSet ? (
          <label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl border border-line bg-canvas p-3 text-xs font-medium text-ink">
            <input
              type="checkbox"
              checked={clearPin}
              onChange={(e) => {
                setClearPin(e.target.checked);
                if (e.target.checked) setManagerPin("");
              }}
              className="size-4 accent-(--accent-strong)"
            />
            <span>Turn off the Manager PIN lock (voids, cancels and big discounts will need no PIN)</span>
          </label>
        ) : null}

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
          <TextField
            label="Kitchen Late After (minutes)"
            type="number"
            min={5}
            max={180}
            step={1}
            hint="A kitchen ticket still queued or cooking this long shows as late. 5 to 180."
            value={lateMinutes}
            onChange={(e) => setLateMinutes(e.target.value)}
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

function ModifiersAndCombosPanel({
  modifiers,
  combos,
  onSaveModifiers,
  onSaveCombos,
}: {
  modifiers: ModifierGroupSetup[];
  combos: ComboMealSetup[];
  onSaveModifiers: (items: ModifierGroupSetup[]) => Promise<void>;
  onSaveCombos: (items: ComboMealSetup[]) => Promise<void>;
}) {
  const toast = useToast();
  const [groupName, setGroupName] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [optionLine, setOptionLine] = useState("Extra Cheese:60, Extra Patty:140");
  const [comboName, setComboName] = useState("");
  const [comboPrice, setComboPrice] = useState("");
  const [itemQuery, setItemQuery] = useState("");
  const [itemHits, setItemHits] = useState<ItemSearchHit[]>([]);
  const [comboComps, setComboComps] = useState<{ itemId: string; itemName: string; qty: number }[]>([]);

  useEffect(() => {
    const q = itemQuery.trim();
    if (!q) return;
    const t = window.setTimeout(() => {
      apiRequest<{ items: ItemSearchHit[] }>(`/api/pos/setup/items?q=${encodeURIComponent(q)}`)
        .then((r) => setItemHits(r.items))
        .catch(() => setItemHits([]));
    }, 220);
    return () => window.clearTimeout(t);
  }, [itemQuery]);

  async function addModifierGroup(e: React.FormEvent) {
    e.preventDefault();
    if (!groupName.trim()) return;
    const options = optionLine
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((part, idx) => {
        const [name, p] = part.split(":");
        return { id: `opt-${Date.now()}-${idx}`, name: (name ?? "").trim(), price: Math.max(0, Number(p) || 0) };
      })
      .filter((o) => o.name);
    if (options.length === 0) return toast.error("Add at least one option like Name:Price.");
    const next: ModifierGroupSetup = {
      id: `mod-${Date.now()}`,
      name: groupName.trim(),
      multiSelect: true,
      categories: categoryFilter.trim() ? categoryFilter.split(",").map((c) => c.trim()).filter(Boolean) : undefined,
      options,
      status: "Active",
    };
    await onSaveModifiers([...modifiers, next]);
    setGroupName("");
  }

  async function addCombo(e: React.FormEvent) {
    e.preventDefault();
    if (!comboName.trim() || comboComps.length === 0) return toast.error("Enter combo name and at least one item.");
    const price = Number(comboPrice);
    if (!Number.isFinite(price) || price <= 0) return toast.error("Enter valid combo price.");
    await onSaveCombos([...combos, { id: `cmb-${Date.now()}`, name: comboName.trim(), price, components: comboComps, status: "Active" }]);
    setComboName("");
    setComboPrice("");
    setComboComps([]);
  }

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card className="space-y-4 p-5">
        <h2 className="text-sm font-semibold text-ink">Paid Modifier Groups (Size / Add-ons)</h2>
        <form onSubmit={addModifierGroup} className="space-y-3">
          <TextField label="Group Name" placeholder="e.g. Size / Toppings" value={groupName} onChange={(e) => setGroupName(e.target.value)} required />
          <TextField label="Categories (optional, comma separated)" placeholder="Leave blank for all dishes" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} />
          <TextField label="Options (Name:ExtraPrice, ...)" value={optionLine} onChange={(e) => setOptionLine(e.target.value)} required />
          <Button type="submit" variant="primary" size="sm">
            <Plus className="size-3.5" /> Add Modifier Group
          </Button>
        </form>
        <div className="divide-y divide-line">
          {modifiers.map((m) => (
            <div key={m.id} className="flex items-center justify-between py-2 text-xs">
              <div>
                <div className="font-semibold text-ink">{m.name}</div>
                <div className="text-ink-faint">{m.options.map((o) => `${o.name} (+৳${o.price})`).join(" · ")}</div>
              </div>
              <button type="button" onClick={() => void onSaveModifiers(modifiers.filter((x) => x.id !== m.id))} className="text-ink-faint hover:text-danger">
                <Trash2 className="size-4" />
              </button>
            </div>
          ))}
        </div>
      </Card>

      <Card className="space-y-4 p-5">
        <h2 className="text-sm font-semibold text-ink">Combo Meals</h2>
        <form onSubmit={addCombo} className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <TextField label="Combo Name" placeholder="e.g. Burger + Fries + Coke" value={comboName} onChange={(e) => setComboName(e.target.value)} required />
            <TextField label="Combo Price (৳)" type="number" min={1} step="any" value={comboPrice} onChange={(e) => setComboPrice(e.target.value)} required />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-ink-muted">Search items to include</label>
            <input value={itemQuery} onChange={(e) => setItemQuery(e.target.value)} placeholder="Search dish…" className={CONTROL} />
            {itemHits.length > 0 && (
              <div className="mt-1 max-h-32 overflow-y-auto rounded-lg border border-line bg-surface">
                {itemHits.slice(0, 8).map((it) => (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => {
                      setComboComps((p) => (p.some((x) => x.itemId === it.id) ? p : [...p, { itemId: it.id, itemName: it.name, qty: 1 }]));
                      setItemQuery("");
                      setItemHits([]);
                    }}
                    className="flex w-full justify-between px-3 py-1.5 text-left text-xs hover:bg-control"
                  >
                    <span>{it.name}</span>
                    <span className="text-ink-faint">৳{it.salesRate}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          {comboComps.length > 0 && (
            <div className="flex flex-wrap gap-1.5 text-xs">
              {comboComps.map((c) => (
                <span key={c.itemId} className="inline-flex items-center gap-1 rounded bg-control px-2 py-0.5 text-ink">
                  {c.qty}× {c.itemName}
                  <button type="button" onClick={() => setComboComps((p) => p.filter((x) => x.itemId !== c.itemId))} className="text-ink-faint hover:text-danger">×</button>
                </span>
              ))}
            </div>
          )}
          <Button type="submit" variant="primary" size="sm">
            <Plus className="size-3.5" /> Save Combo
          </Button>
        </form>
        <div className="divide-y divide-line">
          {combos.map((c) => (
            <div key={c.id} className="flex items-center justify-between py-2 text-xs">
              <div>
                <div className="font-semibold text-ink">{c.name} · ৳{c.price}</div>
                <div className="text-ink-faint">{c.components.map((x) => `${x.qty}× ${x.itemName}`).join(" + ")}</div>
              </div>
              <button type="button" onClick={() => void onSaveCombos(combos.filter((x) => x.id !== c.id))} className="text-ink-faint hover:text-danger">
                <Trash2 className="size-4" />
              </button>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

function WastageEntryPanel() {
  const toast = useToast();
  const [counters, setCounters] = useState<{ id: string; code: string; name: string }[]>([]);
  const [counterId, setCounterId] = useState("");
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<ItemSearchHit[]>([]);
  const [selected, setSelected] = useState<ItemSearchHit | null>(null);
  const [qty, setQty] = useState("1");
  const [reason, setReason] = useState<"SPOILED" | "EXPIRED" | "BURNT" | "DROPPED" | "PREP_LOSS" | "OTHER">("SPOILED");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [logs, setLogs] = useState<Awaited<ReturnType<typeof posApi.wastages>>>([]);

  useEffect(() => {
    posApi.terminalCounters().then((c) => {
      setCounters(c);
      if (c[0]) setCounterId(c[0].id);
    }).catch(() => undefined);
    posApi.wastages().then(setLogs).catch(() => undefined);
  }, []);

  useEffect(() => {
    const term = q.trim();
    if (!term) return;
    const t = window.setTimeout(() => {
      apiRequest<{ items: ItemSearchHit[] }>(`/api/pos/setup/items?q=${encodeURIComponent(term)}`)
        .then((r) => setHits(r.items))
        .catch(() => setHits([]));
    }, 220);
    return () => window.clearTimeout(t);
  }, [q]);

  async function submitWastage(e: React.FormEvent) {
    e.preventDefault();
    if (!counterId || !selected) return toast.error("Select counter and item.");
    setBusy(true);
    try {
      const saved = await posApi.recordWastage({ counterId, itemId: selected.id, qty: Number(qty) || 1, reason, note: note.trim() || undefined });
      setLogs((p) => [saved, ...p]);
      setSelected(null);
      setQ("");
      setNote("");
      toast.success(`Wastage recorded for ${saved.itemName}.`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <Card className="p-5 lg:col-span-5">
        <h2 className="mb-3 text-sm font-semibold text-ink">Record POS / Kitchen Wastage</h2>
        <form onSubmit={submitWastage} className="space-y-3">
          <label className="block text-xs">
            <span className="mb-1 block font-medium text-ink-muted">Counter / Outlet</span>
            <select value={counterId} onChange={(e) => setCounterId(e.target.value)} className={CONTROL}>
              {counters.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
            </select>
          </label>
          <div>
            <label className="mb-1 block text-xs font-medium text-ink-muted">Item</label>
            <input
              value={selected ? `${selected.name} (${selected.code})` : q}
              onChange={(e) => { setSelected(null); setQ(e.target.value); }}
              placeholder="Search item…"
              className={CONTROL}
            />
            {!selected && hits.length > 0 && (
              <div className="mt-1 max-h-36 overflow-y-auto rounded-lg border border-line bg-surface">
                {hits.slice(0, 8).map((it) => (
                  <button key={it.id} type="button" onClick={() => { setSelected(it); setHits([]); }} className="flex w-full justify-between px-3 py-1.5 text-left text-xs hover:bg-control">
                    <span>{it.name}</span>
                    <span className="text-ink-faint">{it.code}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <TextField label="Qty" type="number" min={0.01} step="any" value={qty} onChange={(e) => setQty(e.target.value)} required />
            <label className="block text-xs">
              <span className="mb-1 block font-medium text-ink-muted">Reason</span>
              <select value={reason} onChange={(e) => setReason(e.target.value as typeof reason)} className={CONTROL}>
                <option value="SPOILED">Spoiled</option>
                <option value="EXPIRED">Expired</option>
                <option value="BURNT">Burnt / Overcooked</option>
                <option value="DROPPED">Dropped / Spilled</option>
                <option value="PREP_LOSS">Prep Loss</option>
                <option value="OTHER">Other</option>
              </select>
            </label>
          </div>
          <TextField label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          <Button type="submit" variant="primary" loading={busy}>Record Wastage</Button>
        </form>
      </Card>

      <Card className="p-5 lg:col-span-7">
        <h2 className="mb-3 text-sm font-semibold text-ink">Recent Wastage Entries ({logs.length})</h2>
        <div className="divide-y divide-line text-xs">
          {logs.length === 0 ? (
            <p className="py-6 text-center text-ink-faint">No wastage recorded yet.</p>
          ) : logs.slice(0, 25).map((w) => (
            <div key={w.id} className="flex items-center justify-between py-2">
              <div>
                <div className="font-semibold text-ink">{w.itemName} · {w.qty} {w.uom}</div>
                <div className="text-ink-faint">{w.date} · {w.counterName} · {w.reason}{w.note ? ` · ${w.note}` : ""}</div>
              </div>
              <span className="font-semibold text-danger tabular-nums">৳{w.totalCost.toLocaleString()}</span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
