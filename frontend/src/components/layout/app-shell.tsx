"use client";

import { X } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { Suspense, useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ModuleLetterhead } from "@/components/ui/print-letterhead";
import { PageLoader } from "@/components/ui/spinner";
import { ToastProvider } from "@/components/ui/toast";
import { SessionProvider, useSession } from "@/lib/auth/session";
import { cn } from "@/lib/cn";
import { PageGuard } from "./access-denied";
import { ConnectGlobalNotifier } from "@/features/connect/components/global-notifier";
import { Awesomebar } from "./awesomebar";
import { BackButton } from "./back-button";
import { Navbar } from "./navbar";
import { Sidebar, SidebarNav } from "./sidebar";
import { DemoBanner } from "./demo-banner";

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <ToastProvider>
        {/* ShellInner reads usePathname() for the mobile drawer; Next.js 16 Cache Components requires a Suspense boundary on dynamic routes. */}
        <Suspense fallback={<PageLoader label="Loading BridgeOne…" />}>
          <ShellInner>{children}</ShellInner>
        </Suspense>
      </ToastProvider>
    </SessionProvider>
  );
}

function ShellInner({ children }: { children: ReactNode }) {
  const { user, loading } = useSession();
  const router = useRouter();
  const [sidebarHidden, setSidebarHidden] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const pathname = usePathname();
  // The drawer belongs to the page it was opened on, so any navigation (also browser back/forward) closes it.
  const [drawerPath, setDrawerPath] = useState<string | null>(null);
  const drawerOpen = drawerPath !== null && drawerPath === pathname;
  const setDrawerOpen = (open: boolean | ((current: boolean) => boolean)) =>
    setDrawerPath((current) => {
      const next = typeof open === "function" ? open(current !== null && current === pathname) : open;
      return next ? pathname : null;
    });

  // While the drawer is open the page behind it does not scroll, and Escape closes it.
  useEffect(() => {
    if (!drawerOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDrawerPath(null);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [drawerOpen]);

  // Redirect to login if not authenticated
  useEffect(() => {
    if (!loading && user === null) router.replace("/login");
  }, [user, loading, router]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      const key = event.key.toLowerCase();
      if (key === "k" || key === "g") { event.preventDefault(); setSearchOpen(true); }
      else if (key === "b") { event.preventDefault(); setSidebarHidden((v) => !v); }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Same screen as the login page's, so signing in reads as one continuous load.
  if (loading || user === null) return <PageLoader label={loading ? "Loading BridgeOne…" : "Redirecting to sign in…"} />;

  return (
    <>
      {/* Global Realtime Notifier for Incoming Calls & Messages (WhatsApp Style) */}
      <ConnectGlobalNotifier />

      <a href="#main" className="sr-only z-50 rounded bg-surface px-3 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        Skip to content
      </a>

      <DemoBanner />

      {/* The wrapper is exactly as tall as the navbar, so the navbar's own `sticky` has no room to stick: the wrapper sticks instead. */}
      <div className="sticky top-0 z-30 print:hidden">
        <Navbar
          sidebarHidden={sidebarHidden}
          drawerOpen={drawerOpen}
          // Wide screens hide/show the docked sidebar; phones and tablets open the drawer.
          onToggleSidebar={() => {
            if (window.matchMedia("(min-width: 1024px)").matches) setSidebarHidden((v) => !v);
            else setDrawerOpen((v) => !v);
          }}
          onOpenSearch={() => setSearchOpen(true)}
        />
      </div>

      <div className="flex">
        <aside
          className={cn(
            "sticky top-14 hidden h-[calc(100dvh-3.5rem)] w-64 shrink-0 overflow-y-auto border-r border-accent-line bg-surface print:hidden",
            !sidebarHidden && "lg:block",
          )}
        >
          <Suspense fallback={<SidebarNav pathname={null} />}>
            <Sidebar />
          </Suspense>
        </aside>

        {drawerOpen && (
          <div className="fixed inset-0 z-40 lg:hidden print:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
            <button
              type="button"
              aria-label="Close menu"
              tabIndex={-1}
              className="drawer-backdrop absolute inset-0 bg-slate-900/40"
              onClick={() => setDrawerOpen(false)}
            />
            <div data-mobile-drawer className="drawer-panel absolute inset-y-0 left-0 flex w-[min(20rem,86vw)] flex-col bg-surface shadow-dropdown">
              <div className="flex h-14 shrink-0 items-center justify-between border-b border-line pr-1.5 pl-4">
                <span className="text-base font-semibold tracking-tight text-ink">BridgeOne</span>
                <Button variant="ghost" size="icon" aria-label="Close menu" className="size-11" onClick={() => setDrawerOpen(false)}>
                  <X />
                </Button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)]">
                <Suspense fallback={<SidebarNav pathname={null} />}>
                  <Sidebar onNavigate={() => setDrawerOpen(false)} />
                </Suspense>
              </div>
            </div>
          </div>
        )}

        <main id="main" className="group/main min-w-0 flex-1">
          {/* Pages the user may not view show Access Denied (usePathname needs Suspense). */}
          <Suspense fallback={null}>
            {/* Back sits in the page: inside the page header where there is one, else above the content. */}
            {/* Phones: a slim "← Back" text link (44px tap area via ::after) instead of a boxed button on its own tall row. */}
            <div className="px-3 pt-1.5 empty:hidden group-has-[[data-page-head]]/main:hidden sm:px-6 sm:pt-3 print:hidden">
              <BackButton
                compactOnPhone
              />
            </div>
            {/* Company letterhead on printed Accounts / Inventory / Purchase pages (paper only). */}
            <ModuleLetterhead />
            <PageGuard>{children}</PageGuard>
          </Suspense>
        </main>
      </div>

      <Awesomebar open={searchOpen} onClose={() => setSearchOpen(false)} />
    </>
  );
}
