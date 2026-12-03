"use client";

import { useEffect, useRef } from "react";

/**
 * Keeps every task screen (Task Allocation, Kanban Flow, Assign Task, other
 * tabs) on the same data. A screen that creates, moves or deletes a task calls
 * announceTasksChanged(); every other open screen reloads at once. Changes made
 * by other people arrive on window focus and on a light poll while visible.
 */
const CHANNEL = "bridge-connect-tasks";
const POLL_MS = 30_000;

/** Tell the other open task screens (this tab and other tabs) to reload. */
export function announceTasksChanged() {
  if (typeof window === "undefined") return;
  try {
    const ch = new BroadcastChannel(CHANNEL);
    ch.postMessage({ type: "changed", at: Date.now() });
    ch.close();
  } catch {
    // BroadcastChannel unavailable: focus + poll still catch up.
  }
  window.dispatchEvent(new CustomEvent(CHANNEL));
}

/** Calls reload() when tasks change elsewhere, on focus, and every 30s while the page is visible. */
export function useTasksLiveSync(reload: () => void | Promise<void>) {
  const reloadRef = useRef(reload);
  useEffect(() => {
    reloadRef.current = reload;
  }, [reload]);

  useEffect(() => {
    let busy = false;
    const run = () => {
      if (busy || document.visibilityState !== "visible") return;
      busy = true;
      Promise.resolve(reloadRef.current()).finally(() => {
        busy = false;
      });
    };
    let ch: BroadcastChannel | null = null;
    try {
      ch = new BroadcastChannel(CHANNEL);
      ch.onmessage = run;
    } catch {
      ch = null;
    }
    const onVisible = () => document.visibilityState === "visible" && run();
    window.addEventListener(CHANNEL, run);
    window.addEventListener("focus", run);
    document.addEventListener("visibilitychange", onVisible);
    const timer = window.setInterval(run, POLL_MS);
    return () => {
      ch?.close();
      window.removeEventListener(CHANNEL, run);
      window.removeEventListener("focus", run);
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(timer);
    };
  }, []);
}
