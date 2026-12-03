"use client";

import { Check, Pencil, Plus, Trash2, UserPlus, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ErrorState, LoadingState } from "@/components/ui/section";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api/client";
import { Field, FormGrid, Input, Notice, Select, TABLE } from "@/features/configuration/entity-master-data/employee/components/kit";
import { Combobox } from "@/features/production/components/Combobox";
import type { AssignmentDto, EmployeeOption, NodeSalesReps } from "../schemas/territory.schema";
import { territoryApi } from "../services/territory.api";

/**
 * Scroll-down loading: shows `step` more rows each time the sentinel (placed
 * after the last row) scrolls into view. Resets when `resetKey` changes.
 */
export function useScrollLoad(total: number, resetKey: string, step = 50) {
  const [state, setState] = useState({ key: resetKey, count: step });
  const count = state.key === resetKey ? state.count : step;
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = sentinel.current;
    if (!element || count >= total) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setState({ key: resetKey, count: count + step });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [count, total, resetKey, step]);
  return { count: Math.min(count, total), sentinel, hasMore: count < total };
}

export function ScrollMore({ sentinel, hasMore, shown, total, noun }: { sentinel: React.RefObject<HTMLDivElement | null>; hasMore: boolean; shown: number; total: number; noun: string }) {
  return (
    <div ref={sentinel} className="px-4 py-2.5 text-center text-xs text-ink-faint" aria-live="polite">
      {hasMore ? `Showing ${shown} of ${total} ${noun} · scroll for more…` : `${total} ${noun}`}
    </div>
  );
}

// ─── Add / update node ────────────────────────────────────────────────────────

export interface NodeDialogState {
  mode: "add" | "edit";
  /** "Division", "Territory" … */
  layerName: string;
  businessUnitId: string;
  /** The office whose Sales Setup is open. */
  officeId: string;
  parentId: string;
  nodeId?: string;
  code: string;
  name: string;
}

export function NodeDialog({ state, onClose, onSaved }: { state: NodeDialogState | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [values, setValues] = useState({ code: "", name: "" });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [seen, setSeen] = useState<NodeDialogState | null>(null);
  if (state !== seen) {
    setSeen(state);
    setValues({ code: state?.code ?? "", name: state?.name ?? "" });
    setError(null);
  }

  const save = async () => {
    if (!state) return;
    setSaving(true);
    setError(null);
    try {
      if (state.mode === "add")
        await territoryApi.addNode({
          businessUnitId: state.businessUnitId,
          officeId: state.officeId,
          parentId: state.parentId,
          ...values,
        });
      else await territoryApi.updateNode(state.nodeId!, values);
      toast.success(`${state.layerName} "${values.name.trim()}" saved.`);
      onSaved();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const noun = state?.layerName ?? "";
  return (
    <Dialog
      open={state !== null}
      title={state?.mode === "edit" ? "Update Base" : `Add ${noun}`}
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>
            Close
          </Button>
          <Button type="submit" variant="accent" loading={saving}>
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error && <Notice tone="error">{error}</Notice>}
        <FormGrid cols={2}>
          <Field label={`${noun} Code`}>
            {(id) => (
              <Input
                id={id}
                value={values.code}
                maxLength={30}
                placeholder={state?.mode === "edit" ? "Keep current code" : "Auto-generated if empty"}
                onChange={(e) => setValues({ ...values, code: e.target.value })}
              />
            )}
          </Field>
          <Field label={`${noun} Name`} required>
            {(id) => <Input id={id} autoFocus value={values.name} maxLength={100} placeholder={`${noun} name`} onChange={(e) => setValues({ ...values, name: e.target.value })} />}
          </Field>
        </FormGrid>
      </div>
    </Dialog>
  );
}

// ─── Assign employees ─────────────────────────────────────────────────────────

export function AssignEmployeesDialog({ node, onClose, onChanged }: { node: { id: string; name: string } | null; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const assigned = useResource(node ? `assignments:${node.id}` : null, () => territoryApi.assignments(node!.id));
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  /** Row whose distribution channel is being edited, with the draft value. */
  const [editing, setEditing] = useState<{ id: string; channel: string } | null>(null);
  const [seenNode, setSeenNode] = useState(node);
  if (node !== seenNode) {
    setSeenNode(node);
    setAdding(false);
    setEditing(null);
  }

  const run = async (action: () => Promise<AssignmentDto[]>, message: string) => {
    setBusy(true);
    try {
      const next = await action();
      assigned.mutate(() => next);
      toast.success(message);
      onChanged();
    } catch (err) {
      toast.error(errorMessage(err));
      assigned.reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Dialog
        open={node !== null && !adding}
        size="xl"
        title="Employee List"
        description={node?.name}
        onClose={onClose}
        footer={<Button onClick={onClose}>Close</Button>}
      >
        <div className="flex flex-col gap-4">
          <div className="flex justify-end">
            <Button variant="accent" disabled={!assigned.data} onClick={() => setAdding(true)}>
              <UserPlus /> Add Employee
            </Button>
          </div>

          {assigned.error ? (
            <ErrorState message={assigned.error.message} onRetry={assigned.reload} />
          ) : !assigned.data ? (
            <LoadingState />
          ) : assigned.data.length === 0 ? (
            <p className="py-4 text-center text-sm text-ink-faint">No employees assigned yet.</p>
          ) : (
            <div className={TABLE.wrap}>
              <table className={TABLE.table}>
                <thead className={TABLE.head}>
                  <tr>
                    {["Name", "Designation", "Phone No", "Email", "Distribution Channel", "Action"].map((h) => (
                      <th key={h} scope="col" className={TABLE.th}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {assigned.data.map((row) => (
                    <tr key={row.id} className={TABLE.row}>
                      <td className={`${TABLE.td} font-medium`}>{row.name}</td>
                      <td className={TABLE.td}>{row.designation ?? "—"}</td>
                      <td className={`${TABLE.td} tabular-nums`}>{row.phone ?? "—"}</td>
                      <td className={TABLE.td}>{row.email ?? "—"}</td>
                      <td className={TABLE.td}>
                        {editing?.id === row.id ? (
                          <Input
                            aria-label={`Distribution channel of ${row.name}`}
                            autoFocus
                            value={editing.channel}
                            maxLength={100}
                            onChange={(e) => setEditing({ id: row.id, channel: e.target.value })}
                            onKeyDown={(e) => e.key === "Escape" && setEditing(null)}
                          />
                        ) : (
                          (row.distributionChannel ?? "—")
                        )}
                      </td>
                      <td className={`${TABLE.td} text-center whitespace-nowrap`}>
                        {editing?.id === row.id ? (
                          <>
                            <Button
                              variant="accent"
                              size="icon"
                              aria-label={`Save ${row.name}`}
                              loading={busy}
                              onClick={() =>
                                run(async () => {
                                  const result = await territoryApi.updateAssignment(node!.id, row.id, { distributionChannel: editing.channel });
                                  setEditing(null);
                                  return result;
                                }, `${row.name} updated.`)
                              }
                            >
                              {!busy && <Check />}
                            </Button>
                            <Button variant="ghost" size="icon" aria-label="Cancel" onClick={() => setEditing(null)}>
                              <X />
                            </Button>
                          </>
                        ) : (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="hover:text-accent-strong"
                            aria-label={`Edit ${row.name}`}
                            disabled={busy}
                            onClick={() => setEditing({ id: row.id, channel: row.distributionChannel ?? "" })}
                          >
                            <Pencil />
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="icon"
                          className="hover:text-danger"
                          aria-label={`Remove ${row.name}`}
                          disabled={busy}
                          onClick={() => run(() => territoryApi.unassign(node!.id, row.id), `${row.name} removed.`)}
                        >
                          <Trash2 />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {node && <SalesRepsSection nodeId={node.id} onChanged={onChanged} />}
        </div>
      </Dialog>
      {node && adding && (
        <AddEmployeesDialog
          node={node}
          assignedIds={(assigned.data ?? []).map((row) => row.employeeId)}
          onClose={() => setAdding(false)}
          onSaved={(rows) => {
            assigned.mutate(() => rows);
            setAdding(false);
            onChanged();
          }}
        />
      )}
    </>
  );
}

/** Picks employees (type to search) into a list, then saves the whole list to the node. */
function AddEmployeesDialog({
  node,
  assignedIds,
  onClose,
  onSaved,
}: {
  node: { id: string; name: string };
  assignedIds: string[];
  onClose: () => void;
  onSaved: (rows: AssignmentDto[]) => void;
}) {
  const toast = useToast();
  const channelListId = useId();
  const [otherUnits, setOtherUnits] = useState(false);
  const options = useResource(`employee-options:${node.id}:${otherUnits}`, () => territoryApi.employeeOptions(node.id, otherUnits));
  const [employeeId, setEmployeeId] = useState("");
  const [channel, setChannel] = useState("");
  const [rows, setRows] = useState<(EmployeeOption & { channel: string })[]>([]);
  const [saving, setSaving] = useState(false);

  const taken = new Set([...assignedIds, ...rows.map((row) => row.id)]);
  const available = (options.data?.employees ?? []).filter((e) => !taken.has(e.id));
  const picked = available.find((e) => e.id === employeeId);

  const add = () => {
    if (!picked) return;
    setRows([...rows, { ...picked, channel: channel.trim() }]);
    setEmployeeId("");
    setChannel("");
  };

  const save = async () => {
    setSaving(true);
    try {
      const saved = await territoryApi.assign(node.id, { employees: rows.map((row) => ({ employeeId: row.id, distributionChannel: row.channel })) });
      toast.success(rows.length === 1 ? "Employee assigned." : `${rows.length} employees assigned.`);
      onSaved(saved);
    } catch (err) {
      toast.error(errorMessage(err));
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      size="xl"
      title={`Add Employee to ${node.name}`}
      onClose={saving ? () => undefined : onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>
            Close
          </Button>
          <Button variant="accent" disabled={rows.length === 0} loading={saving} onClick={save}>
            Save
          </Button>
        </>
      }
    >
      {/* Tall enough for the employee list to open inside the dialog. */}
      <div className="flex min-h-96 flex-col gap-3">
        <label className="inline-flex min-h-6 cursor-pointer items-center gap-2 self-start text-sm text-ink">
          <input
            type="checkbox"
            className="size-4 accent-(--accent-strong)"
            checked={otherUnits}
            disabled={saving}
            onChange={(e) => {
              setOtherUnits(e.target.checked);
              setEmployeeId("");
            }}
          />
          Add from Other Business Unit
        </label>
        <div className="flex flex-wrap items-end gap-2">
          <Combobox
            className="min-w-64 flex-1"
            label="Employee Name"
            required
            placeholder="Select Employee Name"
            value={picked ? employeeId : ""}
            loading={!options.data && !options.error}
            emptyText={otherUnits && available.length === 0 ? "No employees in other business units." : "No match."}
            disabled={saving}
            options={available.map((e) => ({ value: e.id, label: `${e.code} · ${e.name}${e.designation ? ` (${e.designation})` : ""}` }))}
            onChange={setEmployeeId}
          />
          <Field label="Distribution Channel" className="min-w-56 flex-1">
            {(id) => (
              <>
                <Input
                  id={id}
                  list={channelListId}
                  value={channel}
                  maxLength={100}
                  disabled={saving}
                  placeholder="Select or type Distribution Channel"
                  onChange={(e) => setChannel(e.target.value)}
                />
                <datalist id={channelListId}>
                  {(options.data?.channels ?? []).map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </>
            )}
          </Field>
          <Button variant="accent" disabled={!picked || saving} onClick={add}>
            <Plus /> Add
          </Button>
        </div>
        {options.error && <ErrorState message={options.error.message} onRetry={options.reload} />}
        <div className={TABLE.wrap}>
          <table className={TABLE.table}>
            <thead className={TABLE.head}>
              <tr>
                {["SL", "Name", "Designation", "Phone No", "Email", "Distribution Channel", "Action"].map((h) => (
                  <th key={h} scope="col" className={TABLE.th}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-sm text-ink-faint">
                    No Data Found
                  </td>
                </tr>
              ) : (
                rows.map((row, index) => (
                  <tr key={row.id} className={TABLE.row}>
                    <td className={`${TABLE.td} tabular-nums`}>{index + 1}</td>
                    <td className={`${TABLE.td} font-medium`}>{row.name}</td>
                    <td className={TABLE.td}>{row.designation ?? "—"}</td>
                    <td className={`${TABLE.td} tabular-nums`}>{row.phone ?? "—"}</td>
                    <td className={TABLE.td}>{row.email ?? "—"}</td>
                    <td className={TABLE.td}>{row.channel || "—"}</td>
                    <td className={`${TABLE.td} text-center`}>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="hover:text-danger"
                        aria-label={`Remove ${row.name}`}
                        disabled={saving}
                        onClick={() => setRows(rows.filter((other) => other.id !== row.id))}
                      >
                        <Trash2 />
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </Dialog>
  );
}

// ─── Sales representatives ────────────────────────────────────────────────────

/**
 * Sales representatives linked to this node (SR on a Base Point, TSM on a
 * Territory, RSM on a Division). Customer Profile offers a customer's Base the
 * reps linked at, below or above it.
 */
function SalesRepsSection({ nodeId, onChanged }: { nodeId: string; onChanged: () => void }) {
  const toast = useToast();
  const reps = useResource(`sales-reps:${nodeId}`, () => territoryApi.salesReps(nodeId));
  const [salesPersonId, setSalesPersonId] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (key: string, action: () => Promise<NodeSalesReps>, message: string) => {
    setBusy(key);
    try {
      const next = await action();
      reps.mutate(() => next);
      toast.success(message);
      onChanged();
    } catch (err) {
      toast.error(errorMessage(err));
      reps.reload();
    } finally {
      setBusy(null);
    }
  };

  const picked = reps.data?.options.find((rep) => rep.id === salesPersonId);
  return (
    <section aria-labelledby={`sales-reps-${nodeId}`} className="flex flex-col gap-3 border-t border-line pt-4">
      <div>
        <h3 id={`sales-reps-${nodeId}`} className="text-sm font-semibold text-ink">
          Sales Representatives
        </h3>
        <p className="text-xs text-ink-faint">Customers on this point (and below it) can pick these reps as their Default Sales Representative.</p>
      </div>
      <div className="flex flex-wrap items-end gap-2 rounded-md border border-line p-3">
        <Field label="Sales Representative" className="min-w-64 flex-1" hint={picked?.nodeName ? `Now linked to ${picked.nodeName}; adding moves them here.` : undefined}>
          {(id) => (
            <Select
              id={id}
              value={salesPersonId}
              disabled={!reps.data}
              placeholder="Select sales representative…"
              options={(reps.data?.options ?? []).map((rep) => ({
                value: rep.id,
                label: `${rep.code} · ${rep.name}${rep.designation ? ` (${rep.designation})` : ""}${rep.nodeName ? ` · ${rep.nodeName}` : ""}`,
              }))}
              onChange={(e) => setSalesPersonId(e.target.value)}
            />
          )}
        </Field>
        <Button
          variant="accent"
          disabled={!salesPersonId || busy !== null}
          loading={busy === "add"}
          onClick={() =>
            run("add", async () => {
              const result = await territoryApi.linkSalesRep(nodeId, { salesPersonId });
              setSalesPersonId("");
              return result;
            }, "Sales representative linked.")
          }
        >
          {busy !== "add" && <UserPlus />} Add
        </Button>
      </div>
      {reps.error ? (
        <ErrorState message={reps.error.message} onRetry={reps.reload} />
      ) : !reps.data ? (
        <LoadingState />
      ) : reps.data.linked.length === 0 ? (
        <p className="py-2 text-center text-sm text-ink-faint">No sales representatives linked yet.</p>
      ) : (
        <div className={TABLE.wrap}>
          <table className={TABLE.table}>
            <thead className={TABLE.head}>
              <tr>
                {["Code", "Name", "Designation", "Phone No", "Action"].map((h) => (
                  <th key={h} scope="col" className={TABLE.th}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {reps.data.linked.map((rep) => (
                <tr key={rep.id} className={TABLE.row}>
                  <td className={`${TABLE.td} tabular-nums`}>{rep.code}</td>
                  <td className={`${TABLE.td} font-medium`}>{rep.name}</td>
                  <td className={TABLE.td}>{rep.designation ?? "—"}</td>
                  <td className={`${TABLE.td} tabular-nums`}>{rep.phone ?? "—"}</td>
                  <td className={`${TABLE.td} text-center`}>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="hover:text-danger"
                      aria-label={`Remove ${rep.name}`}
                      disabled={busy !== null}
                      loading={busy === rep.id}
                      onClick={() => run(rep.id, () => territoryApi.unlinkSalesRep(nodeId, rep.id), `${rep.name} removed.`)}
                    >
                      {busy !== rep.id && <Trash2 />}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
