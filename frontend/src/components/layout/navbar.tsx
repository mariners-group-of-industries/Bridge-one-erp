"use client";

import Image from "next/image";
import {
  ArrowLeft,
  Bell,
  Building2,
  ChevronDown,
  Flag,
  Heart,
  Keyboard,
  Loader2,
  LogOut,
  Mic,
  Moon,
  PanelLeft,
  QrCode,
  Search,
  Settings,
  Sun,
  User,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Kbd } from "@/components/ui/kbd";
import { useResource } from "@/hooks/use-resource";
import { apiRequest } from "@/lib/api/client";
import { approvalModuleIcon } from "@/features/approvals/module-icons";
import type { EssNotifications } from "@/features/ess/types";
import { useSession } from "@/lib/auth/session";
import { applyTheme, readTheme } from "@/lib/theme";
import { cn } from "@/lib/cn";
import { BUSINESS_UNIT_COOKIE } from "@/lib/auth/business-unit-cookie";
import { formatDateTime } from "@/lib/format";

interface NavbarProps {
  onToggleSidebar: () => void;
  sidebarHidden: boolean;
  onOpenSearch: () => void;
}

export function Navbar({ onToggleSidebar, sidebarHidden, onOpenSearch }: NavbarProps) {
  const { user, logout } = useSession();
  const router = useRouter();
  const [notifOpen, setNotifOpen] = useState(false);
  const [favOpen, setFavOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  // Personal notifications of this login (Employee Self Service), refreshed every minute.
  const notifications = useResource(user ? "navbar-notifications" : null, () => apiRequest<EssNotifications>("/api/ess/notifications?limit=6"), { refreshInterval: 60_000, refreshOnFocus: true });
  const approvals = notifications.data?.approvals;
  const alerts = (notifications.data?.unread ?? 0) + (approvals?.total ?? 0);
  const markRead = (id: string) => apiRequest("/api/ess/notifications/read", { method: "POST", body: JSON.stringify({ id }) }).then(notifications.reload, () => undefined);
  const markAllRead = () => apiRequest("/api/ess/notifications/read", { method: "POST", body: JSON.stringify({}) }).then(notifications.reload, () => undefined);

  function handleLogout() {
    // logout() ends the session on the server, then loads the sign-in page itself.
    void logout();
  }

  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-1 border-b border-line bg-surface px-2 shadow-xs sm:px-3">
      {/* Sidebar toggle */}
      <NavIconBtn
        aria-label={sidebarHidden ? "Show sidebar" : "Hide sidebar"}
        onClick={onToggleSidebar}
      >
        <PanelLeft className="size-4" />
      </NavIconBtn>

      <BackButton />

      {/* Logo */}
      <Link href="/" className="flex shrink-0 items-center rounded-lg px-1 focus-visible:outline-2" title="BridgeOne ERP">
        <Image
          src="/logo.png"
          width={8452}
          height={1738}
          alt="BridgeOne"
          loading="eager"
          className="h-6 w-auto max-w-[104px] object-contain sm:h-7 sm:max-w-[140px]"
        />
      </Link>

      {/* On phones only search, notifications, business unit and profile stay; the rest are on wider screens (theme is also in the profile menu). */}
      <div className="ml-auto flex min-w-0 items-center gap-0.5">
        {/* Search bar */}
        <button
          type="button"
          onClick={onOpenSearch}
          aria-label="Search"
          className="flex size-11 shrink-0 items-center justify-center gap-2 rounded-lg border border-accent-line bg-accent-soft text-sm text-ink-faint hover:bg-control focus-visible:outline-2 sm:mr-1 sm:h-8 sm:w-56 sm:justify-start sm:px-3"
        >
          <Search className="size-3.5 shrink-0 text-accent" />
          <span className="hidden flex-1 text-left sm:inline">Search…</span>
          <span className="hidden sm:inline-flex"><Kbd>Ctrl K</Kbd></span>
        </button>

        {/* Notification */}
        <div className="relative">
          <NavIconBtn
            aria-label={alerts ? `Notifications, ${notifications.data?.unread ?? 0} unread, ${approvals?.total ?? 0} waiting for your approval` : "Notifications"}
            aria-expanded={notifOpen}
            onClick={() => setNotifOpen((v) => !v)}
          >
            <Bell className="size-4" />
            {alerts > 0 && (
              <span aria-hidden="true" className="absolute top-1.5 right-1.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-danger px-0.5 text-[10px] leading-none font-bold text-white sm:top-0.5 sm:right-0.5">
                {alerts > 9 ? "9+" : alerts}
              </span>
            )}
          </NavIconBtn>
          {notifOpen && (
            <Popover onClose={() => setNotifOpen(false)} className="right-0 w-80">
              <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-2">
                <p className="text-sm font-semibold text-ink">Notifications</p>
                {!!notifications.data?.unread && (
                  <button type="button" onClick={() => void markAllRead()} className="min-h-6 rounded px-1.5 text-xs font-medium text-accent-strong hover:bg-accent-soft focus-visible:outline-2 dark:text-accent">
                    Mark all read
                  </button>
                )}
              </div>
              {!!approvals?.total && (
                <section aria-label="Waiting for your approval" className="max-h-64 overflow-y-auto border-b border-line py-1">
                  <p className="px-4 pt-1.5 pb-1 text-xs font-medium text-ink-muted">Waiting for your approval</p>
                  {approvals.modules.map((group) => {
                    const Icon = approvalModuleIcon(group.module);
                    return (
                      <div key={group.module} className="pb-1">
                        <p className="flex items-center gap-2 px-4 py-1 text-[13px] font-semibold text-ink">
                          <Icon aria-hidden="true" className="size-4 shrink-0 text-accent-strong dark:text-accent" />
                          {group.module}
                        </p>
                        <ul>
                          {group.categories.map((category) => (
                            <li key={category.id}>
                              <Link
                                href={category.href}
                                onClick={() => setNotifOpen(false)}
                                className="flex min-h-11 items-center justify-between gap-2 py-1 pr-4 pl-10 text-[13px] text-ink-muted hover:bg-control focus-visible:outline-2 sm:min-h-8"
                              >
                                <span className="min-w-0 truncate">{category.label}</span>
                                <span className="shrink-0 rounded border border-accent-line bg-accent-soft px-1.5 text-[11px] font-semibold text-accent-strong dark:text-accent">
                                  {category.count}
                                  <span className="sr-only"> waiting</span>
                                </span>
                              </Link>
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                </section>
              )}
              {!notifications.data?.items.length ? (
                approvals?.total ? null : <p className="px-4 py-6 text-center text-sm text-ink-faint">{notifications.loading && !notifications.data ? "Loading…" : "No notifications yet."}</p>
              ) : (
                <ul className="max-h-80 overflow-y-auto py-1">
                  {notifications.data.items.map((item) => (
                    <li key={item.id}>
                      <Link
                        href={item.link ?? "/employee/notifications"}
                        onClick={() => {
                          setNotifOpen(false);
                          if (!item.read) void markRead(item.id);
                        }}
                        className="flex gap-2.5 px-4 py-2 hover:bg-control focus-visible:outline-2"
                      >
                        <span aria-hidden="true" className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", item.read ? "bg-transparent" : "bg-accent-strong dark:bg-accent")} />
                        <span className="min-w-0 flex-1">
                          <span className={cn("block truncate text-[13px]", item.read ? "text-ink-muted" : "font-semibold text-ink")}>{item.title}</span>
                          {item.body && <span className="line-clamp-2 text-xs text-ink-faint">{item.body}</span>}
                          <span className="text-[12px] text-ink-faint">{formatDateTime(item.createdAt)}</span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              <Link href="/employee/notifications" onClick={() => setNotifOpen(false)} className="block border-t border-line px-4 py-2.5 text-center text-xs font-semibold text-accent-strong hover:bg-control focus-visible:outline-2 dark:text-accent">
                View all notifications
              </Link>
            </Popover>
          )}
        </div>

        <div className="hidden items-center gap-0.5 sm:flex">
        {/* Report Issue */}
        <NavIconBtn aria-label="Report issue" onClick={() => alert("Report issue — coming soon.")}>
          <Flag className="size-4" />
        </NavIconBtn>

        {/* Voice command */}
        <NavIconBtn aria-label="Voice command" onClick={() => alert("Voice command — coming soon.")}>
          <Mic className="size-4" />
        </NavIconBtn>

        {/* QR Code */}
        <div className="relative">
          <NavIconBtn aria-label="QR code" onClick={() => setQrOpen((v) => !v)}>
            <QrCode className="size-4" />
          </NavIconBtn>
          {qrOpen && (
            <Popover onClose={() => setQrOpen(false)} className="right-0 w-56">
              <p className="px-4 py-3 text-sm font-semibold text-ink border-b border-line">QR Code</p>
              <div className="flex flex-col items-center gap-2 px-4 py-4">
                <div className="size-24 rounded-lg bg-control flex items-center justify-center text-ink-faint text-xs">
                  QR coming soon
                </div>
              </div>
            </Popover>
          )}
        </div>

        {/* Favourites */}
        <div className="relative">
          <NavIconBtn aria-label="Favourites" onClick={() => setFavOpen((v) => !v)}>
            <Heart className="size-4" />
          </NavIconBtn>
          {favOpen && (
            <Popover onClose={() => setFavOpen(false)} className="right-0 w-64">
              <p className="px-4 py-3 text-sm font-semibold text-ink border-b border-line">Favourites</p>
              <p className="px-4 py-6 text-center text-sm text-ink-faint">No favourites yet.</p>
            </Popover>
          )}
        </div>

        {/* Theme toggle */}
        <NavIconBtn
          aria-label="Toggle theme"
          onClick={() => applyTheme(readTheme() === "dark" ? "light" : "dark")}
        >
          <Moon className="size-4 dark:hidden" />
          <Sun className="size-4 hidden dark:block" />
        </NavIconBtn>

        <div className="mx-1 h-5 w-px bg-line" />
        </div>

        {/* Business unit switcher */}
        <BusinessUnitSwitcher />

        <div className="mx-1 hidden h-5 w-px bg-line sm:block" />

        {/* Profile */}
        <div className="relative">
          <button
            type="button"
            aria-label="Profile menu"
            onClick={() => setProfileOpen((v) => !v)}
            className="flex min-h-11 items-center gap-1.5 rounded-lg px-2 py-1 text-sm hover:bg-control focus-visible:outline-2 sm:min-h-0"
          >
            <span className="flex size-7 items-center justify-center rounded-full bg-accent-strong text-xs font-semibold text-white">
              {user?.initials ?? "?"}
            </span>
            <span className="hidden max-w-24 truncate text-sm text-ink sm:inline">{user?.name ?? "Guest"}</span>
            <ChevronDown className="hidden size-3 text-ink-faint sm:block" aria-hidden />
          </button>

          {profileOpen && (
            <Popover onClose={() => setProfileOpen(false)} className="right-0 w-64">
              {/* User info */}
              <div className="flex items-center gap-3 border-b border-line px-4 py-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent-strong text-sm font-semibold text-white">
                  {user?.initials ?? "?"}
                </span>
                <div className="flex min-w-0 flex-col">
                  <span className="truncate text-sm font-medium text-ink">{user?.name ?? "Guest"}</span>
                  <span className="truncate text-xs text-ink-faint">{user?.role ?? ""}</span>
                  <span className="truncate text-xs text-ink-faint">{user?.phone ?? ""}</span>
                </div>
              </div>

              {/* Menu items */}
              <div className="p-1">
                <ProfileMenuItem icon={<User />} label="My Profile" onClick={() => { setProfileOpen(false); router.push("/profile"); }} />
                <ProfileMenuItem icon={<Settings />} label="Settings" onClick={() => { setProfileOpen(false); router.push("/settings"); }} />
                <ProfileMenuItem icon={<Keyboard />} label="Keyboard Shortcuts" onClick={() => { setProfileOpen(false); }} />
                <ProfileMenuItem
                  icon={readTheme() === "dark" ? <Sun /> : <Moon />}
                  label={readTheme() === "dark" ? "Light Mode" : "Dark Mode"}
                  onClick={() => { applyTheme(readTheme() === "dark" ? "light" : "dark"); setProfileOpen(false); }}
                />
                <div className="my-1 h-px bg-line" />
                <ProfileMenuItem icon={<LogOut />} label="Sign Out" danger onClick={() => { setProfileOpen(false); handleLogout(); }} />
              </div>
            </Popover>
          )}
        </div>
      </div>
    </header>
  );
}

/** Cookie the server reads to narrow every module to the chosen business unit (lib/auth/business-unit-scope.ts). */

const BUSINESS_UNIT_LOGOS: Record<string, string> = {
  "mariners group": "/business-units/mariners-group.png",
  "mohs group": "/business-units/mohs-group.png",
  "marinozz group": "/business-units/marinozz-group.png",
  marinozz: "/business-units/marinozz-group.png",
  mohs: "/business-units/mohs-group.png",
};

function BusinessUnitLogo({ name, className = "h-5 w-7" }: { name?: string | null; className?: string }) {
  const src = name ? BUSINESS_UNIT_LOGOS[name.trim().toLowerCase()] : undefined;
  if (!src) return <Building2 className="size-4 shrink-0 text-ink-faint" />;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" className={cn("shrink-0 object-contain", className)} />
  );
}

function BusinessUnitSwitcher() {
  const [open, setOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const { user } = useSession();
  const list = useResource(user ? "navbar-business-units" : null, () =>
    apiRequest<{ units: { id: string; name: string }[]; selected: string | null }>("/api/auth/business-units"),
  );
  const units = list.data?.units ?? [];
  const selected = units.find((u) => u.id === list.data?.selected) ?? null;

  // A unit the user can no longer access: drop the stale cookie.
  useEffect(() => {
    if (list.data && !list.data.selected && document.cookie.includes(`${BUSINESS_UNIT_COOKIE}=`)) {
      document.cookie = `${BUSINESS_UNIT_COOKIE}=; path=/; max-age=0; samesite=lax`;
    }
  }, [list.data]);

  /** Switches the whole app and lands on the Dashboard for the chosen unit. */
  const choose = (id: string | null) => {
    setOpen(false);
    if (id === (selected?.id ?? null)) return;
    setSwitching(true);
    document.cookie = id
      ? `${BUSINESS_UNIT_COOKIE}=${encodeURIComponent(id)}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`
      : `${BUSINESS_UNIT_COOKIE}=; path=/; max-age=0; samesite=lax`;
    // Full reload to Dashboard drops all in-memory stores/caches from the previous Business Unit.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = "/";
  };

  if (units.length === 0) return null;
  const label = selected?.name ?? (units.length === 1 ? units[0].name : "All Business Units");

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={`Business unit: ${label}`}
        aria-expanded={open}
        disabled={switching}
        className="flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg px-2 py-1 hover:bg-control focus-visible:outline-2 disabled:opacity-60 sm:min-h-0 sm:min-w-0"
      >
        {switching ? (
          <Loader2 className="size-4 animate-spin text-ink-faint" />
        ) : (
          <BusinessUnitLogo name={selected?.name ?? (units.length === 1 ? units[0].name : null)} className="h-4.5 w-6" />
        )}
        <span className="hidden max-w-36 truncate text-sm text-ink sm:inline">{label}</span>
        <ChevronDown className="hidden size-3 text-ink-faint sm:block" aria-hidden />
      </button>
      {open && (
        <Popover onClose={() => setOpen(false)} className="right-0 w-60">
          <p className="px-3 py-2 text-xs font-medium text-ink-faint uppercase border-b border-line">Business Unit</p>
          <div className="p-1">
            {units.length > 1 && (
              <button
                type="button"
                onClick={() => choose(null)}
                className={cn("flex min-h-9 w-full items-center gap-2 rounded-md px-3 py-2 text-sm text-ink hover:bg-control", !selected && "bg-control font-medium")}
              >
                <span className="flex w-7 shrink-0 items-center justify-center">
                  <Building2 className="size-4 text-ink-faint" />
                </span>
                All Business Units
              </button>
            )}
            {units.map((unit) => (
              <button
                key={unit.id}
                type="button"
                onClick={() => choose(unit.id)}
                className={cn("flex min-h-9 w-full items-center gap-2 rounded-md px-3 py-2 text-sm text-ink hover:bg-control", unit.id === selected?.id && "bg-control font-medium")}
              >
                <BusinessUnitLogo name={unit.name} className="h-5 w-7" />
                <span className="truncate">{unit.name}</span>
              </button>
            ))}
          </div>
        </Popover>
      )}
    </div>
  );
}

/**
 * Back on every page: the previous page in this tab, or Home when the page was
 * opened directly (new tab, bookmark, link). Hidden on Home itself.
 */
function BackButton() {
  const router = useRouter();
  const pathname = usePathname();
  if (pathname === "/") return null;
  return (
    <button
      type="button"
      aria-label="Go back"
      title="Back (Alt+←)"
      onClick={() => (window.history.length > 1 ? router.back() : router.push("/"))}
      className="flex h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-lg px-1.5 text-ink-faint transition-colors hover:bg-control hover:text-ink focus-visible:outline-2 sm:h-8 sm:min-w-8 sm:pr-2.5"
    >
      <ArrowLeft className="size-4" aria-hidden="true" />
      <span className="hidden text-xs font-medium sm:inline">Back</span>
    </button>
  );
}

function NavIconBtn({ children, className, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={cn(
        "relative flex size-11 shrink-0 items-center justify-center rounded-lg sm:size-8 text-ink-faint transition-colors hover:bg-control hover:text-ink focus-visible:outline-2",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

function Popover({ children, onClose, className }: { children: ReactNode; onClose: () => void; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onPointerDown(e: PointerEvent) {
      if (!ref.current?.contains(e.target as Node)) onClose();
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [onClose]);

  return (
    <div
      ref={ref}
      // On phones the menu spans the screen under the bar, so a menu of a middle button cannot hang off the edge.
      className={cn("absolute top-full z-50 mt-1 rounded-lg border border-line bg-surface shadow-dropdown max-sm:fixed max-sm:inset-x-2 max-sm:top-14 max-sm:w-auto", className)}
    >
      {children}
    </div>
  );
}

function ProfileMenuItem({
  icon,
  label,
  onClick,
  danger,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-control [&_svg]:size-4 [&_svg]:text-ink-faint",
        danger ? "text-danger" : "text-ink",
      )}
    >
      {icon}
      {label}
    </button>
  );
}
