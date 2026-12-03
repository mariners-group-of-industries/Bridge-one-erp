"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Copy, KeyRound } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/components/ui/toast";
import { apiRequest, errorMessage } from "@/lib/api/client";
import { usePosSetupUnitId } from "./pos-setup-store";

interface ActivationKeyRow {
  id: string;
  keyHint: string;
  createdAt: string;
  createdBy: string;
  expiresAt: string;
  maxActivations: number;
  usedCount: number;
  status: "Active" | "Expired" | "Used up" | "Revoked";
}

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

const STATUS_CLS: Record<ActivationKeyRow["status"], string> = {
  Active: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  Expired: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
  "Used up": "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  Revoked: "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300",
};

/** Activation keys of the selected business unit: make one (shown once), see usage, revoke. */
export function ActivationKeysDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const unitId = usePosSetupUnitId();
  const toast = useToast();
  const [rows, setRows] = useState<{ unitId: string; keys: ActivationKeyRow[] } | null>(null);
  const [reload, setReload] = useState(0);
  const [expiresAt, setExpiresAt] = useState("");
  const [maxActivations, setMaxActivations] = useState("1");
  const [creating, setCreating] = useState(false);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !unitId) return;
    let alive = true;
    apiRequest<ActivationKeyRow[]>(`/api/pos/setup/activation-keys?businessUnitId=${encodeURIComponent(unitId)}`)
      .then((keys) => alive && setRows({ unitId, keys }))
      .catch((err: unknown) => {
        if (alive) setRows({ unitId, keys: [] });
        toast.error(errorMessage(err));
      });
    return () => {
      alive = false;
    };
  }, [open, unitId, reload, toast]);

  const keys = rows?.unitId === unitId ? rows.keys : null;

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!unitId) return;
    const at = new Date(expiresAt);
    if (!expiresAt || Number.isNaN(at.getTime())) {
      toast.error("Enter when the key expires.");
      return;
    }
    setCreating(true);
    try {
      const made = await apiRequest<ActivationKeyRow & { key: string }>(`/api/pos/setup/activation-keys?businessUnitId=${encodeURIComponent(unitId)}`, {
        method: "POST",
        body: JSON.stringify({ expiresAt: at.toISOString(), maxActivations: Number(maxActivations) || 0 }),
      });
      setNewKey(made.key);
      setReload((n) => n + 1);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setCreating(false);
    }
  }

  async function revoke(id: string) {
    if (!window.confirm("Revoke this key? PCs it already activated keep working.")) return;
    setRevoking(id);
    try {
      await apiRequest(`/api/pos/setup/activation-keys/${id}/revoke`, { method: "POST" });
      setReload((n) => n + 1);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setRevoking(null);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={() => {
        setNewKey(null);
        onClose();
      }}
      title="Activation Keys"
      description="One key activates POS PCs on every Secure counter of this business unit, until its expiry or its max activations. Each PC activation counts 1, a re-install of the same PC too."
      size="lg"
    >
      <div className="space-y-4 px-5 pb-5 text-xs">
        <form onSubmit={create} className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1">
            <span className="font-semibold text-slate-700 dark:text-slate-300">
              Expires at <span className="text-red-500">*</span>
            </span>
            <input
              type="datetime-local"
              required
              value={expiresAt}
              onChange={(e) => setExpiresAt(e.target.value)}
              className="h-9 rounded border border-slate-300 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-semibold text-slate-700 dark:text-slate-300">
              Max activations <span className="text-red-500">*</span>
            </span>
            <input
              type="number"
              min={1}
              max={1000}
              required
              value={maxActivations}
              onChange={(e) => setMaxActivations(e.target.value)}
              className="h-9 w-32 rounded border border-slate-300 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
          </label>
          <button
            type="submit"
            disabled={creating || !unitId}
            className="inline-flex h-9 items-center gap-1.5 rounded bg-blue-600 px-4 font-semibold text-white hover:bg-blue-700 disabled:opacity-60 cursor-pointer"
          >
            {creating ? <Spinner className="size-3.5" /> : <KeyRound className="size-3.5" />}
            Create Key
          </button>
        </form>

        {newKey && (
          <div role="status" className="space-y-1.5 rounded border border-emerald-300 bg-emerald-50 p-3 dark:border-emerald-900 dark:bg-emerald-950/40">
            <p className="font-semibold text-emerald-900 dark:text-emerald-200">Copy this key now: it is not shown again.</p>
            <div className="flex items-center gap-2">
              <code className="flex-1 break-all rounded bg-white px-2 py-1.5 font-mono text-sm text-slate-900 dark:bg-slate-900 dark:text-slate-100">{newKey}</code>
              <button
                type="button"
                onClick={() => void navigator.clipboard?.writeText(newKey).then(() => toast.success("Key copied."))}
                className="inline-flex size-9 items-center justify-center rounded border border-emerald-300 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:text-emerald-200 cursor-pointer"
                aria-label="Copy the key"
              >
                <Copy className="size-4" />
              </button>
            </div>
          </div>
        )}

        <div>
          <h3 className="mb-2 font-bold text-slate-900 dark:text-slate-100">Keys of this business unit</h3>
          <div className="overflow-x-auto rounded border border-slate-200 dark:border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#e0f2fe]/80 text-slate-800 dark:bg-sky-950/40 dark:text-slate-200">
                <tr>
                  <th className="p-2.5 font-semibold">SL</th>
                  <th className="p-2.5 font-semibold">Key</th>
                  <th className="p-2.5 font-semibold">Created</th>
                  <th className="p-2.5 font-semibold">Expires</th>
                  <th className="p-2.5 font-semibold">Used</th>
                  <th className="p-2.5 font-semibold">Status</th>
                  <th className="p-2.5 text-center font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {keys === null ? (
                  <tr>
                    <td colSpan={7} className="p-6 text-center text-slate-500">
                      <Spinner className="mx-auto size-4" label="Loading keys" />
                    </td>
                  </tr>
                ) : keys.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-6 text-center text-slate-500">
                      No activation key has been created for this business unit.
                    </td>
                  </tr>
                ) : (
                  keys.map((k, i) => (
                    <tr key={k.id}>
                      <td className="p-2.5 text-slate-500">{i + 1}</td>
                      <td className="p-2.5 font-mono">…{k.keyHint}</td>
                      <td className="p-2.5">
                        {when(k.createdAt)}
                        <div className="text-[11px] text-slate-500">{k.createdBy}</div>
                      </td>
                      <td className="p-2.5">{when(k.expiresAt)}</td>
                      <td className="p-2.5 font-mono">
                        {k.usedCount} / {k.maxActivations}
                      </td>
                      <td className="p-2.5">
                        <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATUS_CLS[k.status]}`}>{k.status}</span>
                      </td>
                      <td className="p-2.5 text-center">
                        {k.status === "Active" && (
                          <button
                            type="button"
                            disabled={revoking === k.id}
                            onClick={() => void revoke(k.id)}
                            className="inline-flex h-7 items-center gap-1 rounded px-2 font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-60 dark:hover:bg-rose-950/40 cursor-pointer"
                          >
                            {revoking === k.id && <Spinner className="size-3" />}
                            Revoke
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
