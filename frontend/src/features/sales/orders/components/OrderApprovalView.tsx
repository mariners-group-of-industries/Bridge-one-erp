"use client";

import { ArrowLeft, Check, CheckCheck, CircleAlert, Eye, MessageSquareText, RefreshCw, Search, X } from "lucide-react";
import Link from "next/link";
import { useMemo, useState, type FormEvent } from "react";
import { PageContainer, PageHead } from "@/components/layout/page";
import { Button, buttonClasses } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { CONTROL, Checkbox, SelectField, TextAreaField, TextField } from "@/components/ui/form-field";
import { Card, ErrorState, LoadingState } from "@/components/ui/section";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/format";
import { formatAmount } from "../../dashboard/lib/format";
import { formatDay, useToday } from "../../lib/use-today";
import { orderApprovalQuerySchema, type OrderApprovalQuery, type OrderApprovalRow } from "../schemas/order.schema";
import { changeOrderStatus, downloadOrderExcel, fetchOrder, fetchOrderApprovalQueue } from "../services/order.api";
import { OrderSummary } from "./OrderDetailView";

/** The four header actions, as in Managerium: Review (note), Stage (my stage), Clear (every stage), Reject. */
type QueueAction = "review" | "approve" | "clear" | "reject";

const ACTIONS: Record<QueueAction, { button: string; title: string; done: string; note?: { label: string; hint: string } }> = {
  review: {
    button: "Review",
    title: "Review the selected orders",
    done: "reviewed",
    note: { label: "Review note", hint: "Shown as Review on the order; the order stays pending." },
  },
  approve: { button: "Stage", title: "Are you sure you want to approve your stage?", done: "approved at your stage" },
  clear: { button: "Clear", title: "Are you sure you want to approve & clear?", done: "approved & cleared" },
  reject: {
    button: "Reject",
    title: "Reject the selected orders",
    done: "rejected",
    note: { label: "Reason", hint: "The order goes back to Pending; the sales force sees this reason." },
  },
};
const ACTION_ORDER: QueueAction[] = ["review", "approve", "clear", "reject"];
const ACTION_ICON: Record<QueueAction, typeof Check> = { review: MessageSquareText, approve: Check, clear: CheckCheck, reject: X };

type Filters = { from: string; to: string; customerId: string };

/** Multilayer Approval › Sales Order (Managerium's approval list). */
export function OrderApprovalView() {
  const today = useToday();
  if (!today) {
    return (
      <PageContainer className="max-w-none">
        <Head />
        <LoadingState />
      </PageContainer>
    );
  }
  return <Queue today={today} />;
}

function Head({ actions }: { actions?: React.ReactNode }) {
  return (
    <PageHead
      title={
        <span className="flex items-center gap-2">
          <Link href="/approvals" aria-label="Back to Multilayer Approval" className={buttonClasses("ghost", "icon")}>
            <ArrowLeft />
          </Link>
          Sales Order
        </span>
      }
      actions={actions}
    />
  );
}

function Queue({ today }: { today: string }) {
  const toast = useToast();
  const [filters, setFilters] = useState<Filters>({ from: "", to: "", customerId: "" });
  const [applied, setApplied] = useState<Filters>(filters);
  const [filterError, setFilterError] = useState<string>();
  const [search, setSearch] = useState("");
  const query: OrderApprovalQuery = { today, ...(applied.from ? { from: applied.from } : {}), ...(applied.to ? { to: applied.to } : {}) };
  const list = useResource(`order-approvals:${JSON.stringify(query)}`, () => fetchOrderApprovalQueue(query), { refreshOnFocus: true });

  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [acting, setActing] = useState<QueueAction | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [failures, setFailures] = useState<Map<string, string>>(new Map());
  const [viewing, setViewing] = useState<OrderApprovalRow | null>(null);

  const all = useMemo(() => list.data?.rows ?? [], [list.data]);
  const customers = useMemo(
    () => [...new Map(all.map((row) => [row.customerId, `${row.customerName} (${row.customerCode})`])).entries()].sort((a, b) => a[1].localeCompare(b[1])),
    [all],
  );
  const term = search.trim().toLowerCase();
  const rows = all.filter(
    (row) =>
      (!applied.customerId || row.customerId === applied.customerId) &&
      (!term || [row.number, row.customerName, row.customerCode, row.requestBy ?? "", row.territory ?? ""].some((value) => value.toLowerCase().includes(term))),
  );
  // Only rows still listed count as selected (decided ones leave after a reload).
  const selected = rows.filter((row) => picked.has(row.id));
  const allSelected = rows.length > 0 && selected.length === rows.length;

  function view(event: FormEvent) {
    event.preventDefault();
    const parsed = orderApprovalQuerySchema.safeParse({ today, ...(filters.from ? { from: filters.from } : {}), ...(filters.to ? { to: filters.to } : {}) });
    if (!parsed.success) {
      setFilterError(parsed.error.issues[0]?.message);
      return;
    }
    setFilterError(undefined);
    if (JSON.stringify(filters) === JSON.stringify(applied)) list.reload();
    else setApplied(filters);
  }

  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  function open(action: QueueAction) {
    setNote("");
    setActing(action);
  }

  async function run() {
    if (!acting) return;
    const spec = ACTIONS[acting];
    if (spec.note && !note.trim()) return;
    setBusy(true);
    const failed = new Map<string, string>();
    let done = 0;
    // One at a time: approvals of the same pipeline stage must not race each other.
    for (const row of selected) {
      try {
        await changeOrderStatus(row.id, acting, row.updatedAt, today, note.trim() || undefined);
        done += 1;
      } catch (error) {
        failed.set(row.id, errorMessage(error));
      }
    }
    setBusy(false);
    setActing(null);
    setFailures(failed);
    setPicked(new Set(failed.keys()));
    if (done > 0) toast.success(`${done} ${done === 1 ? "order" : "orders"} ${spec.done}.`);
    // One failure: say why in the toast too (the row's note is clamped to two lines).
    if (failed.size === 1) toast.error(`Could not be ${spec.done}: ${[...failed.values()][0]}`);
    else if (failed.size > 1) toast.error(`${failed.size} could not be ${spec.done}. See the rows marked in red.`);
    list.reload();
  }

  const spec = acting ? ACTIONS[acting] : null;

  return (
    <PageContainer className="max-w-none">
      <Head
        actions={ACTION_ORDER.map((action) => {
          const Icon = ACTION_ICON[action];
          return (
            <Button
              key={action}
              variant={action === "reject" ? "danger" : "primary"}
              disabled={selected.length === 0 || busy}
              onClick={() => open(action)}
              title={selected.length === 0 ? "Select orders first" : undefined}
            >
              <Icon aria-hidden="true" />
              {ACTIONS[action].button}
            </Button>
          );
        })}
      />

      <Card>
        <form onSubmit={view} className="grid items-end gap-3 border-b border-line p-4 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_2fr_auto_1fr]">
          <TextField label="From Date" type="date" max={filters.to || undefined} value={filters.from} onChange={(event) => setFilters({ ...filters, from: event.target.value })} />
          <TextField label="To Date" type="date" min={filters.from || undefined} value={filters.to} onChange={(event) => setFilters({ ...filters, to: event.target.value })} />
          <SelectField
            label="Select Customer"
            options={[{ value: "", label: "All customers" }, ...customers.map(([value, label]) => ({ value, label }))]}
            value={filters.customerId}
            onChange={(event) => setFilters({ ...filters, customerId: event.target.value })}
          />
          <Button type="submit" variant="primary" disabled={list.loading}>
            <RefreshCw aria-hidden="true" />
            View
          </Button>
          <label className="relative lg:justify-self-end">
            <span className="sr-only">Search orders</span>
            <Search aria-hidden="true" className="pointer-events-none absolute top-1.5 left-2 size-4 text-ink-faint" />
            <input type="search" value={search} placeholder="Search…" onChange={(event) => setSearch(event.target.value)} className={cn(CONTROL, "h-7 pl-7 lg:w-56")} />
          </label>
          {filterError && (
            <p role="alert" className="text-xs text-danger sm:col-span-2 lg:col-span-5">
              {filterError}
            </p>
          )}
        </form>

        {list.error && !list.data ? (
          <ErrorState message={errorMessage(list.error)} onRetry={list.reload} />
        ) : !list.data ? (
          <LoadingState label="Loading pending orders…" />
        ) : (
          <div aria-busy={list.loading} className={cn("transition-opacity", list.loading && "opacity-60")}>
            <p className="flex flex-wrap items-center gap-x-3 px-4 py-2 text-xs text-ink-muted" aria-live="polite">
              <span>
                <span className="font-semibold text-ink tabular-nums">{rows.length}</span> pending
              </span>
              <span>
                <span className="font-semibold text-ink tabular-nums">{selected.length}</span> selected
              </span>
              {list.data.truncated && <span className="text-warning">Oldest 500 shown; narrow the dates to see the rest.</span>}
            </p>
            <div className="overflow-x-auto border-t border-line">
              <table className="w-full min-w-[1280px] text-left text-[13px]">
                <thead className="bg-canvas text-xs font-medium text-ink-muted">
                  <tr className="border-b border-line">
                    <th scope="col" className="w-10 px-2 py-1.5">
                      <label className="flex size-8 cursor-pointer items-center justify-center">
                        <Checkbox
                          tone="accent"
                          aria-label={allSelected ? "Clear selection" : "Select all"}
                          checked={allSelected}
                          disabled={busy || rows.length === 0}
                          onChange={() => setPicked(allSelected ? new Set() : new Set(rows.map((row) => row.id)))}
                        />
                      </label>
                    </th>
                    {["SL", "Code", "SO Date", "Request By", "Approval Stage", "Request Date", "Customer Code", "Customer Name", "Base Name"].map((header) => (
                      <th key={header} scope="col" className="px-2 py-1.5">
                        {header}
                      </th>
                    ))}
                    {["Ledger Balance", "Order Amount", "Credit Limit", "Outstanding Amount"].map((header) => (
                      <th key={header} scope="col" className="px-2 py-1.5 text-right">
                        {header}
                      </th>
                    ))}
                    <th scope="col" className="px-2 py-1.5 text-center">
                      Action
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={15} className="px-4 py-12 text-center">
                        <p className="text-sm font-semibold text-ink">Nothing is waiting</p>
                        <p className="text-xs text-ink-muted">No sales order is pending approval{applied.from || applied.to || applied.customerId || term ? " for these filters" : ""}.</p>
                      </td>
                    </tr>
                  ) : (
                    rows.map((row, index) => {
                      const checked = picked.has(row.id);
                      const failure = failures.get(row.id);
                      return (
                        <tr key={row.id} className={cn("border-b border-line align-middle last:border-b-0", checked ? "bg-accent-soft/50" : "hover:bg-canvas")}>
                          <td className="px-2 py-1">
                            <label className="flex size-8 cursor-pointer items-center justify-center">
                              <Checkbox tone="accent" aria-label={`Select ${row.number}`} checked={checked} disabled={busy} onChange={() => toggle(row.id)} />
                            </label>
                          </td>
                          <td className="px-2 py-1 text-ink-faint tabular-nums">{index + 1}</td>
                          <td className="px-2 py-1">
                            <span className="font-mono text-xs font-semibold whitespace-nowrap text-ink">{row.number}</span>
                            {failure && (
                              <span className="mt-0.5 flex max-w-56 items-start gap-1 text-xs text-danger">
                                <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                                <span className="line-clamp-2" title={failure}>
                                  {failure}
                                </span>
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-1 whitespace-nowrap">{formatDay(row.orderDate)}</td>
                          <td className="px-2 py-1">
                            <span className="line-clamp-2 min-w-36">{row.requestBy ?? ""}</span>
                          </td>
                          <td className="px-2 py-1">
                            <span className="line-clamp-2 min-w-36 text-ink-muted">{row.stage ?? "Single layer"}</span>
                            {row.review && (
                              <span className="line-clamp-1 max-w-48 text-xs text-accent-strong" title={row.review}>
                                Review: {row.review}
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-1 whitespace-nowrap">{row.requestDate ? formatDate(row.requestDate) : ""}</td>
                          <td className="px-2 py-1 whitespace-nowrap">{row.customerCode}</td>
                          <td className="px-2 py-1">
                            <span className="line-clamp-2 min-w-44">{row.customerName}</span>
                          </td>
                          <td className="px-2 py-1">{row.territory ?? ""}</td>
                          <td className={cn("px-2 py-1 text-right tabular-nums", row.ledgerBalance < 0 && "text-success")}>{formatAmount(row.ledgerBalance)}</td>
                          <td className="px-2 py-1 text-right font-medium text-ink tabular-nums">{formatAmount(row.salesTotal)}</td>
                          <td className="px-2 py-1 text-right tabular-nums">{formatAmount(row.creditLimit ?? 0)}</td>
                          <td className="px-2 py-1 text-right tabular-nums">{formatAmount(row.outstanding)}</td>
                          <td className="px-2 py-1 text-center">
                            <Button variant="ghost" size="icon" aria-label={`View ${row.number}`} title="View" onClick={() => setViewing(row)}>
                              <Eye />
                            </Button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
                {rows.length > 0 && (
                  <tfoot className="border-t border-line-strong bg-canvas font-medium text-ink">
                    <tr>
                      <td colSpan={11} className="px-2 py-1.5 text-right">
                        Total:
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{formatAmount(rows.reduce((sum, row) => sum + row.salesTotal, 0))}</td>
                      <td colSpan={3} />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        )}
      </Card>

      <Dialog
        open={spec !== null}
        title={spec?.title ?? ""}
        onClose={busy ? () => undefined : () => setActing(null)}
        onSubmit={run}
        footer={
          <>
            <Button onClick={() => setActing(null)} disabled={busy}>
              No
            </Button>
            <Button type="submit" variant={acting === "reject" ? "danger" : "primary"} loading={busy} disabled={!!spec?.note && !note.trim()}>
              Yes
            </Button>
          </>
        }
      >
        <p className="text-[13px] text-ink-muted">
          {selected.length === 1 ? (
            <>
              Order Code : <span className="font-mono text-xs font-semibold text-ink">{selected[0].number}</span>
            </>
          ) : (
            <>
              <span className="font-semibold text-ink tabular-nums">{selected.length}</span> orders selected.
            </>
          )}
        </p>
        {spec?.note && (
          <div className="mt-3">
            <TextAreaField label={spec.note.label} required hint={spec.note.hint} rows={3} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />
          </div>
        )}
      </Dialog>

      <OrderViewDialog row={viewing} onClose={() => setViewing(null)} />
    </PageContainer>
  );
}

/** Managerium's "View Sales Order" pop-up: the order's details, items, approval status and totals. */
function OrderViewDialog({ row, onClose }: { row: OrderApprovalRow | null; onClose: () => void }) {
  const toast = useToast();
  const order = useResource(row ? `order:${row.id}:${row.updatedAt}` : null, () => fetchOrder(row!.id));
  async function exportItems() {
    if (!order.data) return;
    try {
      await downloadOrderExcel(order.data.id, order.data.number);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }
  return (
    <Dialog
      open={row !== null}
      onClose={onClose}
      title="View Sales Order"
      size="2xl"
      footer={
        <Button onClick={onClose}>Close</Button>
      }
    >
      {order.error ? <ErrorState message={errorMessage(order.error)} onRetry={order.reload} /> : !order.data ? <LoadingState /> : <OrderSummary order={order.data} onExport={exportItems} />}
    </Dialog>
  );
}
