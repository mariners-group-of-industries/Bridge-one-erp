"use client";

import { useSyncExternalStore } from "react";

/**
 * The RTM Office filter, shared by every RTM page. rtmApi sends it as ?officeId on
 * each RTM read; the RTM layout reloads the page when it changes. It is kept for
 * the browser session, so it stays while moving between RTM pages.
 */
const STORAGE_KEY = "rtm-office";
const listeners = new Set<() => void>();
let current: string | null = null;

function read(): string {
  if (current === null) {
    try {
      current = window.sessionStorage.getItem(STORAGE_KEY) ?? "";
    } catch {
      current = "";
    }
  }
  return current;
}

/** The selected office id ("" = all offices). Safe to call outside React. */
export function rtmOfficeId(): string {
  return typeof window === "undefined" ? "" : read();
}

export function setRtmOfficeId(id: string) {
  if (id === read()) return;
  current = id;
  try {
    if (id) window.sessionStorage.setItem(STORAGE_KEY, id);
    else window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage blocked: the filter still applies until the page is reloaded.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useRtmOfficeId() {
  return useSyncExternalStore(subscribe, rtmOfficeId, () => "");
}
