"use client";

import "leaflet/dist/leaflet.css";
import type * as Leaflet from "leaflet";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";

export interface TeamMarker {
  id: string;
  name: string;
  detail: string;
  latitude: number;
  longitude: number;
  /** Active today (any check-in or visit): green, else grey. */
  activeToday: boolean;
}

/** Dhaka: the resting view while nobody has a position. */
const DEFAULT_CENTER: [number, number] = [23.8103, 90.4125];
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** Each employee's last known position on an OpenStreetMap map (Area wise tracking). */
export function TeamMap({ markers, selectedId, className }: { markers: TeamMarker[]; selectedId?: string | null; className?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const leaflet = useRef<typeof Leaflet | null>(null);
  const map = useRef<Leaflet.Map | null>(null);
  const layer = useRef<Leaflet.LayerGroup | null>(null);
  const pins = useRef(new Map<string, Leaflet.CircleMarker>());
  const [ready, setReady] = useState(false);

  // Leaflet touches `window`, so load it in the browser only.
  useEffect(() => {
    let cancelled = false;
    void import("leaflet").then((L) => {
      if (cancelled || !host.current || map.current) return;
      leaflet.current = L;
      map.current = L.map(host.current, { zoomControl: true }).setView(DEFAULT_CENTER, 11);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(map.current);
      layer.current = L.layerGroup().addTo(map.current);
      setReady(true);
    });
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
    };
  }, []);

  useEffect(() => {
    const L = leaflet.current;
    if (!ready || !L || !map.current || !layer.current) return;
    layer.current.clearLayers();
    pins.current.clear();
    for (const m of markers) {
      const pin = L.circleMarker([m.latitude, m.longitude], { radius: 8, color: "#ffffff", weight: 2, fillColor: m.activeToday ? "#059669" : "#64748b", fillOpacity: 1 })
        .bindPopup(`<strong>${escapeHtml(m.name)}</strong><br/><span style="color:#64748b">${escapeHtml(m.detail)}</span>`)
        .addTo(layer.current);
      pins.current.set(m.id, pin);
    }
    if (markers.length) map.current.fitBounds(markers.map((m) => [m.latitude, m.longitude] as [number, number]), { padding: [32, 32], maxZoom: 15 });
    else map.current.setView(DEFAULT_CENTER, 11);
  }, [ready, markers]);

  // A row's "Show on map" centres its pin and opens it.
  useEffect(() => {
    const pin = selectedId ? pins.current.get(selectedId) : undefined;
    if (!pin || !map.current) return;
    map.current.setView(pin.getLatLng(), Math.max(map.current.getZoom(), 15));
    pin.openPopup();
  }, [selectedId, ready, markers]);

  return (
    <div className={cn("relative overflow-hidden rounded border border-line bg-surface", className)}>
      <div ref={host} className="h-full min-h-[420px] w-full" />
      {ready && markers.length === 0 && (
        <p className="pointer-events-none absolute inset-0 z-[400] flex items-center justify-center bg-surface/70 px-6 text-center text-[13px] text-ink-muted">
          No location yet for these employees. Locations come from their Check In, outlet visits and retail orders.
        </p>
      )}
    </div>
  );
}
