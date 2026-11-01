"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Itinerary } from "@/lib/contract";
import { formatClock, formatDistance, legColor } from "@/lib/format";
import type { LonLat } from "@/lib/geo";
import { buildTrack, locate, OFF_ROUTE_M, stepText, STEP_NOW_M, type Progress } from "@/lib/trip";

export interface GpsFix {
  position: LonLat;
  accuracyM: number;
}

interface Props {
  itinerary: Itinerary;
  onPosition: (fix: GpsFix | null) => void;
  following: boolean;
  onRecenter: () => void;
  onEnd: () => void;
}

/** Keep the screen on while riding, where the browser supports it. */
function useWakeLock() {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    const request = async () => {
      try {
        lock = (await navigator.wakeLock?.request("screen")) ?? null;
      } catch {
        // Not allowed (e.g. low battery mode): the screen just turns off as usual.
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void request();
    };
    void request();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release();
    };
  }, []);
}

export function TripPanel({ itinerary, onPosition, following, onRecenter, onEnd }: Props) {
  const track = useMemo(() => buildTrack(itinerary), [itinerary]);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const legIndexRef = useRef(0);
  const latest = useRef(onPosition);
  latest.current = onPosition;

  useWakeLock();

  useEffect(() => {
    if (!("geolocation" in navigator)) {
      setGpsError("This browser can't share your location.");
      return;
    }
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        const position: LonLat = [pos.coords.longitude, pos.coords.latitude];
        const p = locate(track, position, legIndexRef.current);
        legIndexRef.current = p.legIndex;
        setProgress(p);
        setGpsError(null);
        latest.current({ position, accuracyM: pos.coords.accuracy });
      },
      (err) => {
        setGpsError(
          err.code === err.PERMISSION_DENIED
            ? "Location is blocked. Allow it for this site in your browser settings to follow the route."
            : "Looking for GPS signal…",
        );
      },
      { enableHighAccuracy: true, maximumAge: 2_000, timeout: 20_000 },
    );
    return () => {
      navigator.geolocation.clearWatch(id);
      latest.current(null);
    };
  }, [track]);

  const leg = itinerary.legs[progress?.legIndex ?? 0];
  const nextLeg = itinerary.legs[(progress?.legIndex ?? 0) + 1];

  let arrow = "…";
  let headline = "Waiting for your location…";
  let detail = "";
  if (progress) {
    if (leg.mode === "TRANSIT") {
      arrow = "🚆";
      headline = `${leg.lineName ?? "Train"}${leg.headsign ? ` towards ${leg.headsign}` : ""}`;
      detail = `Get off at ${leg.to.name} at ${formatClock(leg.endTime)}`;
    } else if (nextLeg?.mode === "TRANSIT" && progress.remainingLegM < 40) {
      arrow = "🚆";
      headline = `Take ${nextLeg.lineName ?? "the train"}${nextLeg.headsign ? ` towards ${nextLeg.headsign}` : ""}`;
      detail = `Departs ${formatClock(nextLeg.startTime)} from ${nextLeg.from.name}`;
    } else if (progress.nextStep && progress.distanceToNextStepM != null) {
      const step = stepText(progress.nextStep);
      arrow = step.arrow;
      headline = step.text;
      detail = progress.distanceToNextStepM <= STEP_NOW_M ? "Now" : `In ${formatDistance(progress.distanceToNextStepM)}`;
    } else {
      arrow = "◎";
      headline = nextLeg ? `${leg.mode === "WALK" ? "Push your bike" : "Ride"} to ${leg.to.name}` : `Arrive at ${leg.to.name}`;
      detail = `In ${formatDistance(progress.remainingLegM)}`;
    }
  }

  const offRoute = progress != null && progress.offRouteM > OFF_ROUTE_M;

  return (
    <section className="trip" aria-live="polite">
      {offRoute && <p className="trip-warning">You are {formatDistance(progress.offRouteM)} off the route</p>}
      {gpsError && <p className="trip-warning">{gpsError}</p>}
      <div className="trip-instruction">
        <span className="trip-arrow" aria-hidden="true">
          {arrow}
        </span>
        <div>
          <div className="trip-headline">{headline}</div>
          {detail && <div className="trip-detail">{detail}</div>}
        </div>
      </div>
      <div className="trip-footer">
        <span className="trip-leg">
          <span className="leg-dot" style={{ background: legColor(leg) }} />
          Arrive {formatClock(itinerary.endTime)}
        </span>
        {!following && (
          <button type="button" className="pill" onClick={onRecenter}>
            Recenter
          </button>
        )}
        <button type="button" className="pill" onClick={onEnd}>
          End trip
        </button>
      </div>
      <p className="trip-credit">
        Routes by{" "}
        <a href="https://transitous.org/sources/" target="_blank" rel="noopener">
          Transitous
        </a>
      </p>
    </section>
  );
}
