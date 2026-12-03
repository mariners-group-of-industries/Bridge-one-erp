"use client";

import { useSyncExternalStore } from "react";

/**
 * The RTM Office filter, shared by every RTM page. rtmApi sends it as ?officeId on
 * each RTM read; the RTM layout reloads the page when it changes. It is kept for
 * the browser session, so it stays while moving between RTM pages. Until an
 * office is picked, the filter opens on the sales office (see OfficeFilter).
 */
const STORAGE_KEY = "rtm-office";
/** Stored for "All offices" picked on purpose (no key = nothing picked yet). */
const ALL = "all";
const listeners = new Set<() => void>();
let current: string | null = null;
let chosen = false;

function read(): string {
  if (current === null) {
    try {
      const stored = window.sessionStorage.getItem(STORAGE_KEY);
      chosen = stored !== null;
      current = stored === ALL ? "" : (stored ?? "");
    } catch {
      current = "";
    }
  }
  return current;
}

/** Whether an office (or All offices) was picked in this session. */
export function rtmOfficeChosen(): boolean {
  if (typeof window === "undefined") return true;
  read();
  return chosen;
}

/** The selected office id ("" = all offices). Safe to call outside React. */
export function rtmOfficeId(): string {
  return typeof window === "undefined" ? "" : read();
}

export function setRtmOfficeId(id: string) {
  const before = read();
  const wasChosen = chosen;
  chosen = true;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, id || ALL);
  } catch {
    // Storage blocked: the filter still applies until the page is reloaded.
  }
  // A first pick of the same value still tells listeners (the page waits for it).
  if (id === before && wasChosen) return;
  current = id;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * "chosen" once an office (or All offices) is picked in this session, "pending"
 * before that, "server" while rendering on the server / hydrating.
 */
export function useRtmOfficeChoice(): "chosen" | "pending" | "server" {
  return useSyncExternalStore(subscribe, () => (rtmOfficeChosen() ? "chosen" : "pending"), () => "server");
}

export function useRtmOfficeId() {
  return useSyncExternalStore(subscribe, rtmOfficeId, () => "");
}
