"use client";

import { Pencil, Plus, Search, Trash2, Users } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PageContainer, PageHead } from "@/components/layout/page";
import { Button, buttonClasses } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { InfiniteScrollFooter, useInfiniteRows } from "@/components/ui/infinite-scroll";
import { ErrorState, LoadingState } from "@/components/ui/section";
import { useToast } from "@/components/ui/toast";
import { errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { entityMasterDataBreadcrumbs } from "@/features/configuration/entity-master-data/breadcrumbs";
import { CONTROL_CLASS, EmptyBlock } from "@/features/configuration/entity-master-data/employee/components/kit";
import { securityPaths } from "../../paths";
import type { GroupRow } from "../schemas/groups.schema";
import { userGroupApi } from "../services/groups.api";

const dateTime = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true });

const KINDS = {
  user: {
    title: "User Group",
    noun: "user group",
    subtitle: "Named groups of users.",
    path: securityPaths.userGroup,
    newPath: securityPaths.userGroupNew,
    editPath: securityPaths.userGroupEdit,
    api: userGroupApi,
    countLabel: "Users",
  },
} as const;

/** List of user groups (permission groups have their own list in security/access). */
export function GroupListView({ kind }: { kind: keyof typeof KINDS }) {
  const config = KINDS[kind];
  const toast = useToast();
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");
  const list = useInfiniteRows(`${kind}-groups?${search}`, (page, pageSize) => config.api.list({ search, page, pageSize }));
  const shown = list.data;
  const [deleting, setDeleting] = useState<GroupRow | null>(null);
  const [busy, setBusy] = useState(false);
  const headers = ["SL", "Group Name", config.countLabel, "Last Action By", "Last Action Date & Time", "Action"];

  return (
    <PageContainer full>
      <PageHead
        title={config.title}
        subtitle={config.subtitle}
        breadcrumbs={entityMasterDataBreadcrumbs(config.path)}
        actions={
          <>
            <form
              role="search"
              className="relative w-full sm:w-60"
              onSubmit={(event) => {
                event.preventDefault();
                setSearch(searchText.trim());
              }}
            >
              <label>
                <span className="sr-only">Search groups (press Enter)</span>
                <Search aria-hidden="true" className="pointer-events-none absolute top-2 left-2.5 size-4 text-ink-faint" />
                <input
                  type="search"
                  value={searchText}
                  maxLength={100}
                  placeholder="Group name or last action by… (Enter)"
                  onChange={(event) => {
                    setSearchText(event.target.value);
                    if (event.target.value === "") setSearch("");
                  }}
                  className={cn(CONTROL_CLASS, "pl-8")}
                />
              </label>
            </form>
            <Link href={config.newPath} className={buttonClasses("accent", "md")}>
              <Plus /> Add {config.title}
            </Link>
          </>
        }
      />

      <section className="rounded border border-line bg-surface shadow-xs">
        {list.error && !shown ? (
          <ErrorState message={list.error.message} onRetry={list.reload} />
        ) : !shown ? (
          <LoadingState label="Loading groups…" />
        ) : shown.total === 0 ? (
          <div className="p-5">
            <EmptyBlock icon={<Users />} title={search ? "No matching groups" : `No ${config.noun}s yet`}>
              {search ? (
                "Try a different search."
              ) : (
                <Link href={config.newPath} className={buttonClasses("accent", "sm", "mt-3")}>
                  <Plus /> Add {config.title}
                </Link>
              )}
            </EmptyBlock>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="data-grid w-full min-w-max">
                <thead>
                  <tr>
                    {headers.map((h) => (
                      <th key={h} scope="col" className="px-2.5 py-2 text-left whitespace-nowrap">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shown.rows.map((row, index) => (
                    <tr key={row.id}>
                      <td className="w-12 px-2.5 py-2 text-right text-ink-faint tabular-nums">{index + 1}</td>
                      <td className="px-2.5 py-2 whitespace-nowrap">
                        <Link href={config.editPath(row.id)} className="font-medium text-accent-strong hover:underline dark:text-accent">
                          {row.name}
                        </Link>
                      </td>
                      <td className="px-2.5 py-2 text-right tabular-nums">{row.count}</td>
                      <td className="px-2.5 py-2 whitespace-nowrap">{row.lastActionBy ?? <span className="text-ink-faint">—</span>}</td>
                      <td className="px-2.5 py-2 whitespace-nowrap tabular-nums">{dateTime(row.lastActionAt)}</td>
                      <td className="w-24 px-1.5 py-1">
                        <div className="flex items-center justify-center gap-1">
                          <Link
                            href={config.editPath(row.id)}
                            title="Edit"
                            aria-label={`Edit ${row.name}`}
                            className={cn(buttonClasses("ghost", "icon"), "hover:bg-accent-soft hover:text-accent-strong")}
                          >
                            <Pencil aria-hidden="true" />
                          </Link>
                          <Button variant="ghost" size="icon" className="hover:text-danger" aria-label={`Delete ${row.name}`} title="Delete" onClick={() => setDeleting(row)}>
                            <Trash2 />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <InfiniteScrollFooter
              className="px-5"
              shown={shown.rows.length}
              total={shown.total}
              hasMore={list.hasMore}
              loading={list.loadingMore}
              onLoadMore={list.loadMore}
              noun="groups"
            />
          </>
        )}
      </section>

      <ConfirmDialog
        open={deleting !== null}
        title={`Delete ${config.noun}?`}
        message={deleting ? `Delete "${deleting.name}"? This cannot be undone.` : ""}
        busy={busy}
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          setBusy(true);
          try {
            await config.api.remove(deleting.id);
            toast.success(`"${deleting.name}" deleted.`);
            setDeleting(null);
            list.reload();
          } catch (err) {
            toast.error(errorMessage(err));
          } finally {
            setBusy(false);
          }
        }}
      />
    </PageContainer>
  );
}
