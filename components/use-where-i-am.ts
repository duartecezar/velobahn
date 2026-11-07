"use client";

import { useEffect, useState } from "react";
import type { LonLat } from "@/lib/geo";

/**
 * Where the user is, for the blue dot on the planner map. Only when location is already
 * allowed, so the dot never asks for it, and only while the page is on screen.
 */
export function useWhereIAm(active: boolean): LonLat | null {
  const [position, setPosition] = useState<LonLat | null>(null);

  useEffect(() => {
    if (!active || !("geolocation" in navigator)) {
      setPosition(null);
      return;
    }
    let watch: number | null = null;
    let allowed = false;
    let stopped = false;
    let status: PermissionStatus | null = null;

    const sync = () => {
      const wanted = allowed && document.visibilityState === "visible";
      if (wanted && watch === null) {
        watch = navigator.geolocation.watchPosition(
          (pos) => setPosition([pos.coords.longitude, pos.coords.latitude]),
          () => setPosition(null),
          { enableHighAccuracy: true, maximumAge: 15_000 },
        );
      } else if (!wanted && watch !== null) {
        navigator.geolocation.clearWatch(watch);
        watch = null;
      }
      if (!allowed) setPosition(null);
    };
    const onPermission = () => {
      allowed = status?.state === "granted";
      sync();
    };

    void navigator.permissions
      ?.query({ name: "geolocation" })
      .then((s) => {
        if (stopped) return;
        status = s;
        s.addEventListener("change", onPermission);
        onPermission();
      })
      .catch(() => {
        // No Permissions API: the dot stays off rather than asking.
      });
    document.addEventListener("visibilitychange", sync);
    return () => {
      stopped = true;
      status?.removeEventListener("change", onPermission);
      document.removeEventListener("visibilitychange", sync);
      if (watch !== null) navigator.geolocation.clearWatch(watch);
    };
  }, [active]);

  return position;
}
