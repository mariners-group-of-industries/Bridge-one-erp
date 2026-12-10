"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Calendar,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  Circle,
  Clock,
  Columns3,
  Download,
  Gauge,
  GripVertical,
  History,
  Kanban,
  ListTodo,
  Loader2,
  OctagonAlert,
  Paperclip,
  Plus,
  RefreshCw,
  Repeat,
  Rows3,
  UserRound,
  Search,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/shadcn/avatar";
import { Badge } from "@/components/ui/shadcn/badge";
import { Button } from "@/components/ui/shadcn/button";
import { Card, CardContent } from "@/components/ui/shadcn/card";
import { Checkbox } from "@/components/ui/shadcn/checkbox";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/shadcn/command";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/shadcn/dialog";
import { Input } from "@/components/ui/shadcn/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/shadcn/popover";
import { Progress } from "@/components/ui/shadcn/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/shadcn/select";
import { Separator } from "@/components/ui/shadcn/separator";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/shadcn/sheet";
import { Slider } from "@/components/ui/shadcn/slider";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/shadcn/tabs";
import { Textarea } from "@/components/ui/shadcn/textarea";
import { useToast } from "@/components/ui/toast";
import { connectPaths } from "@/features/connect/paths";
import type {
  ConnectTaskRecord,
  RecurringType,
  TaskChecklistItem,
  TaskPriority,
  TaskStatus,
} from "@/lib/connect/tasks-db";
import { cn } from "@/lib/utils";
import { announceTasksChanged, useTasksLiveSync } from "./task-sync";

interface DirectoryMember {
  id: string;
  name: string;
  designation: string;
  department: string;
  employeeCode?: string;
}

type ViewTab = "list" | "board" | "calendar" | "team";
type ScopeFilter = "all" | "mine" | "created";

interface CurrentUserInfo {
  id: string;
  name: string;
  employeeId: string | null;
  isMaster?: boolean;
}

interface TaskActivityLog {
  id: string;
  actor_name: string;
  action_type: string;
  new_status: string | null;
  progress_percent: number | null;
  remarks: string | null;
  created_at: string;
}

function projectPillClass(project: string): string {
  const key = project.toLowerCase();
  if (key.includes("purchase")) return "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-900/60";
  if (key.includes("production")) return "bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/50 dark:text-violet-300 dark:border-violet-900/60";
  if (key.includes("inventory")) return "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-900/60";
  if (key.includes("sales")) return "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-900/60";
  if (key.includes("account")) return "bg-cyan-50 text-cyan-700 border-cyan-200 dark:bg-cyan-950/50 dark:text-cyan-300 dark:border-cyan-900/60";
  if (key.includes("hrm") || key.includes("hr")) return "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-900/60";
  return "bg-control text-ink-muted border-line";
}

/**
 * Board columns / list groups. Every open status has a home: a task the
 * supervisor sent back (REJECTED) waits in To Do with a "Returned" flag, and
 * BLOCKED gets its own lane so stuck work is never hidden.
 */
const STATUS_COLUMNS: Array<{ status: TaskStatus; label: string; dot: string; hint: string; also?: TaskStatus[] }> = [
  { status: "NOT_STARTED", label: "To Do", dot: "bg-slate-400", hint: "Not started or returned for rework", also: ["REJECTED"] },
  { status: "IN_PROGRESS", label: "In Progress", dot: "bg-blue-500", hint: "Being worked on" },
  { status: "BLOCKED", label: "Blocked", dot: "bg-rose-500", hint: "Waiting on someone else" },
  { status: "SUBMITTED_FOR_APPROVAL", label: "In Review", dot: "bg-amber-500", hint: "Waiting for supervisor check" },
  { status: "VERIFIED_COMPLETED", label: "Done", dot: "bg-emerald-500", hint: "Verified complete" },
];

/** The board column / list group a task sits in (REJECTED → To Do). */
function columnOf(status: TaskStatus): TaskStatus {
  return STATUS_COLUMNS.find((c) => c.status === status || c.also?.includes(status))?.status ?? "NOT_STARTED";
}

/** Progress that goes with a manual status change. */
function progressFor(target: TaskStatus, current: number): number {
  if (target === "VERIFIED_COMPLETED" || target === "SUBMITTED_FOR_APPROVAL") return 100;
  if (target === "NOT_STARTED") return 0;
  if (target === "BLOCKED") return current;
  return Math.min(Math.max(current, 25), 95);
}

const PRIORITY_STRIPE: Record<TaskPriority, string> = {
  CRITICAL: "before:bg-rose-500",
  HIGH: "before:bg-amber-500",
  MEDIUM: "before:bg-blue-500",
  LOW: "before:bg-slate-300 dark:before:bg-slate-600",
};

type PatchPayload = {
  status?: TaskStatus;
  progressPercent?: number;
  checklist?: TaskChecklistItem[];
  staffRemarks?: string;
};

const PRIORITY_BADGE: Record<TaskPriority, { label: string; variant: "destructive" | "warning" | "info" | "secondary" }> = {
  CRITICAL: { label: "Critical", variant: "destructive" },
  HIGH: { label: "High", variant: "warning" },
  MEDIUM: { label: "Medium", variant: "info" },
  LOW: { label: "Low", variant: "secondary" },
};

const STATUS_LABEL: Record<TaskStatus, string> = {
  NOT_STARTED: "To Do",
  IN_PROGRESS: "In Progress",
  BLOCKED: "Blocked",
  SUBMITTED_FOR_APPROVAL: "In Review",
  VERIFIED_COMPLETED: "Done",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
};

interface LoadedTaskData {
  tasks?: ConnectTaskRecord[];
  currentUser?: CurrentUserInfo;
  members?: DirectoryMember[];
  /** Team-wide Kanban WIP limits (from task settings). */
  wipLimits?: WipLimits;
  /** May reassign cards and edit WIP limits (supervisor). */
  canManageBoard?: boolean;
  error?: string;
}

/** Tasks the user may see + the member directory. Never throws. */
async function fetchTaskData(): Promise<LoadedTaskData> {
  try {
    const [tasksRes, dirRes] = await Promise.all([
      fetch("/api/connect/tasks", { cache: "no-store" }),
      fetch("/api/connect/directory?limit=500", { cache: "no-store" }),
    ]);
    const tasksJson = await tasksRes.json().catch(() => null);
    const dirJson = dirRes.ok ? await dirRes.json().catch(() => null) : null;
    const members: DirectoryMember[] | undefined = dirJson?.success && Array.isArray(dirJson.employees) ? dirJson.employees : undefined;
    if (!tasksRes.ok || !tasksJson?.success || !Array.isArray(tasksJson.tasks)) {
      return { members, error: tasksJson?.error || "Could not load tasks." };
    }
    return {
      tasks: tasksJson.tasks,
      currentUser: tasksJson.currentUser ?? undefined,
      members,
      wipLimits: parseWipLimits(tasksJson.settings?.kanban_wip_limits),
      canManageBoard: Boolean(tasksJson.canManageBoard),
    };
  } catch {
    return { error: "Could not reach the server." };
  }
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/** Soft tinted avatar per person (stable by name), so owners are easy to spot on the board. */
const AVATAR_TONES = [
  "bg-blue-500/10 text-blue-700 dark:text-blue-300",
  "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  "bg-rose-500/10 text-rose-700 dark:text-rose-300",
  "bg-cyan-500/10 text-cyan-700 dark:text-cyan-300",
  "bg-violet-500/10 text-violet-700 dark:text-violet-300",
  "bg-slate-500/10 text-slate-700 dark:text-slate-300",
] as const;

function avatarTone(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i += 1) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_TONES[h % AVATAR_TONES.length];
}

/** Progress bar colour follows the lane the task is in (blue, red, amber, green). */
function progressTone(status: TaskStatus): string {
  const lane = columnOf(status);
  return STATUS_COLUMNS.find((c) => c.status === lane)?.dot ?? "bg-blue-500";
}

function formatDueDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
}

type DueFilter = "ALL" | "OVERDUE" | "WEEK" | "BLOCKED";
type SortKey = "smart" | "due" | "priority" | "newest";

const PRIORITY_RANK: Record<TaskPriority, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };

/** Whole days from today to the due date (negative = late), by local calendar day. */
function daysUntil(iso: string): number | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const today = new Date();
  const a = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const b = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  return Math.round((b - a) / 86_400_000);
}

/** "3d late" / "Today" / "Tomorrow" / "2d left" / "12 Dec" — finished tasks just show the date. */
function dueInfo(task: ConnectTaskRecord): { label: string; tone: "late" | "soon" | "normal" } {
  const closed = task.status === "VERIFIED_COMPLETED" || task.status === "SUBMITTED_FOR_APPROVAL";
  const days = daysUntil(task.deadline);
  if (closed || days === null) return { label: formatDueDate(task.deadline), tone: "normal" };
  if (days < 0) return { label: `${-days}d late`, tone: "late" };
  if (days === 0) return { label: "Today", tone: "soon" };
  if (days === 1) return { label: "Tomorrow", tone: "soon" };
  if (days <= 3) return { label: `${days}d left`, tone: "soon" };
  return { label: formatDueDate(task.deadline), tone: "normal" };
}

const DUE_TONE: Record<"late" | "soon" | "normal", string> = {
  late: "font-medium text-danger",
  soon: "font-medium text-amber-700 dark:text-amber-300",
  normal: "text-ink-muted",
};

/** Smart = overdue first, then priority, then nearest due date. */
function sortTasks(list: ConnectTaskRecord[], key: SortKey): ConnectTaskRecord[] {
  const due = (t: ConnectTaskRecord) => new Date(t.deadline).getTime() || 0;
  const created = (t: ConnectTaskRecord) => new Date(t.createdAt).getTime() || 0;
  const out = [...list];
  if (key === "newest") return out.sort((a, b) => created(b) - created(a));
  if (key === "due") return out.sort((a, b) => due(a) - due(b));
  if (key === "priority") return out.sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || due(a) - due(b));
  return out.sort(
    (a, b) => Number(b.isOverdue) - Number(a.isOverdue) || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || due(a) - due(b)
  );
}

/** Coloured top edge per lane, matching its status dot. */
const LANE_ACCENT: Partial<Record<TaskStatus, string>> = {
  NOT_STARTED: "border-t-slate-400",
  IN_PROGRESS: "border-t-blue-500",
  BLOCKED: "border-t-rose-500",
  SUBMITTED_FOR_APPROVAL: "border-t-amber-500",
  VERIFIED_COMPLETED: "border-t-emerald-500",
};

/** Soft status tint for each lane's header, so lanes read apart at a glance. */
const LANE_HEAD_TINT: Partial<Record<TaskStatus, string>> = {
  NOT_STARTED: "bg-slate-500/[0.06]",
  IN_PROGRESS: "bg-blue-500/[0.06]",
  BLOCKED: "bg-rose-500/[0.06]",
  SUBMITTED_FOR_APPROVAL: "bg-amber-500/[0.07]",
  VERIFIED_COMPLETED: "bg-emerald-500/[0.06]",
};

/** Due date as a tinted pill: red when late, amber when close. */
const DUE_PILL: Record<"late" | "soon" | "normal", string> = {
  late: "bg-rose-500/10 text-rose-700 dark:text-rose-300",
  soon: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  normal: "bg-control text-ink-muted",
};

/** Slim scrollbars for the board, its lanes and the list (Firefox + Chromium). */
const THIN_SCROLL =
  "[scrollbar-width:thin] [scrollbar-color:var(--color-line-strong,#cbd5e1)_transparent] [&::-webkit-scrollbar]:size-2 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-300 dark:[&::-webkit-scrollbar-thumb]:bg-slate-600 [&::-webkit-scrollbar-track]:bg-transparent";

/** The Done lane shows this many cards until "Show all" is pressed, so the board stays light. */
const DONE_LANE_LIMIT = 15;

type BoardLayout = "lanes" | "people";
type WipLimits = Partial<Record<TaskStatus, number>>;

const LAYOUT_STORAGE_KEY = "connect.kanban.layout";
/** Shown until the team-wide limits load from the server. */
const DEFAULT_WIP_LIMITS: WipLimits = { IN_PROGRESS: 10, BLOCKED: 5 };

/** Server JSON -> WIP limits, keeping only positive whole numbers. */
function parseWipLimits(raw: unknown): WipLimits | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const out: WipLimits = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const n = Math.floor(Number(v));
    if (Number.isFinite(n) && n > 0) out[k as TaskStatus] = n;
  }
  return out;
}

/** Small form inside a lane's WIP popover. Empty or 0 = no limit. */
function WipLimitForm({ label, initial, onSave }: { label: string; initial?: number; onSave: (limit: number | null) => Promise<boolean> }) {
  const [value, setValue] = useState(initial ? String(initial) : "");
  const [saving, setSaving] = useState<"save" | "remove" | null>(null);
  async function run(kind: "save" | "remove", limit: number | null) {
    setSaving(kind);
    const ok = await onSave(limit);
    if (!ok) setSaving(null); // on success the popover closes
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const n = Number.parseInt(value, 10);
        void run("save", Number.isFinite(n) && n > 0 ? n : null);
      }}
      className="flex flex-col gap-2.5"
    >
      <div>
        <p className="text-sm font-semibold text-ink">WIP limit · {label}</p>
        <p className="mt-0.5 text-xs text-ink-muted">Applies to the whole team. The lane turns red when it holds more cards than this. Leave empty for no limit.</p>
      </div>
      <Input
        type="number"
        min={1}
        max={999}
        inputMode="numeric"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="No limit"
        aria-label={`WIP limit for ${label}`}
        className="h-8"
        autoFocus
      />
      <div className="flex justify-end gap-2">
        {initial ? (
          <Button type="button" size="sm" variant="ghost" disabled={saving !== null} onClick={() => void run("remove", null)}>
            {saving === "remove" && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
            Remove limit
          </Button>
        ) : null}
        <Button type="submit" size="sm" disabled={saving !== null}>
          {saving === "save" && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
          {saving === "save" ? "Saving…" : "Save"}
        </Button>
      </div>
    </form>
  );
}

export function TaskAllocationView({ mode = "allocation" }: { mode?: "allocation" | "kanban" } = {}) {
  const isKanbanMode = mode === "kanban";
  const searchParams = useSearchParams();
  const initialScopeParam = searchParams.get("scope");
  const initialTaskParam = searchParams.get("task");
  const laneParam = searchParams.get("lane");
  const toast = useToast();
  const [tasks, setTasks] = useState<ConnectTaskRecord[]>([]);
  const [members, setMembers] = useState<DirectoryMember[]>([]);
  const [currentUser, setCurrentUser] = useState<CurrentUserInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<ViewTab>(isKanbanMode ? "board" : "list");

  // Filters (initialized from URL so switching between Task Allocation and Kanban Flow keeps filters)
  const [scope, setScope] = useState<ScopeFilter>(
    initialScopeParam === "mine" || initialScopeParam === "created" ? initialScopeParam : "all"
  );
  const [search, setSearch] = useState(() => searchParams.get("search") ?? "");
  const [memberFilter, setMemberFilter] = useState<string>(() => searchParams.get("member") ?? "ALL");
  const [memberFilterOpen, setMemberFilterOpen] = useState(false);
  const [priorityFilter, setPriorityFilter] = useState<string>(() => searchParams.get("priority") ?? "ALL");
  const [dueFilter, setDueFilter] = useState<DueFilter>(() => {
    const v = searchParams.get("due");
    return v === "OVERDUE" || v === "WEEK" || v === "BLOCKED" ? v : "ALL";
  });
  const [sortKey, setSortKey] = useState<SortKey>(() => {
    const v = searchParams.get("sort");
    return v === "due" || v === "priority" || v === "newest" ? v : "smart";
  });
  const [showAllDone, setShowAllDone] = useState(false);
  /** The board's horizontal scroller, and whether there are lanes hidden to either side. */
  const boardRef = useRef<HTMLDivElement>(null);
  const [boardEdges, setBoardEdges] = useState({ left: false, right: false });
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);

  // Recently allocated tasks banner (links directly to Kanban Flow)
  const [lastAllocated, setLastAllocated] = useState<ConnectTaskRecord[]>([]);

  // Collapsed groups in List View
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  // Inline Quick-Add
  const [quickTitle, setQuickTitle] = useState("");
  const [quickAssigneeId, setQuickAssigneeId] = useState("");
  const [quickSaving, setQuickSaving] = useState(false);

  // Calendar month cursor
  const [calendarDate, setCalendarDate] = useState(() => new Date());

  // Allocate Task Modal
  const [allocateOpen, setAllocateOpen] = useState(false);
  const [selectedAssignees, setSelectedAssignees] = useState<DirectoryMember[]>([]);
  const [defaultDueDate, setDefaultDueDate] = useState<string | null>(null);

  // Team view multi-select
  const [teamPickedIds, setTeamPickedIds] = useState<string[]>([]);

  // Task Detail Sheet
  const [activeTaskId, setActiveTaskId] = useState<string | null>(() => (isKanbanMode ? null : initialTaskParam));
  const [dragTaskId, setDragTaskId] = useState<string | null>(null);
  const [dragOverStatus, setDragOverStatus] = useState<TaskStatus | null>(null);
  // Kanban layout (lanes vs. one swimlane per person) and per-lane WIP limits, remembered on this device.
  const [boardLayout, setBoardLayout] = useState<BoardLayout>("lanes");
  const [wipLimits, setWipLimits] = useState<WipLimits>(DEFAULT_WIP_LIMITS);
  const [wipEditing, setWipEditing] = useState<TaskStatus | null>(null);
  const [canManageBoard, setCanManageBoard] = useState(false);
  const [dragOverPerson, setDragOverPerson] = useState<string | null>(null);
  const [swimCollapsed, setSwimCollapsed] = useState<Record<string, boolean>>({});

  // Restore the saved layout after mount (localStorage is browser-only).
  useEffect(() => {
    const saved = window.localStorage.getItem(LAYOUT_STORAGE_KEY);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once after mount (no localStorage on the server)
    if (saved === "people" || saved === "lanes") setBoardLayout(saved);
  }, []);

  function changeBoardLayout(next: BoardLayout) {
    setBoardLayout(next);
    try {
      window.localStorage.setItem(LAYOUT_STORAGE_KEY, next);
    } catch {
      /* storage full / private mode — layout still changes for this visit */
    }
  }

  /** Saves one lane's limit for the whole team. Returns false (and keeps the popover open) on failure. */
  async function saveWipLimit(status: TaskStatus, limit: number | null): Promise<boolean> {
    const next = { ...wipLimits };
    if (limit) next[status] = limit;
    else delete next[status];
    try {
      const res = await fetch("/api/connect/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "UPDATE_WIP_LIMITS", limits: next }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        toast.error(json?.error || "Could not save the WIP limit.");
        return false;
      }
      setWipLimits(parseWipLimits(json.wipLimits) ?? next);
      announceTasksChanged();
      toast.success(limit ? `WIP limit for this lane set to ${limit} for the whole team.` : "WIP limit removed.");
      return true;
    } catch {
      toast.error("Could not reach the server. The WIP limit was not saved.");
      return false;
    }
  }

  /** Tasks with a save in flight (card shows a spinner, move buttons are locked). */
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const buildLinkedHref = useCallback(
    (targetPath: string, taskId?: string, lane?: TaskStatus) => {
      const qs = new URLSearchParams();
      if (dueFilter !== "ALL") qs.set("due", dueFilter);
      if (sortKey !== "smart") qs.set("sort", sortKey);
      if (lane) qs.set("lane", lane);
      if (scope !== "all") qs.set("scope", scope);
      if (search.trim()) qs.set("search", search.trim());
      if (memberFilter !== "ALL") qs.set("member", memberFilter);
      if (priorityFilter !== "ALL") qs.set("priority", priorityFilter);
      if (taskId) qs.set("task", taskId);
      const query = qs.toString();
      return query ? `${targetPath}?${query}` : targetPath;
    },
    [scope, search, memberFilter, priorityFilter, dueFilter, sortKey]
  );

  const applyLoaded = useCallback((data: LoadedTaskData) => {
    if (data.error) setLoadError(data.error);
    else {
      setTasks(data.tasks ?? []);
      setLoadError(null);
      setLastSyncedAt(new Date());
      if (data.currentUser) setCurrentUser(data.currentUser);
      if (data.wipLimits) setWipLimits(data.wipLimits);
      setCanManageBoard(Boolean(data.canManageBoard));
    }
    if (data.members) setMembers(data.members);
    setLoading(false);
  }, []);

  /** Reloads tasks + the member directory (Refresh, after creating tasks). */
  const loadData = useCallback(async () => applyLoaded(await fetchTaskData()), [applyLoaded]);

  useTasksLiveSync(loadData);

  useEffect(() => {
    let active = true;
    fetchTaskData().then((data) => {
      if (active) applyLoaded(data);
    });
    return () => {
      active = false;
    };
  }, [applyLoaded]);

  async function refresh() {
    setRefreshing(true);
    await loadData();
    setRefreshing(false);
  }

  // Merge directory members + any task assignees not in directory
  const allMembers = useMemo<DirectoryMember[]>(() => {
    const map = new Map<string, DirectoryMember>();
    for (const m of members) map.set(m.id, m);
    for (const t of tasks) {
      if (!map.has(t.assignedToId)) {
        map.set(t.assignedToId, {
          id: t.assignedToId,
          name: t.assignedToName,
          designation: t.assignedToDesignation,
          department: t.department,
        });
      }
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [members, tasks]);

  const activeTasks = useMemo(
    () => tasks.filter((t) => t.status !== "CANCELLED"),
    [tasks]
  );

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeTasks.filter((t) => {
      if (scope === "mine" && currentUser) {
        const isMine =
          t.assignedToId === currentUser.id ||
          (currentUser.employeeId && t.assignedToId === currentUser.employeeId) ||
          t.assignedToName.toLowerCase() === currentUser.name.toLowerCase();
        if (!isMine) return false;
      }
      if (scope === "created" && currentUser) {
        const byMe =
          t.assignedById === currentUser.id ||
          t.assignedByName.toLowerCase() === currentUser.name.toLowerCase();
        if (!byMe) return false;
      }
      if (memberFilter !== "ALL" && t.assignedToId !== memberFilter && t.assignedToName !== memberFilter) {
        return false;
      }
      if (priorityFilter !== "ALL" && t.priority !== priorityFilter) {
        return false;
      }
      if (dueFilter === "BLOCKED" && t.status !== "BLOCKED") return false;
      if (dueFilter === "OVERDUE" && !(t.isOverdue && t.status !== "VERIFIED_COMPLETED")) return false;
      if (dueFilter === "WEEK") {
        const d = daysUntil(t.deadline);
        if (t.status === "VERIFIED_COMPLETED" || d === null || d > 7) return false;
      }
      if (q) {
        const hit =
          t.title.toLowerCase().includes(q) ||
          t.taskCode.toLowerCase().includes(q) ||
          t.assignedToName.toLowerCase().includes(q) ||
          t.projectName.toLowerCase().includes(q) ||
          t.department.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [activeTasks, scope, currentUser, memberFilter, priorityFilter, dueFilter, search]);

  /** Counts for the quick filter chips (before the chip itself is applied). */
  const quickCounts = useMemo(() => {
    let overdue = 0;
    let week = 0;
    let blocked = 0;
    for (const t of activeTasks) {
      if (t.status === "VERIFIED_COMPLETED") continue;
      if (t.isOverdue) overdue += 1;
      const d = daysUntil(t.deadline);
      if (d !== null && d <= 7) week += 1;
      if (t.status === "BLOCKED") blocked += 1;
    }
    return { OVERDUE: overdue, WEEK: week, BLOCKED: blocked };
  }, [activeTasks]);

  const filtersActive =
    scope !== "all" || search.trim() !== "" || memberFilter !== "ALL" || priorityFilter !== "ALL" || dueFilter !== "ALL";

  function clearFilters() {
    setScope("all");
    setSearch("");
    setMemberFilter("ALL");
    setPriorityFilter("ALL");
    setDueFilter("ALL");
  }

  const kpis = useMemo(() => {
    const total = filteredTasks.length;
    const inProgress = filteredTasks.filter((t) => t.status === "IN_PROGRESS" || t.status === "SUBMITTED_FOR_APPROVAL").length;
    const done = filteredTasks.filter((t) => t.status === "VERIFIED_COMPLETED").length;
    const overdue = filteredTasks.filter((t) => t.isOverdue && t.status !== "VERIFIED_COMPLETED").length;
    const blocked = filteredTasks.filter((t) => t.status === "BLOCKED").length;
    const avgProgress =
      total > 0 ? Math.round(filteredTasks.reduce((sum, t) => sum + t.progressPercent, 0) / total) : 0;
    return { total, inProgress, done, overdue, blocked, avgProgress };
  }, [filteredTasks]);

  const activeTask = useMemo(
    () => tasks.find((t) => t.id === activeTaskId) ?? null,
    [tasks, activeTaskId]
  );

  function setPending(taskId: string, on: boolean) {
    setPendingIds((prev) => {
      const next = new Set(prev);
      if (on) next.add(taskId);
      else next.delete(taskId);
      return next;
    });
  }

  /**
   * Saves a staff update. The change shows at once (optimistic) and is rolled
   * back if the server refuses it. Returns whether it was saved.
   */
  async function patchTask(taskId: string, payload: PatchPayload): Promise<boolean> {
    const before = tasks.find((t) => t.id === taskId);
    if (before) {
      setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, ...payload } : t)));
    }
    setPending(taskId, true);
    try {
      const res = await fetch(`/api/connect/tasks/${taskId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mutationType: "STAFF_UPDATE", ...payload }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        if (before) setTasks((prev) => prev.map((t) => (t.id === taskId ? before : t)));
        toast.error(json?.error || "Could not update task.");
        return false;
      }
      const saved = json.task as ConnectTaskRecord;
      setTasks((prev) => prev.map((t) => (t.id === taskId ? saved : t)));
      announceTasksChanged();
      if (payload.status === "VERIFIED_COMPLETED" && saved.status === "SUBMITTED_FOR_APPROVAL") {
        toast.success("This task needs supervisor review, so it was sent to In Review.");
      }
      return true;
    } catch {
      if (before) setTasks((prev) => prev.map((t) => (t.id === taskId ? before : t)));
      toast.error("Could not reach the server. The change was not saved.");
      return false;
    } finally {
      setPending(taskId, false);
    }
  }

  async function deleteTask(taskId: string) {
    try {
      const res = await fetch(`/api/connect/tasks/${taskId}`, { method: "DELETE" });
      const json = await res.json();
      if (!res.ok || !json.success) {
        toast.error(json.error || "Could not delete task.");
        return;
      }
      setTasks((prev) => prev.filter((t) => t.id !== taskId));
      setActiveTaskId(null);
      announceTasksChanged();
      toast.success("Task deleted.");
    } catch {
      toast.error("Failed to delete task.");
    }
  }
  /** Quick-add assignee: the member picked, else the signed-in user's own employee record. Never a random member. */
  const quickAssignee =
    quickAssigneeId ||
    (currentUser?.employeeId && allMembers.some((m) => m.id === currentUser.employeeId) ? currentUser.employeeId : "");

  function openAllocateFor(initial: DirectoryMember[], dueDate?: string) {
    setSelectedAssignees(initial);
    setDefaultDueDate(dueDate ?? null);
    setAllocateOpen(true);
  }

  async function handleQuickAdd(e: React.FormEvent) {
    e.preventDefault();
    const title = quickTitle.trim();
    const member = allMembers.find((m) => m.id === quickAssignee);
    if (!title || !member) {
      toast.error("Enter a task title and pick who does it.");
      return;
    }
    setQuickSaving(true);
    try {
      const due = new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 10);
      const res = await fetch("/api/connect/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CREATE_TASK",
          title,
          priority: "MEDIUM",
          deadline: `${due}T18:00:00.000Z`,
          verificationRequired: false,
          assignees: [{ id: member.id, name: member.name, designation: member.designation, department: member.department }],
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        toast.error(json.error || "Could not allocate task.");
        return;
      }
      const createdList: ConnectTaskRecord[] = Array.isArray(json.tasks)
        ? json.tasks
        : json.task
          ? [json.task]
          : [];
      setQuickTitle("");
      if (createdList.length > 0 && !isKanbanMode) {
        setLastAllocated(createdList);
      }
      announceTasksChanged();
      toast.success(`Allocated to ${member.name} & added to Kanban Flow.`);
      void loadData();
    } catch {
      toast.error("Failed to create task.");
    } finally {
      setQuickSaving(false);
    }
  }

  function exportCsv() {
    const header = ["Task Code", "Title", "Project", "Allocated To", "Priority", "Due Date", "Progress %", "Status"];
    const escape = (v: string | number) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = filteredTasks.map((t) => [
      t.taskCode,
      t.title,
      t.projectName,
      t.assignedToName,
      t.priority,
      t.deadline.slice(0, 10),
      t.progressPercent,
      STATUS_LABEL[t.status] ?? t.status,
    ]);
    const csv = [header.map(escape).join(","), ...rows.map((r) => r.map(escape).join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `task-allocation-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const teamStats = useMemo(() => {
    const q = search.trim().toLowerCase();
    const isMaster = Boolean(currentUser?.isMaster);
    return allMembers
      .filter((m) => {
        if (!isMaster && currentUser) {
          const isSelf =
            m.id === currentUser.id ||
            (currentUser.employeeId ? m.id === currentUser.employeeId : false) ||
            m.name.toLowerCase() === currentUser.name.toLowerCase();
          if (!isSelf) return false;
        }
        if (!q) return true;
        return (
          m.name.toLowerCase().includes(q) ||
          m.department.toLowerCase().includes(q) ||
          m.designation.toLowerCase().includes(q)
        );
      })
      .map((member) => {
        const list = activeTasks.filter(
          (t) => t.assignedToId === member.id || t.assignedToName.toLowerCase() === member.name.toLowerCase()
        );
        const done = list.filter((t) => t.status === "VERIFIED_COMPLETED").length;
        const active = list.filter((t) => t.status !== "VERIFIED_COMPLETED").length;
        const avgProgress =
          list.length > 0 ? Math.round(list.reduce((s, t) => s + t.progressPercent, 0) / list.length) : 0;
        return { member, total: list.length, done, active, avgProgress };
      });
  }, [allMembers, activeTasks, search, currentUser]);

  const moveTaskTo = (task: ConnectTaskRecord, targetStatus: TaskStatus) => {
    if (pendingIds.has(task.id) || columnOf(task.status) === targetStatus) return;
    void patchTask(task.id, { status: targetStatus, progressPercent: progressFor(targetStatus, task.progressPercent) });
  };

  const columnTasks = (status: TaskStatus) =>
    sortTasks(
      filteredTasks.filter((t) => columnOf(t.status) === status),
      sortKey
    );

  // Arriving from a link (?task= or ?lane=): bring that card / lane into view once the board has loaded.
  useEffect(() => {
    if (loading || !isKanbanMode) return;
    const target = initialTaskParam ? `task-card-${initialTaskParam}` : laneParam ? `lane-${laneParam}` : null;
    if (!target) return;
    const t = window.setTimeout(() => {
      document.getElementById(target)?.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
    }, 120);
    return () => window.clearTimeout(t);
  }, [loading, isKanbanMode, initialTaskParam, laneParam]);

  /** Stage counts. On Task Allocation each stage opens that lane in Kanban Flow; on Kanban it scrolls to the lane. */
  function updateBoardEdges() {
    const el = boardRef.current;
    if (!el) return;
    const left = el.scrollLeft > 4;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setBoardEdges((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }

  function scrollBoard(direction: -1 | 1) {
    const el = boardRef.current;
    if (!el) return;
    el.scrollBy({ left: direction * Math.max(300, el.clientWidth * 0.8), behavior: "smooth" });
  }

  // Edge state follows the board's size (window resize, data loaded, filters).
  useEffect(() => {
    const el = boardRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => updateBoardEdges());
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
    // Re-observe when the board content element changes (layout toggle).
  }, [loading, boardLayout]);

  /** While dragging a card near the board's left/right edge, scroll the board that way. */
  function autoScrollWhileDragging(e: React.DragEvent<HTMLDivElement>) {
    const el = boardRef.current;
    if (!el || !dragTaskId) return;
    const rect = el.getBoundingClientRect();
    const zone = 90;
    if (e.clientX < rect.left + zone) el.scrollLeft -= 18;
    else if (e.clientX > rect.right - zone) el.scrollLeft += 18;
  }

  const flowStrip = (
    <nav aria-label="Flow stages" className="flex flex-wrap items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-2xs">
      {!isKanbanMode && <span className="mr-1 font-medium text-ink-muted">Kanban stages</span>}
      {STATUS_COLUMNS.map((stage, idx) => {
        const count = columnTasks(stage.status).length;
        const chip = (
          <>
            <span className={cn("size-2 rounded-full", stage.dot)} aria-hidden="true" />
            <span className="font-medium text-ink">{stage.label}</span>
            <span className="rounded-full bg-control px-1.5 text-[11px] font-semibold tabular-nums text-ink-muted">{count}</span>
          </>
        );
        const chipClass =
          "inline-flex h-7 items-center gap-1.5 rounded-md border border-line/70 bg-canvas px-2.5 transition-colors hover:border-blue-300 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20 dark:hover:border-blue-800 dark:hover:bg-blue-950/40";
        return (
          <span key={stage.status} className="flex items-center gap-1.5">
            {isKanbanMode ? (
              <button
                type="button"
                className={chipClass}
                onClick={() => document.getElementById(`lane-${stage.status}`)?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" })}
                aria-label={`Go to ${stage.label} (${count})`}
              >
                {chip}
              </button>
            ) : (
              <Link href={buildLinkedHref(connectPaths.kanbanFlow, undefined, stage.status)} className={chipClass} aria-label={`Open ${stage.label} in Kanban Flow (${count})`}>
                {chip}
              </Link>
            )}
            {idx < STATUS_COLUMNS.length - 1 && <ChevronRight className="size-3.5 shrink-0 text-ink-faint" aria-hidden="true" />}
          </span>
        );
      })}
      {isKanbanMode && (
        <span className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1 pl-2 text-xs text-ink-muted">
          <span>
            Total <strong className="font-semibold tabular-nums text-ink">{kpis.total}</strong>
          </span>
          <span>
            Overdue <strong className={cn("font-semibold tabular-nums", kpis.overdue > 0 ? "text-danger" : "text-ink")}>{kpis.overdue}</strong>
          </span>
          <span className="inline-flex items-center gap-1.5">
            Progress
            <span className="h-1.5 w-16 overflow-hidden rounded-full bg-control" aria-hidden="true">
              <span className="block h-full rounded-full bg-blue-500" style={{ width: `${kpis.avgProgress}%` }} />
            </span>
            <strong className="font-semibold tabular-nums text-ink">{kpis.avgProgress}%</strong>
          </span>
          <span role="group" aria-label="Board layout" className="inline-flex rounded-md border border-line bg-control p-0.5">
            {(
              [
                { value: "lanes", label: "Lanes", icon: Columns3 },
                { value: "people", label: "By person", icon: Rows3 },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                aria-pressed={boardLayout === opt.value}
                onClick={() => changeBoardLayout(opt.value)}
                className={cn(
                  "inline-flex h-6 items-center gap-1 rounded px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20",
                  boardLayout === opt.value ? "bg-surface text-ink shadow-2xs" : "text-ink-muted hover:text-ink"
                )}
              >
                <opt.icon className={cn("size-3.5", boardLayout === opt.value && "text-blue-600")} aria-hidden="true" />
                {opt.label}
              </button>
            ))}
          </span>
          <span className="hidden items-center gap-1 sm:inline-flex">
            <button
              type="button"
              onClick={() => scrollBoard(-1)}
              disabled={!boardEdges.left}
              aria-label="Scroll lanes left"
              className="inline-flex size-7 items-center justify-center rounded-md border border-line bg-canvas text-ink-muted transition-colors hover:bg-control hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20 disabled:opacity-40"
            >
              <ChevronLeft className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => scrollBoard(1)}
              disabled={!boardEdges.right}
              aria-label="Scroll lanes right"
              className="inline-flex size-7 items-center justify-center rounded-md border border-line bg-canvas text-ink-muted transition-colors hover:bg-control hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20 disabled:opacity-40"
            >
              <ChevronRight className="size-4" />
            </button>
          </span>
        </span>
      )}
    </nav>
  );

  /** Inline "add to To Do" form, shared by the List footer and the board's To Do lane. */
  const quickAddForm = (variant: "list" | "board") => (
    <form
      onSubmit={handleQuickAdd}
      className={cn(
        "flex gap-2",
        variant === "list"
          ? "flex-wrap items-center border-t border-line bg-canvas/60 px-4 py-2.5"
          : "flex-col rounded-lg border border-dashed border-line-strong bg-surface p-2"
      )}
    >
      <label htmlFor={`quick-add-${variant}`} className="sr-only">
        New task title
      </label>
      {variant === "list" && <Plus className="size-3.5 shrink-0 text-ink-faint" aria-hidden="true" />}
      <Input
        id={`quick-add-${variant}`}
        value={quickTitle}
        onChange={(e) => setQuickTitle(e.target.value)}
        placeholder={variant === "list" ? "Quick allocate: type a task title…" : "Add a task…"}
        className={cn("bg-canvas", variant === "list" ? "h-8 min-w-48 flex-1" : "h-8 text-xs")}
        autoComplete="off"
      />
      <div className={cn("flex items-center gap-2", variant === "board" && "w-full")}>
        <Select value={quickAssignee} onValueChange={setQuickAssigneeId}>
          <SelectTrigger aria-label="Assign to" className={cn("h-8 text-xs", variant === "list" ? "w-48" : "min-w-0 flex-1")}>
            <SelectValue placeholder="Assign to…" />
          </SelectTrigger>
          <SelectContent>
            {allMembers.map((m) => (
              <SelectItem key={m.id} value={m.id}>
                {m.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button type="submit" size="sm" variant="outline" className="h-8" disabled={quickSaving || !quickTitle.trim() || !quickAssignee}>
          {quickSaving ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <Plus className="size-3.5" aria-hidden="true" />}
          {quickSaving ? "Adding…" : "Add"}
        </Button>
      </div>
    </form>
  );

  /**
   * Moves a card to another person (supervisors only), then to the target stage if that differs.
   * Optimistic: the card jumps rows at once and snaps back if the server refuses.
   */
  async function reassignTask(task: ConnectTaskRecord, to: { id: string; name: string }, targetStatus: TaskStatus) {
    if (!canManageBoard) {
      toast.error("Only supervisors can reassign tasks. Move it within your own row, or ask your supervisor.");
      return;
    }
    if (pendingIds.has(task.id)) return;
    const revert = () => setTasks((prev) => prev.map((t) => (t.id === task.id ? task : t)));
    setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, assignedToId: to.id, assignedToName: to.name } : t)));
    setPending(task.id, true);
    let saved: ConnectTaskRecord | null = null;
    try {
      const res = await fetch(`/api/connect/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mutationType: "REASSIGN", assignedToId: to.id }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        revert();
        toast.error(json?.error || "Could not reassign the task.");
        return;
      }
      const updated = json.task as ConnectTaskRecord;
      saved = updated;
      setTasks((prev) => prev.map((t) => (t.id === task.id ? updated : t)));
      announceTasksChanged();
      toast.success(`${task.taskCode} reassigned to ${updated.assignedToName}.`);
    } catch {
      revert();
      toast.error("Could not reach the server. The task was not reassigned.");
      return;
    } finally {
      setPending(task.id, false);
    }
    if (saved && columnOf(saved.status) !== targetStatus) {
      void patchTask(saved.id, { status: targetStatus, progressPercent: progressFor(targetStatus, saved.progressPercent) });
    }
  }

  /**
   * Drag-and-drop handlers for anything that takes a card: a lane (status only), or a cell in a
   * person's swimlane (status + that person, which reassigns the card when it came from someone else).
   */
  const dropZoneProps = (status: TaskStatus, person?: { id: string; name: string }) => ({
    onDragOver: (e: React.DragEvent<HTMLElement>) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      if (dragOverStatus !== status) setDragOverStatus(status);
      const personKey = person?.id ?? null;
      if (dragOverPerson !== personKey) setDragOverPerson(personKey);
    },
    onDragLeave: (e: React.DragEvent<HTMLElement>) => {
      // Ignore leaving into a child element; only clear when the pointer leaves the zone.
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
        setDragOverStatus(null);
        setDragOverPerson(null);
      }
    },
    onDrop: (e: React.DragEvent<HTMLElement>) => {
      e.preventDefault();
      setDragOverStatus(null);
      setDragOverPerson(null);
      const id = e.dataTransfer.getData("text/plain") || dragTaskId;
      setDragTaskId(null);
      const dragged = id ? tasks.find((t) => t.id === id) : undefined;
      if (!dragged) return;
      const ownerKey = dragged.assignedToId || dragged.assignedToName;
      if (person && person.id !== ownerKey) void reassignTask(dragged, person, status);
      else moveTaskTo(dragged, status);
    },
  });

  /** Lane header: name, count against its WIP limit, share-of-total bar, WIP setting, and "+" on To Do. */
  const renderLaneHeader = (col: (typeof STATUS_COLUMNS)[number], count: number) => {
    const limit = wipLimits[col.status];
    const over = limit ? count - limit : 0;
    return (
      <header className={cn("relative flex items-center justify-between gap-2 border-b border-line bg-surface px-3 pt-2.5 pb-3", LANE_HEAD_TINT[col.status])}>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className={cn("size-2 rounded-full ring-2 ring-surface", col.dot)} aria-hidden="true" />
            <h2 className="text-sm font-semibold text-ink">{col.label}</h2>
            <span
              className={cn(
                "rounded-full border px-1.5 py-0.5 text-[11px] font-semibold tabular-nums",
                over > 0 ? "border-rose-300 bg-rose-500/10 text-rose-700 dark:border-rose-800 dark:text-rose-300" : "border-line bg-surface text-ink"
              )}
              title={limit ? `${count} of WIP limit ${limit}` : undefined}
            >
              {count}
              {limit ? <span className={cn("font-medium", over > 0 ? "opacity-70" : "text-ink-faint")}>/{limit}</span> : null}
            </span>
          </div>
          <p className={cn("mt-0.5 truncate text-[11px]", over > 0 ? "font-medium text-rose-700 dark:text-rose-300" : "text-ink-muted")}>
            {over > 0 ? `${over} over WIP limit — finish before starting more` : col.hint}
          </p>
        </div>
        {/* Share of all tasks sitting in this lane */}
        <span className="absolute inset-x-0 bottom-0 h-0.5" aria-hidden="true">
          <span
            className={cn("block h-full transition-[width] duration-500 motion-reduce:transition-none", over > 0 ? "bg-rose-500" : col.dot)}
            style={{ width: `${kpis.total > 0 ? Math.min(100, (count / kpis.total) * 100) : 0}%` }}
          />
        </span>
        <div className="flex shrink-0 items-center">
          {col.status !== "VERIFIED_COMPLETED" && canManageBoard && (
            <Popover open={wipEditing === col.status} onOpenChange={(o) => setWipEditing(o ? col.status : null)}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label={`Set WIP limit for ${col.label}`}
                  title={limit ? `WIP limit: ${limit}` : "Set a WIP limit"}
                  className={cn(
                    "inline-flex size-7 items-center justify-center rounded-md transition-colors hover:bg-control hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20",
                    over > 0 ? "text-rose-600 dark:text-rose-400" : limit ? "text-ink-muted" : "text-ink-faint"
                  )}
                >
                  <Gauge className="size-3.5" />
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-64 p-3">
                <WipLimitForm
                  label={col.label}
                  initial={limit}
                  onSave={async (next) => {
                    const ok = await saveWipLimit(col.status, next);
                    if (ok) setWipEditing(null);
                    return ok;
                  }}
                />
              </PopoverContent>
            </Popover>
          )}
          {col.status === "NOT_STARTED" && (
            <Button variant="ghost" size="icon-sm" onClick={() => openAllocateFor([])} aria-label="Allocate a detailed task" title="Allocate a detailed task">
              <Plus className="size-4" />
            </Button>
          )}
        </div>
      </header>
    );
  };

  /** Owner + collaborators as an overlapping avatar stack (owner first, up to 3, then "+N"). */
  const renderPeople = (task: ConnectTaskRecord, showOwnerName: boolean) => {
    const people = [
      { id: task.assignedToId, name: task.assignedToName },
      ...task.collaborators.filter((c) => c.id !== task.assignedToId),
    ];
    const shown = people.slice(0, 3);
    const extra = people.length - shown.length;
    const names = people.map((p) => p.name).join(", ");
    return (
      <div className="flex min-w-0 items-center gap-1.5" title={names}>
        {showOwnerName && <span className="truncate text-xs text-ink-muted">{task.assignedToName}</span>}
        <span className="sr-only">{people.length > 1 ? `Assigned to ${task.assignedToName}, with ${people.slice(1).map((p) => p.name).join(", ")}` : `Assigned to ${task.assignedToName}`}</span>
        <div className="flex shrink-0 -space-x-1.5" aria-hidden="true">
          {shown.map((p, i) => (
            <Avatar key={`${p.id}-${i}`} className="size-6 ring-2 ring-surface" style={{ zIndex: shown.length - i }}>
              <AvatarFallback className={cn("text-[10px] font-semibold", avatarTone(p.name))}>{initials(p.name)}</AvatarFallback>
            </Avatar>
          ))}
          {extra > 0 && (
            <span className="relative flex size-6 items-center justify-center rounded-full bg-control text-[10px] font-semibold tabular-nums text-ink-muted ring-2 ring-surface">
              +{extra}
            </span>
          )}
        </div>
      </div>
    );
  };

  /** One task card. Shared by the lane board and the by-person swimlanes. */
  const renderTaskCard = (task: ConnectTaskRecord, colIdx: number, opts: { showOwnerName: boolean }) => {
    const col = STATUS_COLUMNS[colIdx];
    const prevCol = colIdx > 0 ? STATUS_COLUMNS[colIdx - 1] : null;
    const nextCol = colIdx < STATUS_COLUMNS.length - 1 ? STATUS_COLUMNS[colIdx + 1] : null;
    const pri = PRIORITY_BADGE[task.priority] ?? PRIORITY_BADGE.MEDIUM;
    const pending = pendingIds.has(task.id);
    const doneChecks = task.checklist.filter((c) => c.done).length;
    const due = dueInfo(task);
    return (
      <article
        key={task.id}
        id={`task-card-${task.id}`}
        draggable={!pending}
        onDragStart={(e) => {
          e.dataTransfer.setData("text/plain", task.id);
          e.dataTransfer.effectAllowed = "move";
          setDragTaskId(task.id);
        }}
        onDragEnd={() => {
          setDragTaskId(null);
          setDragOverStatus(null);
          setDragOverPerson(null);
        }}
        onClick={() => setActiveTaskId(task.id)}
        aria-busy={pending || undefined}
        className={cn(
          "group relative flex shrink-0 cursor-pointer flex-col gap-2 overflow-hidden rounded-lg border border-line bg-surface py-2.5 pr-2.5 pl-3.5 shadow-2xs transition hover:-translate-y-px motion-reduce:transition-none motion-reduce:hover:translate-y-0",
          "before:absolute before:inset-y-0 before:left-0 before:w-1 hover:border-line-strong hover:shadow-xs",
          PRIORITY_STRIPE[task.priority] ?? PRIORITY_STRIPE.MEDIUM,
          col.status === "VERIFIED_COMPLETED" && "bg-surface/70 opacity-80 hover:opacity-100",
          initialTaskParam === task.id && "border-blue-400 ring-2 ring-blue-500/30 dark:border-blue-600",
          dragTaskId === task.id && "opacity-50",
          pending && "cursor-progress"
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="font-mono text-[11px] font-semibold text-ink-faint">{task.taskCode}</span>
            {task.status === "REJECTED" && (
              <Badge variant="destructive" className="text-[11px]">
                Returned
              </Badge>
            )}
            {task.isOverdue && col.status !== "VERIFIED_COMPLETED" && (
              <Badge variant="destructive" className="text-[11px]">
                Overdue
              </Badge>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {pending ? (
              <Loader2 className="size-3.5 animate-spin text-ink-muted" aria-label="Saving" />
            ) : (
              <GripVertical className="size-3.5 text-ink-faint opacity-0 transition-opacity group-hover:opacity-100" aria-hidden="true" />
            )}
            <Badge variant={pri.variant} className="text-[11px]">
              {pri.label}
            </Badge>
          </div>
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setActiveTaskId(task.id);
          }}
          className="rounded text-left text-sm font-semibold leading-snug text-ink line-clamp-2 hover:text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20 dark:hover:text-blue-300"
        >
          {task.title}
        </button>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className={cn("max-w-40 truncate rounded-full border px-1.5 text-[11px] font-medium", projectPillClass(task.projectName))}>
            {task.projectName}
          </span>
          {task.checklist.length > 0 && (
            <span className="inline-flex items-center gap-1 text-[11px] text-ink-muted">
              <ListTodo className="size-3" aria-hidden="true" />
              {doneChecks}/{task.checklist.length}
            </span>
          )}
        </div>

        {task.status === "BLOCKED" && task.blockerReason && (
          <p className="flex items-start gap-1.5 rounded-md bg-rose-50 px-2 py-1.5 text-[11px] text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
            <OctagonAlert className="mt-px size-3 shrink-0" aria-hidden="true" />
            <span className="line-clamp-2">{task.blockerReason}</span>
          </p>
        )}

        <div className="flex items-center gap-2">
          <Progress value={task.progressPercent} aria-label={`Progress ${task.progressPercent}%`} indicatorClassName={progressTone(task.status)} />
          <span className="w-8 text-right text-[11px] font-medium tabular-nums text-ink-muted">{task.progressPercent}%</span>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span
            className={cn("inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium tabular-nums", DUE_PILL[due.tone])}
            title={`Due ${formatDueDate(task.deadline)}`}
          >
            <Calendar className="size-3" aria-hidden="true" />
            {due.label}
          </span>
          {renderPeople(task, opts.showOwnerName)}
        </div>

        {/* Move controls: always visible on touch; on mouse devices they fade in on hover / keyboard focus */}
        <div
          className="flex items-center justify-between gap-2 border-t border-line/60 pt-2 transition-opacity motion-reduce:transition-none [@media(hover:hover)]:opacity-60 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100"
          onClick={(e) => e.stopPropagation()}
        >
          {prevCol ? (
            <button
              type="button"
              disabled={pending}
              onClick={() => moveTaskTo(task, prevCol.status)}
              aria-label={`Move back to ${prevCol.label}`}
              title={`Move back to ${prevCol.label}`}
              className="inline-flex size-7 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-control hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20 disabled:opacity-40"
            >
              <ChevronLeft className="size-4" />
            </button>
          ) : (
            <span />
          )}
          {nextCol ? (
            <button
              type="button"
              disabled={pending}
              onClick={() => moveTaskTo(task, nextCol.status)}
              className="inline-flex h-7 items-center gap-1 rounded-md bg-blue-50 px-2.5 text-xs font-medium text-blue-700 transition-colors hover:bg-blue-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20 disabled:opacity-40 dark:bg-blue-950/40 dark:text-blue-300 dark:hover:bg-blue-950/70"
            >
              {nextCol.label}
              <ChevronRight className="size-3.5" aria-hidden="true" />
            </button>
          ) : (
            <span className="inline-flex h-7 items-center gap-1 text-xs font-medium text-success">
              <CheckCircle2 className="size-3.5" aria-hidden="true" />
              Completed
            </span>
          )}
        </div>
      </article>
    );
  };

  /** Lane layout: one tall column per stage. */
  const laneBoard = (
    <div className="flex min-w-max items-start gap-3">
      {STATUS_COLUMNS.map((col, colIdx) => {
        const colTasks = columnTasks(col.status);
        const isDropTarget = dragOverStatus === col.status;
        const limit = wipLimits[col.status];
        const overLimit = !!limit && colTasks.length > limit;

        return (
          <section
            key={col.status}
            id={`lane-${col.status}`}
            aria-label={`${col.label} (${colTasks.length})`}
            {...dropZoneProps(col.status)}
            className={cn(
              "flex w-[85vw] max-w-[20rem] shrink-0 snap-start flex-col overflow-hidden rounded-xl border border-t-[3px] transition-colors sm:w-[18.5rem]",
              overLimit ? "border-t-rose-500" : LANE_ACCENT[col.status],
              isDropTarget
                ? "border-blue-400 bg-blue-50/70 ring-2 ring-blue-500/20 dark:border-blue-700 dark:bg-blue-950/30"
                : overLimit
                  ? "scroll-mx-6 border-rose-200 bg-rose-500/[0.03] dark:border-rose-900/60"
                  : laneParam === col.status
                    ? "scroll-mx-6 border-blue-300 bg-canvas/70 dark:border-blue-800"
                    : "scroll-mx-6 border-line bg-canvas/70"
            )}
          >
            {renderLaneHeader(col, colTasks.length)}

            <div className={cn("flex max-h-[calc(100dvh-17rem)] min-h-72 flex-col gap-2 overflow-y-auto overscroll-contain p-2.5", THIN_SCROLL)}>
              {col.status === "NOT_STARTED" && quickAddForm("board")}

              {/* Drop placeholder at the top of a non-empty lane while a card hovers over it */}
              {isDropTarget && colTasks.length > 0 && !colTasks.some((t) => t.id === dragTaskId) && (
                <div
                  className="flex h-12 shrink-0 items-center justify-center rounded-lg border-2 border-dashed border-blue-400 bg-blue-500/5 text-xs font-medium text-blue-700 dark:border-blue-700 dark:text-blue-300"
                  aria-hidden="true"
                >
                  Drop to move to {col.label}
                </div>
              )}

              {loading && [0, 1].map((i) => <div key={i} className="h-28 animate-pulse rounded-lg border border-line bg-surface" aria-hidden="true" />)}

              {!loading &&
                (col.status === "VERIFIED_COMPLETED" && !showAllDone ? colTasks.slice(0, DONE_LANE_LIMIT) : colTasks).map((task) =>
                  renderTaskCard(task, colIdx, { showOwnerName: true })
                )}

              {!loading && col.status === "VERIFIED_COMPLETED" && colTasks.length > DONE_LANE_LIMIT && (
                <button
                  type="button"
                  onClick={() => setShowAllDone((v) => !v)}
                  className="h-8 rounded-md text-xs font-medium text-ink-muted hover:bg-control hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20"
                >
                  {showAllDone ? "Show fewer" : `Show all ${colTasks.length} done`}
                </button>
              )}

              {!loading && colTasks.length === 0 && (
                <div
                  className={cn(
                    "flex flex-col items-center gap-1.5 rounded-lg border border-dashed py-8 text-center text-xs",
                    isDropTarget ? "border-blue-400 text-blue-700 dark:text-blue-300" : "border-line text-ink-faint"
                  )}
                >
                  <Circle className="size-5 opacity-60" aria-hidden="true" />
                  {isDropTarget ? `Drop to move to ${col.label}` : "No tasks here"}
                  {!isDropTarget && <span className="text-[11px]">Drag a card here</span>}
                </div>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );

  /** People on the board, busiest (most open work) first. */
  const swimlanePeople = useMemo(() => {
    const byPerson = new Map<string, { id: string; name: string; designation: string; tasks: ConnectTaskRecord[] }>();
    for (const t of filteredTasks) {
      const key = t.assignedToId || t.assignedToName;
      const row = byPerson.get(key) ?? { id: key, name: t.assignedToName || "Unassigned", designation: t.assignedToDesignation, tasks: [] };
      row.tasks.push(t);
      byPerson.set(key, row);
    }
    const open = (r: { tasks: ConnectTaskRecord[] }) => r.tasks.filter((t) => t.status !== "VERIFIED_COMPLETED").length;
    return [...byPerson.values()].sort((a, b) => open(b) - open(a) || a.name.localeCompare(b.name));
  }, [filteredTasks]);

  const SWIM_GRID = "grid grid-cols-[repeat(5,minmax(16rem,18.5rem))] gap-3";
  const SWIM_DONE_LIMIT = 3;

  /** Swimlane layout: one row per person, the five stages as columns. */
  const swimlaneBoard = (
    <div className="min-w-max">
      {/* Stage headers stay visible while scrolling down through people */}
      <div className={cn(SWIM_GRID, "sticky top-0 z-20 mb-3 bg-canvas pb-1")}>
        {STATUS_COLUMNS.map((col) => (
          <div
            key={col.status}
            id={`lane-${col.status}`}
            className={cn(
              "scroll-mx-6 overflow-hidden rounded-xl border border-line border-t-[3px] bg-surface shadow-2xs",
              wipLimits[col.status] && columnTasks(col.status).length > (wipLimits[col.status] ?? 0) ? "border-t-rose-500" : LANE_ACCENT[col.status]
            )}
          >
            {renderLaneHeader(col, columnTasks(col.status).length)}
          </div>
        ))}
      </div>

      {loading && <div className="h-40 animate-pulse rounded-xl border border-line bg-surface" aria-hidden="true" />}

      {!loading && swimlanePeople.length === 0 && (
        <div className="flex flex-col items-center gap-1.5 rounded-xl border border-dashed border-line py-12 text-center text-xs text-ink-faint">
          <Circle className="size-5 opacity-60" aria-hidden="true" />
          No tasks match these filters
        </div>
      )}

      <div className="flex flex-col gap-3">
        {!loading &&
          swimlanePeople.map((person) => {
            const isCollapsed = !!swimCollapsed[person.id];
            const openTasks = person.tasks.filter((t) => t.status !== "VERIFIED_COMPLETED");
            const overdue = openTasks.filter((t) => t.isOverdue).length;
            const avg = person.tasks.length ? Math.round(person.tasks.reduce((s, t) => s + t.progressPercent, 0) / person.tasks.length) : 0;
            return (
              <section key={person.id} aria-label={`${person.name}: ${openTasks.length} open`} className="rounded-xl border border-line bg-canvas/70">
                <button
                  type="button"
                  onClick={() => setSwimCollapsed((prev) => ({ ...prev, [person.id]: !prev[person.id] }))}
                  aria-expanded={!isCollapsed}
                  className="sticky left-0 flex w-fit max-w-[calc(100vw-3rem)] items-center gap-2.5 rounded-t-xl px-3 py-2 text-left transition-colors hover:bg-control/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20"
                >
                  <ChevronDown className={cn("size-4 shrink-0 text-ink-muted transition-transform motion-reduce:transition-none", isCollapsed && "-rotate-90")} aria-hidden="true" />
                  <Avatar className="size-7">
                    <AvatarFallback className={cn("text-[11px] font-semibold", avatarTone(person.name))}>{initials(person.name)}</AvatarFallback>
                  </Avatar>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-ink">{person.name}</span>
                    {person.designation && <span className="block truncate text-[11px] text-ink-muted">{person.designation}</span>}
                  </span>
                  <span className="ml-2 flex shrink-0 items-center gap-1.5 text-[11px]">
                    <span className="rounded-full border border-line bg-surface px-1.5 py-0.5 font-semibold tabular-nums text-ink">{openTasks.length} open</span>
                    {overdue > 0 && <span className="rounded-full bg-rose-500/10 px-1.5 py-0.5 font-semibold tabular-nums text-rose-700 dark:text-rose-300">{overdue} overdue</span>}
                  </span>
                  <span className="ml-2 hidden shrink-0 items-center gap-1.5 text-[11px] text-ink-muted sm:inline-flex">
                    <span className="h-1.5 w-16 overflow-hidden rounded-full bg-control" aria-hidden="true">
                      <span className="block h-full rounded-full bg-blue-500" style={{ width: `${avg}%` }} />
                    </span>
                    <span className="tabular-nums">{avg}%</span>
                  </span>
                </button>

                {!isCollapsed && (
                  <div className={cn(SWIM_GRID, "p-2.5 pt-1")}>
                    {STATUS_COLUMNS.map((col, colIdx) => {
                      const cellTasks = sortTasks(
                        person.tasks.filter((t) => columnOf(t.status) === col.status),
                        sortKey
                      );
                      const isDone = col.status === "VERIFIED_COMPLETED";
                      const shown = isDone && !showAllDone ? cellTasks.slice(0, SWIM_DONE_LIMIT) : cellTasks;
                      const isDropTarget = dragOverStatus === col.status && dragOverPerson === person.id;
                      const dragged = dragTaskId ? tasks.find((t) => t.id === dragTaskId) : undefined;
                      const isReassign = isDropTarget && !!dragged && (dragged.assignedToId || dragged.assignedToName) !== person.id;
                      return (
                        <div
                          key={col.status}
                          {...dropZoneProps(col.status, { id: person.id, name: person.name })}
                          aria-label={`${person.name} · ${col.label} (${cellTasks.length})`}
                          className={cn(
                            "flex min-h-16 flex-col gap-2 rounded-lg p-1 transition-colors",
                            isDropTarget
                              ? isReassign && !canManageBoard
                                ? "bg-rose-500/5 ring-2 ring-rose-500/20 ring-inset"
                                : "bg-blue-500/5 ring-2 ring-blue-500/20 ring-inset"
                              : "bg-transparent"
                          )}
                        >
                          {isReassign && (
                            <div
                              className={cn(
                                "flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg border-2 border-dashed px-2 text-center text-[11px] font-medium",
                                canManageBoard
                                  ? "border-blue-400 bg-blue-500/5 text-blue-700 dark:border-blue-700 dark:text-blue-300"
                                  : "border-rose-300 bg-rose-500/5 text-rose-700 dark:border-rose-800 dark:text-rose-300"
                              )}
                              aria-hidden="true"
                            >
                              <UserRound className="size-3.5 shrink-0" />
                              <span className="truncate">{canManageBoard ? `Reassign to ${person.name}` : "Only supervisors can reassign"}</span>
                            </div>
                          )}
                          {shown.map((task) => renderTaskCard(task, colIdx, { showOwnerName: false }))}
                          {isDone && cellTasks.length > SWIM_DONE_LIMIT && (
                            <button
                              type="button"
                              onClick={() => setShowAllDone((v) => !v)}
                              className="h-7 rounded-md text-xs font-medium text-ink-muted hover:bg-control hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20"
                            >
                              {showAllDone ? "Show fewer" : `+${cellTasks.length - SWIM_DONE_LIMIT} more done`}
                            </button>
                          )}
                          {cellTasks.length === 0 && !isReassign && (
                            <div
                              className={cn(
                                "flex flex-1 items-center justify-center rounded-lg border border-dashed text-[11px]",
                                isDropTarget ? "border-blue-400 text-blue-700 dark:text-blue-300" : "border-line/70 text-ink-faint"
                              )}
                            >
                              {isDropTarget ? `Drop to move to ${col.label}` : "—"}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
      </div>
    </div>
  );

  const kanbanFlowBoard = (
    <div className="relative">
      {/* Fades hint that more lanes are off-screen */}
      <div
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-y-0 left-0 z-30 w-10 bg-linear-to-r from-canvas to-transparent transition-opacity",
          boardEdges.left ? "opacity-100" : "opacity-0"
        )}
      />
      <div
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-y-0 right-0 z-30 w-10 bg-linear-to-l from-canvas to-transparent transition-opacity",
          boardEdges.right ? "opacity-100" : "opacity-0"
        )}
      />
      <div
        ref={boardRef}
        onScroll={updateBoardEdges}
        onDragOver={autoScrollWhileDragging}
        tabIndex={0}
        aria-label={boardLayout === "people" ? "Kanban by person — scroll sideways for more stages" : "Kanban lanes — scroll sideways for more"}
        className={cn(
          "-mx-4 overflow-x-auto scroll-px-4 px-4 pb-3 focus-visible:outline-none md:-mx-6 md:scroll-px-6 md:px-6",
          boardLayout === "people" ? "max-h-[calc(100dvh-14rem)] overflow-y-auto overscroll-contain" : "snap-x snap-mandatory sm:snap-none",
          THIN_SCROLL
        )}
      >
        {boardLayout === "people" ? swimlaneBoard : laneBoard}
      </div>
    </div>
  );

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 md:p-6">
      {/* Task Allocation ⇄ Kanban Flow: two views of the same tasks */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <nav aria-label="Task views" className="inline-flex rounded-lg border border-line bg-control p-0.5">
          {(
            [
              { href: connectPaths.tasks, label: "Task Allocation", icon: ListTodo, active: !isKanbanMode, count: filteredTasks.length },
              {
                href: connectPaths.kanbanFlow,
                label: "Kanban Flow",
                icon: Kanban,
                active: isKanbanMode,
                count: filteredTasks.filter((t) => t.status !== "VERIFIED_COMPLETED").length,
              },
            ] as const
          ).map((v) => (
            <Link
              key={v.href}
              href={buildLinkedHref(v.href)}
              aria-current={v.active ? "page" : undefined}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20",
                v.active ? "bg-surface text-ink shadow-2xs" : "text-ink-muted hover:text-ink"
              )}
            >
              <v.icon className={cn("size-3.5", v.active && "text-blue-600")} aria-hidden="true" />
              {v.label}
              {!loading && (
                <span className={cn("rounded-full px-1.5 text-[11px] font-semibold tabular-nums", v.active ? "bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300" : "bg-surface text-ink-muted")}>
                  {v.count}
                </span>
              )}
            </Link>
          ))}
        </nav>
        <span className="inline-flex items-center gap-1.5 text-xs text-ink-muted" title="Both views update together; other people's changes arrive within 30 seconds.">
          <span className="relative flex size-2" aria-hidden="true">
            {!loadError && <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-60 motion-reduce:hidden" />}
            <span className={cn("relative inline-flex size-2 rounded-full", loadError ? "bg-rose-500" : "bg-emerald-500")} />
          </span>
          {loadError ? "Offline" : "Live"}
          {lastSyncedAt && !loadError && (
            <span className="text-ink-faint">· synced {lastSyncedAt.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</span>
          )}
        </span>
      </div>

      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2.5 text-xl font-bold tracking-tight text-ink sm:text-2xl">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-blue-500/15 bg-blue-500/10 text-blue-600 dark:text-blue-400" aria-hidden="true">
              {isKanbanMode ? <Kanban className="size-4" /> : <ListTodo className="size-4" />}
            </span>
            {isKanbanMode ? "Kanban Flow" : "Task Allocation"}
          </h1>
          <p className="mt-0.5 text-sm text-ink-muted">
            {isKanbanMode
              ? "Drag a card, or use its arrows, to move work from To Do through Review to Done."
              : "Pick team members, allocate tasks and follow their progress live."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => void refresh()} disabled={refreshing || loading} aria-label="Refresh tasks">
            {refreshing ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <RefreshCw className="size-3.5" aria-hidden="true" />}
            Refresh
          </Button>
          {teamPickedIds.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => openAllocateFor(allMembers.filter((m) => teamPickedIds.includes(m.id)))}
            >
              <Users className="size-3.5" />
              Allocate to {teamPickedIds.length} Selected
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={exportCsv} disabled={filteredTasks.length === 0}>
            <Download className="size-3.5" />
            Export CSV
          </Button>
          <Button size="sm" onClick={() => openAllocateFor([])}>
            <Plus className="size-3.5" />
            Allocate Task
          </Button>
        </div>
      </div>

      {!isKanbanMode && lastAllocated.length > 0 && (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200"
        >
          <div className="flex min-w-0 items-center gap-2">
            <CheckCircle2 className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <span className="truncate">
              <strong>
                {lastAllocated.length === 1
                  ? `${lastAllocated[0].taskCode} · ${lastAllocated[0].title}`
                  : `${lastAllocated.length} tasks allocated`}
              </strong>{" "}
              — automatically synced to Kanban Flow (To Do).
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button size="sm" variant="outline" className="h-7 border-emerald-300 bg-surface text-xs dark:border-emerald-800" asChild>
              <Link href={buildLinkedHref(connectPaths.kanbanFlow, lastAllocated[0]?.id)}>
                <Kanban className="size-3.5" aria-hidden="true" />
                Open in Kanban Flow
                <ArrowRight className="size-3" aria-hidden="true" />
              </Link>
            </Button>
            <button
              type="button"
              onClick={() => setLastAllocated([])}
              aria-label="Dismiss notification"
              className="inline-flex size-6 items-center justify-center rounded-md text-emerald-700 hover:bg-emerald-100 dark:text-emerald-300 dark:hover:bg-emerald-900/50"
            >
              <X className="size-3.5" />
            </button>
          </div>
        </div>
      )}

      {loadError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
          <span className="inline-flex items-center gap-2">
            <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
            {loadError}
          </span>
          <Button size="sm" variant="outline" onClick={() => void refresh()} disabled={refreshing}>
            {refreshing && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
            Try again
          </Button>
        </div>
      )}

      {/* KPI strip (Kanban shows these compactly in the stage bar to leave room for the board) */}
      {!isKanbanMode && (
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card>
          <CardContent className="flex items-center justify-between pt-4">
            <div>
              <p className="text-[12px] font-medium text-ink-muted">Total Allocated</p>
              <p className="mt-1 text-2xl font-bold tabular-nums tracking-tight text-ink">{kpis.total}</p>
            </div>
            <div className="flex size-8 items-center justify-center rounded-md bg-control text-ink-muted">
              <ListTodo className="size-4" />
            </div>
          </CardContent>
          {kpis.total > 0 && (
            <div className="px-4 pb-4">
              <div className="flex h-1.5 overflow-hidden rounded-full bg-control" role="img" aria-label={STATUS_COLUMNS.map((c) => `${c.label} ${columnTasks(c.status).length}`).join(", ")}>
                {STATUS_COLUMNS.map((c) => {
                  const n = columnTasks(c.status).length;
                  return n > 0 ? <span key={c.status} className={cn("h-full", c.dot)} style={{ width: `${(n / kpis.total) * 100}%` }} title={`${c.label}: ${n}`} /> : null;
                })}
              </div>
            </div>
          )}
        </Card>

        <Card>
          <CardContent className="flex items-center justify-between pt-4">
            <div>
              <p className="text-[12px] font-medium text-ink-muted">In Progress</p>
              <p className="mt-1 text-2xl font-bold tabular-nums tracking-tight text-ink">{kpis.inProgress}</p>
              <p className={cn("mt-0.5 text-[12px]", kpis.blocked > 0 ? "font-medium text-danger" : "text-ink-faint")}>
                {kpis.blocked} blocked
              </p>
            </div>
            <div className="flex size-8 items-center justify-center rounded-md bg-accent-soft text-accent-strong dark:text-accent">
              <Clock className="size-4" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center justify-between">
              <p className="text-[12px] font-medium text-ink-muted">Overall Progress</p>
              <span className="text-xs font-semibold text-ink">{kpis.avgProgress}%</span>
            </div>
            <Progress value={kpis.avgProgress} className="mt-2.5" />
            <p className="mt-1.5 text-[12px] text-ink-faint">{kpis.done} completed</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-center justify-between pt-4">
            <div>
              <p className="text-[12px] font-medium text-ink-muted">Overdue</p>
              <p className={cn("mt-1 text-2xl font-bold tabular-nums tracking-tight", kpis.overdue > 0 ? "text-danger" : "text-ink")}>
                {kpis.overdue}
              </p>
            </div>
            <div
              className={cn(
                "flex size-8 items-center justify-center rounded-md",
                kpis.overdue > 0 ? "bg-rose-50 text-danger dark:bg-rose-950/50" : "bg-control text-ink-muted"
              )}
            >
              <AlertCircle className="size-4" />
            </div>
          </CardContent>
        </Card>
      </div>
      )}

      {flowStrip}

      {/* View Switcher & Filters */}
      <Tabs value={isKanbanMode ? "board" : view} onValueChange={(v) => setView(v as ViewTab)}>
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            {!isKanbanMode && (
              <TabsList>
                <TabsTrigger value="list">
                  <ListTodo />
                  List
                </TabsTrigger>
                <TabsTrigger value="calendar">
                  <CalendarDays />
                  Calendar
                </TabsTrigger>
                <TabsTrigger value="team">
                  <Users />
                  Team Progress
                </TabsTrigger>
              </TabsList>
            )}

            <div className="inline-flex h-8 items-center rounded-md border border-line bg-control p-0.5 text-[12px]">
              {(
                [
                  { id: "all", label: "All" },
                  { id: "mine", label: "Assigned to Me" },
                  { id: "created", label: "Allocated by Me" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setScope(opt.id)}
                  className={cn(
                    "rounded-sm px-2.5 py-1 font-medium transition-colors",
                    scope === opt.id ? "bg-surface text-ink shadow-2xs" : "text-ink-muted hover:text-ink"
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-52">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-ink-faint" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search tasks or people..."
                className="pl-8"
              />
            </div>

            {view !== "team" && view !== "calendar" && (
              <>
                {currentUser?.isMaster && (
                  <Popover open={memberFilterOpen} onOpenChange={setMemberFilterOpen}>
                  <PopoverTrigger asChild>
                    <Button variant="outline" size="default" className="w-44 justify-between font-normal">
                      <span className="truncate">
                        {memberFilter === "ALL"
                          ? "All Members"
                          : allMembers.find((m) => m.id === memberFilter)?.name ?? memberFilter}
                      </span>
                      <ChevronsUpDown className="size-3.5 text-ink-faint" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-56 p-0">
                    <Command>
                      <CommandInput placeholder="Filter member..." />
                      <CommandList>
                        <CommandEmpty>No member found.</CommandEmpty>
                        <CommandGroup>
                          <CommandItem
                            value="ALL"
                            onSelect={() => {
                              setMemberFilter("ALL");
                              setMemberFilterOpen(false);
                            }}
                          >
                            <Check className={cn("size-3.5", memberFilter === "ALL" ? "opacity-100" : "opacity-0")} />
                            All Members
                          </CommandItem>
                          {allMembers.map((m) => (
                            <CommandItem
                              key={m.id}
                              value={m.name}
                              onSelect={() => {
                                setMemberFilter(m.id);
                                setMemberFilterOpen(false);
                              }}
                            >
                              <Check className={cn("size-3.5", memberFilter === m.id ? "opacity-100" : "opacity-0")} />
                              <span className="truncate">{m.name}</span>
                            </CommandItem>
                          ))}
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
                )}

                <Select value={priorityFilter} onValueChange={setPriorityFilter}>
                  <SelectTrigger className="w-32">
                    <SelectValue placeholder="Priority" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All Priorities</SelectItem>
                    <SelectItem value="CRITICAL">Critical</SelectItem>
                    <SelectItem value="HIGH">High</SelectItem>
                    <SelectItem value="MEDIUM">Medium</SelectItem>
                    <SelectItem value="LOW">Low</SelectItem>
                  </SelectContent>
                </Select>
              </>
            )}
          </div>
        </div>

        {view !== "team" && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "OVERDUE", label: "Overdue", icon: AlertCircle, on: "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300" },
                { id: "WEEK", label: "Due in 7 days", icon: CalendarDays, on: "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300" },
                { id: "BLOCKED", label: "Blocked", icon: OctagonAlert, on: "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300" },
              ] as const
            ).map((chip) => {
              const active = dueFilter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setDueFilter(active ? "ALL" : chip.id)}
                  className={cn(
                    "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20",
                    active ? chip.on : "border-line bg-surface text-ink-muted hover:border-line-strong hover:text-ink"
                  )}
                >
                  <chip.icon className="size-3.5" aria-hidden="true" />
                  {chip.label}
                  <span className="tabular-nums opacity-80">{quickCounts[chip.id]}</span>
                </button>
              );
            })}
            {filtersActive && (
              <button
                type="button"
                onClick={clearFilters}
                className="inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-ink-muted hover:bg-control hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20"
              >
                <X className="size-3.5" aria-hidden="true" />
                Clear filters
              </button>
            )}
            {view !== "calendar" && (
              <div className="ml-auto flex items-center gap-1.5">
                <span className="text-xs text-ink-muted">Sort</span>
                <Select value={sortKey} onValueChange={(v) => setSortKey(v as SortKey)}>
                  <SelectTrigger aria-label="Sort tasks" className="h-7 w-36 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="smart">Most urgent</SelectItem>
                    <SelectItem value="due">Due date</SelectItem>
                    <SelectItem value="priority">Priority</SelectItem>
                    <SelectItem value="newest">Newest first</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
        )}

        {/* VIEW 1: LIST VIEW (Asana-inspired) */}
        <TabsContent value="list" className="mt-1">
          <Card>
            <div className={cn("max-h-[calc(100dvh-19rem)] min-h-64 overflow-auto overscroll-contain", THIN_SCROLL)}>
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 z-10 shadow-[0_1px_0_var(--color-line,#e2e8f0)]">
                  <tr className="border-b border-line bg-canvas text-[12px] font-medium text-ink-muted">
                    <th className="px-4 py-2.5">Task</th>
                    <th className="px-3 py-2.5">Allocated To</th>
                    <th className="px-3 py-2.5">Priority</th>
                    <th className="px-3 py-2.5">Due Date</th>
                    <th className="w-40 px-3 py-2.5">Progress</th>
                    <th className="w-36 px-4 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-ink-muted">
                        <span className="inline-flex items-center gap-2">
                          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                          Loading tasks…
                        </span>
                      </td>
                    </tr>
                  ) : filteredTasks.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-12 text-center text-ink-muted">
                        No tasks found. Click <strong>Allocate Task</strong> to assign work.
                      </td>
                    </tr>
                  ) : (
                    STATUS_COLUMNS.map((group) => {
                      const items = columnTasks(group.status);
                      if (items.length === 0) return null;
                      const isCollapsed = !!collapsed[group.status];
                      return (
                        <React.Fragment key={group.status}>
                          <tr className="border-b border-line bg-control/50">
                            <td colSpan={6} className="p-0 font-semibold text-ink">
                              <button
                                type="button"
                                aria-expanded={!isCollapsed}
                                onClick={() => setCollapsed((prev) => ({ ...prev, [group.status]: !prev[group.status] }))}
                                className="flex w-full items-center gap-2 px-4 py-2 text-left hover:bg-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500/20"
                              >
                                {isCollapsed ? (
                                  <ChevronRight className="size-3.5 text-ink-muted" />
                                ) : (
                                  <ChevronDown className="size-3.5 text-ink-muted" />
                                )}
                                <span className={cn("size-2 rounded-full", group.dot)} />
                                <span>{group.label}</span>
                                <span className="text-[12px] font-normal text-ink-faint">({items.length})</span>
                              </button>
                            </td>
                          </tr>
                          {!isCollapsed &&
                            items.map((task) => {
                              const pri = PRIORITY_BADGE[task.priority] ?? PRIORITY_BADGE.MEDIUM;
                              const doneChecks = task.checklist.filter((c) => c.done).length;
                              return (
                                <tr
                                  key={task.id}
                                  onClick={() => setActiveTaskId(task.id)}
                                  className="cursor-pointer border-b border-line transition-colors hover:bg-canvas"
                                >
                                  <td className="px-4 py-2.5">
                                    <div className="flex items-center gap-2">
                                      {task.status === "VERIFIED_COMPLETED" ? (
                                        <CheckCircle2 className="size-4 shrink-0 text-success" />
                                      ) : (
                                        <Circle className="size-4 shrink-0 text-ink-faint" />
                                      )}
                                      <div className="min-w-0">
                                        <p
                                          className={cn(
                                            "truncate font-medium text-ink",
                                            task.status === "VERIFIED_COMPLETED" && "line-through text-ink-muted"
                                          )}
                                        >
                                          {task.title}
                                        </p>
                                        <div className="flex items-center gap-1.5 text-[12px] text-ink-faint">
                                          <span className="font-mono font-semibold">{task.taskCode}</span>
                                          <span className={cn("rounded-full border px-1.5 py-0 text-[11px] font-medium", projectPillClass(task.projectName))}>
                                            {task.projectName}
                                          </span>
                                          {task.checklist.length > 0 && <span>· {doneChecks}/{task.checklist.length} subtasks</span>}
                                        </div>
                                      </div>
                                    </div>
                                  </td>
                                  <td className="px-3 py-2.5">
                                    <div className="flex items-center gap-2">
                                      <Avatar className="size-6">
                                        <AvatarFallback className={avatarTone(task.assignedToName)}>{initials(task.assignedToName)}</AvatarFallback>
                                      </Avatar>
                                      <span className="truncate text-ink">{task.assignedToName}</span>
                                    </div>
                                  </td>
                                  <td className="px-3 py-2.5">
                                    <Badge variant={pri.variant}>{pri.label}</Badge>
                                  </td>
                                  <td className="px-3 py-2.5">
                                    <span
                                      className={cn("inline-flex items-center gap-1 whitespace-nowrap", DUE_TONE[dueInfo(task).tone])}
                                      title={`Due ${formatDueDate(task.deadline)}`}
                                    >
                                      <Calendar className="size-3" aria-hidden="true" />
                                      {dueInfo(task).label}
                                    </span>
                                  </td>
                                  <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                                    <div className="flex items-center gap-2">
                                      <Progress
                                        value={task.progressPercent}
                                        indicatorClassName={progressTone(task.status)}
                                      />
                                      <span className="w-8 text-right text-[12px] font-medium text-ink-muted">
                                        {task.progressPercent}%
                                      </span>
                                    </div>
                                  </td>
                                  <td className="px-4 py-2.5" onClick={(e) => e.stopPropagation()}>
                                    <Select
                                      value={task.status}
                                      disabled={pendingIds.has(task.id)}
                                      onValueChange={(next) => moveTaskTo(task, next as TaskStatus)}
                                    >
                                      <SelectTrigger className="h-7 text-[12px]" aria-label={`Status of ${task.title}`}>
                                        {pendingIds.has(task.id) && <Loader2 className="size-3 animate-spin" aria-hidden="true" />}
                                        <SelectValue />
                                      </SelectTrigger>
                                      <SelectContent>
                                        {task.status === "REJECTED" && (
                                          <SelectItem value="REJECTED" disabled>
                                            Returned
                                          </SelectItem>
                                        )}
                                        {STATUS_COLUMNS.map((c) => (
                                          <SelectItem key={c.status} value={c.status}>
                                            {c.label}
                                          </SelectItem>
                                        ))}
                                      </SelectContent>
                                    </Select>
                                  </td>
                                </tr>
                              );
                            })}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            {/* Inline Quick-Add */}
            {quickAddForm("list")}
          </Card>
        </TabsContent>

        {/* VIEW 2: KANBAN FLOW (only on /connect/kanban-flow) */}
        {isKanbanMode && (
          <TabsContent value="board" className="mt-1">
            {kanbanFlowBoard}
          </TabsContent>
        )}

        {/* VIEW 3: CALENDAR DEADLINE VIEW */}
        <TabsContent value="calendar" className="mt-1">
          <TaskCalendarView
            monthCursor={calendarDate}
            onMonthChange={setCalendarDate}
            tasks={filteredTasks}
            onPickTask={setActiveTaskId}
            onAllocateDate={(isoDate) => openAllocateFor([], isoDate)}
          />
        </TabsContent>

        {/* VIEW 4: TEAM PROGRESS & SELECT-TO-ALLOCATE VIEW */}
        <TabsContent value="team" className="mt-1 flex flex-col gap-3">
          {currentUser?.isMaster && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-line bg-canvas p-2.5">
              <span className="mr-1 text-[12px] font-medium text-ink-muted">Allocate by Group:</span>
              {Array.from(
                allMembers.reduce((acc, m) => {
                  const dept = m.department || "General";
                  const list = acc.get(dept) ?? [];
                  list.push(m);
                  acc.set(dept, list);
                  return acc;
                }, new Map<string, DirectoryMember[]>())
              )
                .sort(([a], [b]) => a.localeCompare(b))
                .slice(0, 12)
                .map(([dept, deptMembers]) => (
                  <button
                    key={dept}
                    type="button"
                    onClick={() => openAllocateFor(deptMembers)}
                    className="inline-flex items-center gap-1 rounded-full border border-line-strong bg-surface px-2.5 py-1 text-[12px] font-medium text-ink hover:border-primary hover:text-primary transition-colors"
                  >
                    <Users className="size-3 text-ink-muted" />
                    <span>{dept}</span>
                    <span className="text-[11px] text-ink-faint">({deptMembers.length})</span>
                  </button>
                ))}
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {teamStats.map(({ member, total, done, active, avgProgress }) => {
              const checked = teamPickedIds.includes(member.id);
              return (
                <Card
                  key={member.id}
                  className={cn("transition-colors", checked && "border-primary ring-1 ring-primary/20")}
                >
                  <CardContent className="flex flex-col gap-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Checkbox
                          checked={checked}
                          onCheckedChange={(v) =>
                            setTeamPickedIds((prev) =>
                              v ? [...prev, member.id] : prev.filter((id) => id !== member.id)
                            )
                          }
                          aria-label={`Select ${member.name}`}
                        />
                        <Avatar className="size-8">
                          <AvatarFallback className={avatarTone(member.name)}>{initials(member.name)}</AvatarFallback>
                        </Avatar>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-ink">{member.name}</p>
                          <p className="truncate text-[12px] text-ink-muted">
                            {member.designation} · {member.department}
                          </p>
                        </div>
                      </div>
                      <Button size="sm" variant="outline" onClick={() => openAllocateFor([member])}>
                        <Plus className="size-3" />
                        Allocate
                      </Button>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center justify-between text-[12px]">
                        <span className="text-ink-muted">Completion Progress</span>
                        <span className="font-semibold text-ink">{avgProgress}%</span>
                      </div>
                      <Progress
                        value={avgProgress}
                        indicatorClassName={avgProgress === 100 && total > 0 ? "bg-success" : undefined}
                      />
                    </div>

                    <div className="flex items-center justify-between border-t border-line pt-2 text-[12px] text-ink-muted">
                      <span>Total: <strong className="text-ink">{total}</strong></span>
                      <span>Active: <strong className="text-ink">{active}</strong></span>
                      <span>Done: <strong className="text-success">{done}</strong></span>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </TabsContent>
      </Tabs>

      {/* ALLOCATE TASK MODAL (Multi-Select Assignee + Subtasks) */}
      <AllocateTaskDialog
        key={allocateOpen ? `open-${selectedAssignees.map((a) => a.id).join(",")}-${defaultDueDate ?? ""}` : "closed"}
        open={allocateOpen}
        onOpenChange={setAllocateOpen}
        members={allMembers}
        initialAssignees={selectedAssignees}
        initialDueDate={defaultDueDate}
        onCreated={(created) => {
          setTeamPickedIds([]);
          if (created.length > 0 && !isKanbanMode) {
            setLastAllocated(created);
          }
          announceTasksChanged();
          void loadData();
        }}
      />

      {/* TASK DETAIL & PROGRESS SHEET */}
      <TaskDetailSheet
        key={activeTask?.id ?? "none"}
        task={activeTask}
        onClose={() => setActiveTaskId(null)}
        onSave={patchTask}
        onDelete={deleteTask}
        otherViewHref={
          activeTask
            ? buildLinkedHref(isKanbanMode ? connectPaths.tasks : connectPaths.kanbanFlow, activeTask.id)
            : null
        }
        otherViewLabel={isKanbanMode ? "View in Task Allocation" : "View in Kanban Flow"}
      />
    </div>
  );
}

const SUBTASK_PRESETS = ["Data Collect", "Draft Prepare", "Review & Verify", "Final Submit"] as const;
const PROJECT_SPACES = [
  "General Operations",
  "Purchase",
  "Inventory",
  "Production",
  "Sales",
  "Accounts",
  "HRM",
] as const;

function AllocateTaskDialog({
  open,
  onOpenChange,
  members,
  initialAssignees,
  initialDueDate,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  members: DirectoryMember[];
  initialAssignees: DirectoryMember[];
  initialDueDate?: string | null;
  onCreated: (created: ConnectTaskRecord[]) => void;
}) {
  const toast = useToast();
  const [assignees, setAssignees] = useState<DirectoryMember[]>(initialAssignees);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [groupPickerOpen, setGroupPickerOpen] = useState(false);
  const [allocationMode, setAllocationMode] = useState<"INDIVIDUAL" | "GROUP">("INDIVIDUAL");
  const [groupName, setGroupName] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<TaskPriority>("HIGH");
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [deadline, setDeadline] = useState(
    () => initialDueDate || new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 10)
  );
  const [verificationRequired, setVerificationRequired] = useState(false);
  const [subtaskText, setSubtaskText] = useState("");
  const [checklist, setChecklist] = useState<TaskChecklistItem[]>([]);
  const [showMore, setShowMore] = useState(false);
  const [projectName, setProjectName] = useState("General Operations");
  const [recurringType, setRecurringType] = useState<RecurringType>("ONE_TIME");
  const [collaborators, setCollaborators] = useState<DirectoryMember[]>([]);
  const [collabPickerOpen, setCollabPickerOpen] = useState(false);
  const [attachment, setAttachment] = useState<{ name: string; url: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  function toggleMember(member: DirectoryMember) {
    setAssignees((prev) =>
      prev.some((m) => m.id === member.id) ? prev.filter((m) => m.id !== member.id) : [...prev, member]
    );
  }

  const departmentGroups = useMemo(() => {
    const map = new Map<string, DirectoryMember[]>();
    for (const m of members) {
      const dept = m.department || "General";
      const list = map.get(dept) ?? [];
      list.push(m);
      map.set(dept, list);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [members]);

  function selectDepartmentGroup(dept: string, deptMembers: DirectoryMember[]) {
    setAssignees((prev) => {
      const existing = new Set(prev.map((m) => m.id));
      const merged = [...prev];
      for (const m of deptMembers) {
        if (!existing.has(m.id)) merged.push(m);
      }
      return merged;
    });
    if (!groupName) setGroupName(dept);
    setGroupPickerOpen(false);
  }

  function toggleCollaborator(member: DirectoryMember) {
    setCollaborators((prev) =>
      prev.some((m) => m.id === member.id) ? prev.filter((m) => m.id !== member.id) : [...prev, member]
    );
  }

  function addSubtask(value?: string) {
    const text = (value ?? subtaskText).trim();
    if (!text) return;
    setChecklist((prev) => [...prev, { id: crypto.randomUUID(), text, done: false }]);
    if (!value) setSubtaskText("");
  }

  function handleSubtaskPaste(e: React.ClipboardEvent<HTMLInputElement>) {
    const raw = e.clipboardData.getData("text");
    if (!raw.includes("\n")) return;
    e.preventDefault();
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.replace(/^[-*•\d.)\s]+/, "").trim())
      .filter(Boolean);
    if (lines.length === 0) return;
    setChecklist((prev) => [...prev, ...lines.map((text) => ({ id: crypto.randomUUID(), text, done: false }))]);
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/connect/upload", { method: "POST", body: form });
      const json = await res.json();
      const uploaded = json.attachments?.[0] ?? json.files?.[0];
      if (!res.ok || !json.success || !uploaded?.url) {
        toast.error(json.error || "File upload failed.");
        return;
      }
      setAttachment({ name: uploaded.name || file.name, url: uploaded.url });
    } catch {
      toast.error("Failed to upload attachment.");
    } finally {
      setUploading(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      toast.error("Please enter a task title.");
      return;
    }
    if (assignees.length === 0) {
      toast.error("Please select at least one person to allocate this task.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/connect/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CREATE_TASK",
          title: title.trim(),
          description: description.trim(),
          projectName,
          priority,
          startDate: `${startDate}T09:00:00.000Z`,
          deadline: `${deadline}T18:00:00.000Z`,
          recurringType,
          verificationRequired,
          checklist,
          allocationMode: assignees.length > 1 ? allocationMode : "INDIVIDUAL",
          groupName: groupName.trim() || undefined,
          collaborators: collaborators.map((c) => ({
            id: c.id,
            name: c.name,
            department: c.department,
          })),
          attachmentName: attachment?.name ?? null,
          attachmentUrl: attachment?.url ?? null,
          assignees: assignees.map((a) => ({
            id: a.id,
            name: a.name,
            designation: a.designation,
            department: a.department,
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        toast.error(json.error || "Failed to allocate task.");
        return;
      }
      const createdList: ConnectTaskRecord[] = Array.isArray(json.tasks)
        ? json.tasks
        : json.task
          ? [json.task]
          : [];
      toast.success(
        `Task allocated to ${assignees.length} member${assignees.length > 1 ? "s" : ""} & synced to Kanban Flow.`
      );
      setTitle("");
      setDescription("");
      setChecklist([]);
      setCollaborators([]);
      setAttachment(null);
      onOpenChange(false);
      onCreated(createdList);
    } catch {
      toast.error("Network error while allocating task.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Allocate Task</DialogTitle>
          <DialogDescription>Select one or more team members and define the task deliverables.</DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="flex flex-col gap-3.5">
          {/* Multi-Select Assignee + Group Picker */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-ink">Allocate To</label>
              <Popover open={groupPickerOpen} onOpenChange={setGroupPickerOpen}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 text-[12px] font-medium text-primary hover:underline"
                  >
                    <Users className="size-3" />
                    Select by Department / Group
                  </button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-60 p-0">
                  <Command>
                    <CommandInput placeholder="Search department..." />
                    <CommandList>
                      <CommandEmpty>No department found.</CommandEmpty>
                      <CommandGroup>
                        {departmentGroups.map(([dept, list]) => (
                          <CommandItem key={dept} value={dept} onSelect={() => selectDepartmentGroup(dept, list)}>
                            <Users className="size-3.5 text-ink-muted" />
                            <span className="flex-1 truncate">{dept}</span>
                            <span className="text-[11px] text-ink-faint">{list.length}</span>
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </div>
            <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
              <PopoverTrigger asChild>
                <Button variant="outline" className="w-full justify-between font-normal">
                  <span className="truncate text-ink-muted">
                    {assignees.length === 0
                      ? "Select employees..."
                      : `${assignees.length} member${assignees.length > 1 ? "s" : ""} selected`}
                  </span>
                  <ChevronsUpDown className="size-3.5 text-ink-faint" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0">
                <Command>
                  <CommandInput placeholder="Search name or department..." />
                  <CommandList>
                    <CommandEmpty>No matching employee.</CommandEmpty>
                    <CommandGroup>
                      {members.map((m) => {
                        const selected = assignees.some((a) => a.id === m.id);
                        return (
                          <CommandItem key={m.id} value={`${m.name} ${m.department}`} onSelect={() => toggleMember(m)}>
                            <Check className={cn("size-3.5 text-primary", selected ? "opacity-100" : "opacity-0")} />
                            <div className="flex flex-col min-w-0">
                              <span className="truncate font-medium text-ink">{m.name}</span>
                              <span className="truncate text-[11px] text-ink-faint">
                                {m.designation} · {m.department}
                              </span>
                            </div>
                          </CommandItem>
                        );
                      })}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
            {assignees.length > 0 && (
              <div className="flex flex-col gap-2 pt-0.5">
                <div className="flex max-h-20 flex-wrap gap-1.5 overflow-y-auto">
                  {assignees.map((a) => (
                    <Badge key={a.id} variant="info" className="pr-1">
                      {a.name}
                      <button
                        type="button"
                        onClick={() => toggleMember(a)}
                        className="rounded-full p-0.5 hover:bg-primary/15"
                        aria-label={`Remove ${a.name}`}
                      >
                        <X className="size-2.5" />
                      </button>
                    </Badge>
                  ))}
                </div>
                {assignees.length > 1 && (
                  <div className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-canvas px-2.5 py-1.5 text-[12px]">
                    <span className="font-medium text-ink-muted">Mode:</span>
                    <button
                      type="button"
                      onClick={() => setAllocationMode("INDIVIDUAL")}
                      className={cn(
                        "rounded px-2 py-0.5 font-medium transition-colors",
                        allocationMode === "INDIVIDUAL" ? "bg-surface text-ink shadow-2xs" : "text-ink-muted hover:text-ink"
                      )}
                    >
                      Individual ({assignees.length} tasks)
                    </button>
                    <button
                      type="button"
                      onClick={() => setAllocationMode("GROUP")}
                      className={cn(
                        "rounded px-2 py-0.5 font-medium transition-colors",
                        allocationMode === "GROUP" ? "bg-surface text-ink shadow-2xs" : "text-ink-muted hover:text-ink"
                      )}
                    >
                      Shared Group (1 task)
                    </button>
                    {allocationMode === "GROUP" && (
                      <Input
                        value={groupName}
                        onChange={(e) => setGroupName(e.target.value)}
                        placeholder="Group label (e.g. Purchase Team)"
                        className="h-6 flex-1 min-w-36 text-[12px]"
                      />
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-ink">Task Title</label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Monthly supplier reconciliation" />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-medium text-ink">Priority</label>
              <Select value={priority} onValueChange={(v) => setPriority(v as TaskPriority)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="CRITICAL">Critical</SelectItem>
                  <SelectItem value="HIGH">High</SelectItem>
                  <SelectItem value="MEDIUM">Medium</SelectItem>
                  <SelectItem value="LOW">Low</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-medium text-ink">Due Date</label>
              <Input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-ink">Notes (optional)</label>
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Brief instructions or deliverable expectations..."
              rows={2}
            />
          </div>

          {/* Custom Subtasks / Checklist + Quick Presets + Multi-line Paste */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-ink">Subtasks (auto-tracks progress %)</label>
              {checklist.length > 0 && (
                <span className="text-[11px] text-ink-faint">{checklist.length} items</span>
              )}
            </div>
            <div className="flex flex-wrap gap-1">
              {SUBTASK_PRESETS.map((preset) => {
                const exists = checklist.some((c) => c.text.toLowerCase() === preset.toLowerCase());
                return (
                  <button
                    key={preset}
                    type="button"
                    disabled={exists}
                    onClick={() => addSubtask(preset)}
                    className={cn(
                      "rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors",
                      exists
                        ? "border-line bg-control text-ink-faint opacity-60 cursor-default"
                        : "border-line-strong bg-surface text-ink-muted hover:border-primary hover:text-primary"
                    )}
                  >
                    + {preset}
                  </button>
                );
              })}
            </div>
            <div className="flex gap-2">
              <Input
                value={subtaskText}
                onChange={(e) => setSubtaskText(e.target.value)}
                onPaste={handleSubtaskPaste}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addSubtask();
                  }
                }}
                placeholder="Type subtask & press Enter (or paste multiple lines)..."
              />
              <Button type="button" variant="outline" onClick={() => addSubtask()}>
                Add
              </Button>
            </div>
            {checklist.length > 0 && (
              <div className="mt-1 flex max-h-36 flex-col gap-1 overflow-y-auto rounded-md border border-line bg-canvas p-2">
                {checklist.map((item, idx) => (
                  <div key={item.id} className="flex items-center gap-2 text-xs text-ink">
                    <span className="w-4 text-[11px] text-ink-faint">{idx + 1}.</span>
                    <input
                      value={item.text}
                      onChange={(e) =>
                        setChecklist((prev) =>
                          prev.map((c) => (c.id === item.id ? { ...c, text: e.target.value } : c))
                        )
                      }
                      className="flex-1 bg-transparent text-xs text-ink outline-none focus:underline"
                    />
                    <button
                      type="button"
                      onClick={() => setChecklist((prev) => prev.filter((c) => c.id !== item.id))}
                      className="text-ink-faint hover:text-danger"
                      aria-label="Remove subtask"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Collapsible More Options (Project, Repeat, Start Date, Collaborators, Attachment) */}
          <div className="rounded-md border border-line bg-canvas/60 px-3 py-2">
            <button
              type="button"
              onClick={() => setShowMore((v) => !v)}
              className="flex w-full items-center justify-between text-xs font-medium text-ink-muted hover:text-ink"
            >
              <span>More options (Project, Repeat, CC, File)</span>
              {showMore ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
            </button>

            {showMore && (
              <div className="mt-3 flex flex-col gap-3 border-t border-line pt-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <label className="text-[12px] font-medium text-ink-muted">Project / Space</label>
                    <Select value={projectName} onValueChange={setProjectName}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {PROJECT_SPACES.map((p) => (
                          <SelectItem key={p} value={p}>
                            {p}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className="text-[12px] font-medium text-ink-muted">Repeat</label>
                    <Select value={recurringType} onValueChange={(v) => setRecurringType(v as RecurringType)}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ONE_TIME">One-time</SelectItem>
                        <SelectItem value="DAILY">Daily</SelectItem>
                        <SelectItem value="WEEKLY">Weekly</SelectItem>
                        <SelectItem value="MONTHLY">Monthly</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <label className="text-[12px] font-medium text-ink-muted">Start Date</label>
                    <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className="text-[12px] font-medium text-ink-muted">Collaborators (CC)</label>
                    <Popover open={collabPickerOpen} onOpenChange={setCollabPickerOpen}>
                      <PopoverTrigger asChild>
                        <Button variant="outline" className="w-full justify-between font-normal">
                          <span className="truncate text-ink-muted">
                            {collaborators.length === 0 ? "None" : `${collaborators.length} selected`}
                          </span>
                          <ChevronsUpDown className="size-3.5 text-ink-faint" />
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-60 p-0">
                        <Command>
                          <CommandInput placeholder="Search CC..." />
                          <CommandList>
                            <CommandEmpty>No match.</CommandEmpty>
                            <CommandGroup>
                              {members.map((m) => {
                                const selected = collaborators.some((c) => c.id === m.id);
                                return (
                                  <CommandItem key={m.id} value={m.name} onSelect={() => toggleCollaborator(m)}>
                                    <Check className={cn("size-3.5 text-primary", selected ? "opacity-100" : "opacity-0")} />
                                    <span className="truncate">{m.name}</span>
                                  </CommandItem>
                                );
                              })}
                            </CommandGroup>
                          </CommandList>
                        </Command>
                      </PopoverContent>
                    </Popover>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-line-strong bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-control">
                    <Paperclip className="size-3.5 text-ink-muted" />
                    {uploading && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
                    <span>{uploading ? "Uploading…" : attachment ? attachment.name : "Attach File"}</span>
                    <input type="file" className="hidden" onChange={(e) => void handleFileUpload(e)} disabled={uploading} />
                  </label>
                  {attachment && (
                    <button
                      type="button"
                      onClick={() => setAttachment(null)}
                      className="text-xs text-ink-muted hover:text-danger"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          <label className="flex items-center gap-2 text-xs text-ink-muted cursor-pointer">
            <Checkbox checked={verificationRequired} onCheckedChange={(v) => setVerificationRequired(!!v)} />
            Require supervisor review before marking Done
          </label>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting || uploading}>
              {submitting && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
              {submitting ? "Allocating…" : "Allocate Task"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function TaskDetailSheet({
  task,
  onClose,
  onSave,
  onDelete,
  otherViewHref,
  otherViewLabel,
}: {
  task: ConnectTaskRecord | null;
  onClose: () => void;
  onSave: (taskId: string, payload: PatchPayload) => Promise<boolean>;
  onDelete: (taskId: string) => Promise<void>;
  otherViewHref?: string | null;
  otherViewLabel?: string;
}) {
  const [progress, setProgress] = useState(task?.progressPercent ?? 0);
  const [status, setStatus] = useState<TaskStatus>(task?.status ?? "NOT_STARTED");
  const [remarks, setRemarks] = useState(task?.staffRemarks ?? "");
  const [checklist, setChecklist] = useState<TaskChecklistItem[]>(task?.checklist ?? []);
  const [newItem, setNewItem] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [logs, setLogs] = useState<TaskActivityLog[]>([]);

  useEffect(() => {
    if (!task) return;
    let active = true;
    fetch(`/api/connect/tasks/${task.id}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((json) => {
        if (active && json?.success && Array.isArray(json.logs)) {
          setLogs(json.logs);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [task]);

  if (!task) return null;
  const pri = PRIORITY_BADGE[task.priority] ?? PRIORITY_BADGE.MEDIUM;

  async function toggleCheck(itemId: string) {
    if (!task) return;
    const next = checklist.map((c) => (c.id === itemId ? { ...c, done: !c.done } : c));
    setChecklist(next);
    const pct = next.length > 0 ? Math.round((next.filter((c) => c.done).length / next.length) * 100) : progress;
    setProgress(pct);
    const nextStatus: TaskStatus =
      pct === 100 ? (task.verificationRequired ? "SUBMITTED_FOR_APPROVAL" : "VERIFIED_COMPLETED") : pct > 0 ? "IN_PROGRESS" : "NOT_STARTED";
    setStatus(nextStatus);
    await onSave(task.id, { checklist: next, progressPercent: pct, status: nextStatus });
  }

  async function addCheckItem() {
    if (!task || !newItem.trim()) return;
    const next = [...checklist, { id: crypto.randomUUID(), text: newItem.trim(), done: false }];
    setChecklist(next);
    setNewItem("");
    const pct = Math.round((next.filter((c) => c.done).length / next.length) * 100);
    setProgress(pct);
    await onSave(task.id, { checklist: next, progressPercent: pct });
  }

  async function handleSave() {
    if (!task) return;
    setSaving(true);
    const ok = await onSave(task.id, { status, progressPercent: progress, checklist, staffRemarks: remarks });
    setSaving(false);
    if (ok) onClose();
  }

  async function handleDelete() {
    if (!task || !window.confirm(`Delete task ${task.taskCode} "${task.title}"? This cannot be undone.`)) return;
    setDeleting(true);
    await onDelete(task.id);
    setDeleting(false);
  }

  return (
    <Sheet open={!!task} onOpenChange={(open) => !open && onClose()}>
      <SheetContent>
        <SheetHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <div className="flex items-center gap-2">
              <Badge variant={pri.variant}>{pri.label}</Badge>
              <span className="font-mono text-xs font-semibold text-ink-faint">{task.taskCode}</span>
            </div>
            {otherViewHref && otherViewLabel && (
              <Link
                href={otherViewHref}
                className="inline-flex items-center gap-1 rounded-md border border-line bg-canvas px-2 py-1 text-[11px] font-medium text-ink-muted transition-colors hover:border-line-strong hover:text-ink"
              >
                <Kanban className="size-3" aria-hidden="true" />
                {otherViewLabel}
              </Link>
            )}
          </div>
          <SheetTitle className="mt-1">{task.title}</SheetTitle>
          <SheetDescription>
            Allocated to <strong className="text-ink">{task.assignedToName}</strong> · Due {formatDueDate(task.deadline)}
          </SheetDescription>
        </SheetHeader>

        <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-5">
          <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
            <Badge variant="outline">{task.projectName}</Badge>
            {task.recurringType !== "ONE_TIME" && (
              <Badge variant="secondary">
                <Repeat className="size-3" />
                {task.recurringType}
              </Badge>
            )}
            {task.attachmentUrl && (
              <a
                href={task.attachmentUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-full border border-line-strong px-2 py-0.5 text-[12px] text-primary hover:underline"
              >
                <Paperclip className="size-3" />
                {task.attachmentName || "Attachment"}
              </a>
            )}
          </div>

          {task.description && (
            <p className="rounded-md bg-canvas p-3 text-xs text-ink-muted">{task.description}</p>
          )}

          {/* Progress Slider */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-ink">Progress</span>
              <span className="font-semibold text-primary">{progress}%</span>
            </div>
            <Slider
              value={[progress]}
              max={100}
              step={5}
              onValueChange={([v]) => {
                setProgress(v);
                if (v === 100) setStatus(task.verificationRequired ? "SUBMITTED_FOR_APPROVAL" : "VERIFIED_COMPLETED");
                else if (v > 0 && status === "NOT_STARTED") setStatus("IN_PROGRESS");
              }}
            />
          </div>

          {/* Status */}
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-ink">Status</label>
            <Select value={status} onValueChange={(v) => setStatus(v as TaskStatus)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {task.status === "REJECTED" && (
                  <SelectItem value="REJECTED" disabled>
                    Returned for rework
                  </SelectItem>
                )}
                {STATUS_COLUMNS.map((c) => (
                  <SelectItem key={c.status} value={c.status}>
                    {STATUS_LABEL[c.status]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <Separator />

          {/* Subtasks Checklist */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-ink">Subtasks</span>
              <span className="text-[12px] text-ink-faint">
                {checklist.filter((c) => c.done).length}/{checklist.length} done
              </span>
            </div>
            <div className="flex gap-2">
              <Input
                value={newItem}
                onChange={(e) => setNewItem(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void addCheckItem();
                  }
                }}
                placeholder="Add subtask..."
              />
              <Button type="button" variant="outline" size="sm" onClick={() => void addCheckItem()}>
                Add
              </Button>
            </div>
            {checklist.length > 0 && (
              <div className="flex flex-col gap-1.5">
                {checklist.map((item) => (
                  <label
                    key={item.id}
                    className="flex cursor-pointer items-center gap-2.5 rounded-md border border-line px-2.5 py-2 text-xs hover:bg-canvas"
                  >
                    <Checkbox checked={item.done} onCheckedChange={() => void toggleCheck(item.id)} />
                    <span className={cn("flex-1", item.done && "line-through text-ink-faint")}>{item.text}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          <Separator />

          {/* Progress Note */}
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-ink">Progress Note</label>
            <Textarea
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="Write a quick update..."
              rows={3}
            />
          </div>

          <Separator />

          {/* Live Activity Timeline */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-ink">
              <History className="size-3.5 text-ink-muted" />
              <span>Activity Timeline</span>
            </div>
            {logs.length === 0 ? (
              <p className="text-[12px] text-ink-faint">No activity logged yet.</p>
            ) : (
              <div className="flex flex-col gap-2">
                {logs.slice(0, 10).map((log) => (
                  <div key={log.id} className="flex items-start gap-2 rounded-md border border-line bg-canvas/60 px-2.5 py-2 text-[12px]">
                    <span className="mt-1 size-1.5 shrink-0 rounded-full bg-primary" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-ink truncate">{log.actor_name}</span>
                        <span className="text-[11px] text-ink-faint shrink-0">
                          {new Date(log.created_at).toLocaleDateString("en-GB", { day: "2-digit", month: "short" })}
                        </span>
                      </div>
                      <p className="text-ink-muted">
                        {log.remarks || log.action_type.replace(/_/g, " ")}
                        {log.progress_percent !== null && ` (${log.progress_percent}%)`}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-line px-5 py-3">
          <Button
            variant="ghost"
            className="text-danger hover:bg-rose-50 hover:text-danger dark:hover:bg-rose-950/50"
            onClick={() => void handleDelete()}
            disabled={deleting || saving}
          >
            {deleting ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <Trash2 className="size-3.5" aria-hidden="true" />}
            {deleting ? "Deleting…" : "Delete"}
          </Button>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={onClose}>
              Close
            </Button>
            <Button onClick={() => void handleSave()} disabled={saving || deleting}>
              {saving && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
              {saving ? "Saving…" : "Save Progress"}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function TaskCalendarView({
  monthCursor,
  onMonthChange,
  tasks,
  onPickTask,
  onAllocateDate,
}: {
  monthCursor: Date;
  onMonthChange: (next: Date) => void;
  tasks: ConnectTaskRecord[];
  onPickTask: (taskId: string) => void;
  onAllocateDate: (isoDate: string) => void;
}) {
  const year = monthCursor.getFullYear();
  const month = monthCursor.getMonth();
  const firstDay = new Date(year, month, 1);
  const startOffset = firstDay.getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;
  const todayIso = new Date().toISOString().slice(0, 10);

  const byDate = useMemo(() => {
    const map = new Map<string, ConnectTaskRecord[]>();
    for (const t of tasks) {
      const key = t.deadline.slice(0, 10);
      const list = map.get(key) ?? [];
      list.push(t);
      map.set(key, list);
    }
    return map;
  }, [tasks]);

  return (
    <Card>
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <h2 className="text-sm font-semibold text-ink">
          {monthCursor.toLocaleDateString("en-US", { month: "long", year: "numeric" })}
        </h2>
        <div className="flex items-center gap-1.5">
          <Button
            size="icon-sm"
            variant="outline"
            onClick={() => onMonthChange(new Date(year, month - 1, 1))}
            aria-label="Previous month"
          >
            <ChevronLeft className="size-3.5" />
          </Button>
          <Button size="sm" variant="outline" onClick={() => onMonthChange(new Date())}>
            Today
          </Button>
          <Button
            size="icon-sm"
            variant="outline"
            onClick={() => onMonthChange(new Date(year, month + 1, 1))}
            aria-label="Next month"
          >
            <ChevronRight className="size-3.5" />
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-7 border-b border-line bg-canvas text-center text-[12px] font-medium text-ink-muted">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
          <div key={d} className="py-2">
            {d}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-7">
        {Array.from({ length: totalCells }).map((_, idx) => {
          const dayNum = idx - startOffset + 1;
          const inMonth = dayNum >= 1 && dayNum <= daysInMonth;
          const iso = inMonth
            ? `${year}-${String(month + 1).padStart(2, "0")}-${String(dayNum).padStart(2, "0")}`
            : "";
          const dayTasks = inMonth ? (byDate.get(iso) ?? []) : [];
          const isToday = iso === todayIso;
          return (
            <div
              key={idx}
              className={cn(
                "group min-h-24 border-r border-b border-line p-1.5 last:border-r-0",
                !inMonth && "bg-canvas/50"
              )}
            >
              {inMonth && (
                <>
                  <div className="mb-1 flex items-center justify-between">
                    <span
                      className={cn(
                        "inline-flex size-5 items-center justify-center rounded-full text-[12px] font-medium",
                        isToday ? "bg-primary text-primary-fg" : "text-ink-muted"
                      )}
                    >
                      {dayNum}
                    </span>
                    <button
                      type="button"
                      onClick={() => onAllocateDate(iso)}
                      className="opacity-0 group-hover:opacity-100 rounded p-0.5 text-ink-faint hover:bg-control hover:text-ink transition-opacity"
                      title={`Allocate task due ${iso}`}
                    >
                      <Plus className="size-3" />
                    </button>
                  </div>
                  <div className="flex flex-col gap-1">
                    {dayTasks.slice(0, 3).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => onPickTask(t.id)}
                        className={cn(
                          "flex items-center gap-1 truncate rounded px-1.5 py-0.5 text-left text-[11px] font-medium transition-colors hover:opacity-80",
                          t.status === "VERIFIED_COMPLETED"
                            ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                            : t.isOverdue
                              ? "bg-rose-50 text-danger dark:bg-rose-950/50"
                              : "bg-accent-soft text-accent-strong dark:text-accent"
                        )}
                      >
                        <span className="truncate">{t.title}</span>
                      </button>
                    ))}
                    {dayTasks.length > 3 && (
                      <span className="px-1 text-[11px] text-ink-faint">+{dayTasks.length - 3} more</span>
                    )}
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
