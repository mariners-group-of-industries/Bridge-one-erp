"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Check, Loader2, LogOut, Pencil, Search, Shield, ShieldOff, UserMinus, UserPlus, X } from "lucide-react";
import { useToast } from "@/components/ui/toast";

interface GroupMember {
  memberId: string;
  userId: string | null;
  employeeId: string | null;
  name: string;
  designation: string | null;
  department: string | null;
  role: "ADMIN" | "MEMBER";
}

interface DirectoryPerson {
  id: string;
  name: string;
  designation: string;
  department: string;
}

interface GroupMembersPanelProps {
  conversationId: string;
  /** Employee directory, already loaded by the Connect page (ids are employee ids). */
  directory: DirectoryPerson[];
  /** Current group name and description (for the admin's edit form). */
  name: string;
  description?: string;
  /** Called after the current user leaves the group. */
  onLeft: () => void;
  /** Called after an admin saves a new name / description. */
  onInfoUpdated: (name: string, description: string) => void;
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("") || "?";

const iconBtn =
  "inline-flex size-7 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-control hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20 disabled:opacity-40 cursor-pointer";

/**
 * Members section of a group's details pane: who is in the group, and — for group
 * admins — adding people from the directory, removing them and changing admins.
 * Everyone can leave the group.
 */
export function GroupMembersPanel({ conversationId, directory, name, description, onLeft, onInfoUpdated }: GroupMembersPanelProps) {
  const toast = useToast();
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [myMemberId, setMyMemberId] = useState<string | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [picking, setPicking] = useState(false);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [busyMemberId, setBusyMemberId] = useState<string | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [draftDescription, setDraftDescription] = useState("");
  const [savingInfo, setSavingInfo] = useState(false);

  const base = `/api/connect/conversations/${conversationId}/members`;

  // The parent remounts this panel per conversation (key), so state starts fresh.
  useEffect(() => {
    let alive = true;
    fetch(base)
      .then((res) => res.json())
      .then((data) => {
        if (!alive || !data.success) return;
        setMembers(data.members);
        setMyMemberId(data.myMemberId);
        setCanManage(Boolean(data.canManage));
      })
      .catch(() => {
        // Keep the pane usable; the list stays empty.
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [base]);

  const memberEmployeeIds = useMemo(
    () => new Set(members.flatMap((m) => [m.employeeId, m.userId]).filter(Boolean) as string[]),
    [members],
  );

  const candidates = useMemo(() => {
    const q = search.trim().toLowerCase();
    return directory
      .filter((p) => !memberEmployeeIds.has(p.id))
      .filter((p) => !q || `${p.name} ${p.designation} ${p.department}`.toLowerCase().includes(q))
      .slice(0, 100);
  }, [directory, memberEmployeeIds, search]);

  async function call(method: "POST" | "PATCH" | "DELETE", url: string, body?: unknown) {
    const res = await fetch(url, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) throw new Error(data.error || "Something went wrong.");
    return data;
  }

  async function addSelected() {
    if (selected.length === 0) return;
    setAdding(true);
    try {
      const data = await call("POST", base, { memberIds: selected });
      setMembers(data.members);
      toast.success(data.added === 1 ? "1 member added." : `${data.added} members added.`);
      setSelected([]);
      setSearch("");
      setPicking(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not add members.");
    } finally {
      setAdding(false);
    }
  }

  async function remove(memberId: string) {
    setBusyMemberId(memberId);
    try {
      const data = await call("DELETE", `${base}?memberId=${memberId}`);
      setMembers(data.members);
      setConfirmRemoveId(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not remove the member.");
    } finally {
      setBusyMemberId(null);
    }
  }

  async function setRole(member: GroupMember) {
    setBusyMemberId(member.memberId);
    try {
      const data = await call("PATCH", base, { memberId: member.memberId, role: member.role === "ADMIN" ? "MEMBER" : "ADMIN" });
      setMembers(data.members);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not change the role.");
    } finally {
      setBusyMemberId(null);
    }
  }

  async function saveInfo(e: FormEvent) {
    e.preventDefault();
    if (!draftName.trim().replace(/^#/, "")) {
      toast.error("The group name cannot be empty.");
      return;
    }
    setSavingInfo(true);
    try {
      const data = await call("PATCH", `/api/connect/conversations/${conversationId}`, {
        name: draftName,
        description: draftDescription,
      });
      onInfoUpdated(data.conversation.name, data.conversation.description ?? "");
      setEditing(false);
      toast.success("Group updated.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update the group.");
    } finally {
      setSavingInfo(false);
    }
  }

  async function leave() {
    if (!myMemberId) return;
    setBusyMemberId(myMemberId);
    try {
      await call("DELETE", `${base}?memberId=${myMemberId}`);
      toast.success("You left the group.");
      onLeft();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not leave the group.");
      setConfirmLeave(false);
    } finally {
      setBusyMemberId(null);
    }
  }

  return (
    <section className="space-y-2 pt-2 border-t border-line text-xs" aria-label="Group members">
      {/* Group name / topic (admins) */}
      {canManage &&
        (editing ? (
          <form onSubmit={saveInfo} className="space-y-2 rounded-lg border border-line bg-control/30 p-2">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-ink-muted">Group name</span>
              <input
                autoFocus
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                maxLength={150}
                className="h-8 w-full rounded-md border border-line bg-surface px-2 text-xs text-ink focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-ink-muted">Description</span>
              <textarea
                value={draftDescription}
                onChange={(e) => setDraftDescription(e.target.value)}
                maxLength={500}
                rows={2}
                className="w-full resize-none rounded-md border border-line bg-surface px-2 py-1.5 text-xs text-ink focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </label>
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={savingInfo}
                className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-md bg-blue-600 font-semibold text-white hover:bg-blue-700 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20 cursor-pointer"
              >
                {savingInfo && <Loader2 className="size-3.5 animate-spin" />}
                Save
              </button>
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="h-7 flex-1 rounded-md border border-line text-ink hover:bg-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => {
              setDraftName(name);
              setDraftDescription(description ?? "");
              setEditing(true);
            }}
            className="flex h-8 w-full items-center justify-between rounded-md border border-line px-2 text-ink hover:bg-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20 cursor-pointer"
          >
            <span>Edit group name &amp; description</span>
            <Pencil className="size-3.5 text-ink-muted" />
          </button>
        ))}

      <div className="flex items-center justify-between">
        <h4 className="text-xs font-medium text-ink-muted">
          Members{!loading && <span className="ml-1 text-ink-faint">({members.length})</span>}
        </h4>
        {canManage && !picking && (
          <button
            type="button"
            onClick={() => setPicking(true)}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-line px-2 font-medium text-blue-600 hover:bg-blue-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20 cursor-pointer"
          >
            <UserPlus className="size-3.5" />
            Add member
          </button>
        )}
      </div>

      {/* Add-member picker (group admins) */}
      {picking && (
        <div className="space-y-2 rounded-lg border border-line bg-control/30 p-2">
          <div className="flex items-center gap-1">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-ink-faint" />
              <input
                autoFocus
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search colleagues"
                aria-label="Search colleagues"
                className="h-8 w-full rounded-md border border-line bg-surface pl-7 pr-2 text-xs text-ink focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </div>
            <button
              type="button"
              aria-label="Close add member"
              onClick={() => {
                setPicking(false);
                setSelected([]);
                setSearch("");
              }}
              className={iconBtn}
            >
              <X className="size-4" />
            </button>
          </div>

          <ul className="max-h-48 space-y-0.5 overflow-y-auto" role="listbox" aria-multiselectable="true">
            {candidates.length === 0 ? (
              <li className="px-1.5 py-3 text-center text-ink-muted">
                {directory.length === 0 ? "Loading directory…" : "Everyone matching is already in the group."}
              </li>
            ) : (
              candidates.map((p) => {
                const isOn = selected.includes(p.id);
                return (
                  <li key={p.id}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={isOn}
                      onClick={() => setSelected((prev) => (isOn ? prev.filter((id) => id !== p.id) : [...prev, p.id]))}
                      className={`flex min-h-8 w-full items-center gap-2 rounded-md px-1.5 py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20 cursor-pointer ${
                        isOn ? "bg-blue-500/10 text-blue-700 dark:text-blue-400" : "hover:bg-control text-ink"
                      }`}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{p.name}</span>
                        <span className="block truncate text-[11px] text-ink-muted">
                          {[p.designation, p.department].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                      <span
                        className={`flex size-4 shrink-0 items-center justify-center rounded border ${
                          isOn ? "border-blue-600 bg-blue-600 text-white" : "border-line bg-surface"
                        }`}
                      >
                        {isOn && <Check className="size-3" />}
                      </span>
                    </button>
                  </li>
                );
              })
            )}
          </ul>

          <button
            type="button"
            disabled={selected.length === 0 || adding}
            onClick={addSelected}
            className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md bg-blue-600 font-semibold text-white hover:bg-blue-700 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20 cursor-pointer"
          >
            {adding ? <Loader2 className="size-3.5 animate-spin" /> : <UserPlus className="size-3.5" />}
            {selected.length > 0 ? `Add ${selected.length} ${selected.length === 1 ? "member" : "members"}` : "Select people to add"}
          </button>
        </div>
      )}

      {/* Member list */}
      {loading ? (
        <div className="flex items-center justify-center py-4 text-ink-muted">
          <Loader2 className="size-4 animate-spin" />
        </div>
      ) : (
        <ul className="space-y-0.5">
          {members.map((m) => {
            const isMe = m.memberId === myMemberId;
            const busy = busyMemberId === m.memberId;
            return (
              <li key={m.memberId} className="group flex min-h-9 items-center gap-2 rounded-md px-1 py-1 hover:bg-control/50">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-slate-500/10 text-[11px] font-semibold text-ink-muted">
                  {initials(m.name)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1">
                    <span className="truncate font-medium text-ink">{m.name}</span>
                    {isMe && <span className="text-[11px] text-ink-faint">(you)</span>}
                  </span>
                  <span className="block truncate text-[11px] text-ink-muted">
                    {[m.designation, m.department].filter(Boolean).join(" · ") || "Member"}
                  </span>
                </span>
                {m.role === "ADMIN" && (
                  <span className="shrink-0 rounded bg-blue-500/10 px-1.5 py-0.5 text-[11px] font-semibold tracking-wide text-blue-700 dark:text-blue-400">
                    Admin
                  </span>
                )}
                {canManage && !isMe && (
                  <span className="flex shrink-0 items-center">
                    {busy ? (
                      <span className="inline-flex size-7 items-center justify-center">
                        <Loader2 className="size-3.5 animate-spin text-ink-muted" />
                      </span>
                    ) : confirmRemoveId === m.memberId ? (
                      <>
                        <button
                          type="button"
                          onClick={() => remove(m.memberId)}
                          className="h-7 rounded-md bg-rose-600 px-2 text-[11px] font-semibold text-white hover:bg-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/30 cursor-pointer"
                        >
                          Remove
                        </button>
                        <button type="button" aria-label="Cancel" onClick={() => setConfirmRemoveId(null)} className={iconBtn}>
                          <X className="size-3.5" />
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          title={m.role === "ADMIN" ? "Remove admin" : "Make admin"}
                          aria-label={m.role === "ADMIN" ? `Remove admin role from ${m.name}` : `Make ${m.name} an admin`}
                          onClick={() => setRole(m)}
                          className={iconBtn}
                        >
                          {m.role === "ADMIN" ? <ShieldOff className="size-3.5" /> : <Shield className="size-3.5" />}
                        </button>
                        <button
                          type="button"
                          title="Remove from group"
                          aria-label={`Remove ${m.name} from the group`}
                          onClick={() => setConfirmRemoveId(m.memberId)}
                          className={`${iconBtn} hover:text-rose-600`}
                        >
                          <UserMinus className="size-3.5" />
                        </button>
                      </>
                    )}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* Leave group */}
      {!loading && myMemberId && (
        <div className="pt-2 border-t border-line">
          {confirmLeave ? (
            <div className="space-y-2 rounded-md border border-rose-500/30 bg-rose-500/10 p-2">
              <p className="text-ink">Leave this group? You will stop getting its messages.</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busyMemberId === myMemberId}
                  onClick={leave}
                  className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-md bg-rose-600 font-semibold text-white hover:bg-rose-700 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/30 cursor-pointer"
                >
                  {busyMemberId === myMemberId && <Loader2 className="size-3.5 animate-spin" />}
                  Leave
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmLeave(false)}
                  className="h-7 flex-1 rounded-md border border-line text-ink hover:bg-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmLeave(true)}
              className="flex h-8 w-full items-center justify-between rounded-md border border-line px-2 text-rose-600 hover:bg-rose-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/30 cursor-pointer"
            >
              <span>Leave group</span>
              <LogOut className="size-3.5" />
            </button>
          )}
        </div>
      )}
    </section>
  );
}
