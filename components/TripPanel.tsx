"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { plan } from "@/lib/api-client";
import type { Itinerary, Place } from "@/lib/contract";
import { formatClock, formatDistance, legColor } from "@/lib/format";
import type { LonLat } from "@/lib/geo";
import {
  buildTrack,
  estimateArrival,
  locate,
  OFF_ROUTE_M,
  SNAP_M,
  STATION_LENGTH_M,
  stepText,
  STEP_NOW_M,
  type Progress,
  type Track,
} from "@/lib/trip";
import type { RiderFix } from "./RouteMap";

/** Off route for this long before a new route is fetched. */
const REROUTE_AFTER_MS = 20_000;
/** At most one new route per minute and five per trip: each one is a Transitous /plan call. */
const REROUTE_GAP_MS = 60_000;
const MAX_REROUTES = 5;
/** Below this speed (about 7 km/h) the GPS course is unreliable, so the compass gives the heading. */
const COURSE_MIN_MPS = 2;

interface Props {
  itinerary: Itinerary;
  destination: Place;
  onPosition: (fix: RiderFix | null) => void;
  /** A new route from the rider's position replaced the current one. */
  onReroute: (itinerary: Itinerary) => void;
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

/** Compass heading in degrees from north, or null. iPhones need the permission asked for in Planner.startTrip. */
function useCompass() {
  const heading = useRef<number | null>(null);
  useEffect(() => {
    const onOrientation = (e: DeviceOrientationEvent) => {
      const ios = (e as DeviceOrientationEvent & { webkitCompassHeading?: number }).webkitCompassHeading;
      if (ios != null && !Number.isNaN(ios)) heading.current = ios;
      else if (e.absolute && e.alpha != null) heading.current = (360 - e.alpha) % 360;
    };
    const absolute = "ondeviceorientationabsolute" in window;
    const event = absolute ? "deviceorientationabsolute" : "deviceorientation";
    window.addEventListener(event, onOrientation as EventListener);
    return () => window.removeEventListener(event, onOrientation as EventListener);
  }, []);
  return heading;
}

type RerouteState = { kind: "idle" } | { kind: "searching" } | { kind: "found" } | { kind: "failed" };

export function TripPanel({ itinerary, destination, onPosition, onReroute, following, onRecenter, onEnd }: Props) {
  const track = useMemo(() => buildTrack(itinerary), [itinerary]);
  // Progress belongs to the route it was measured on; after re-routing, the old one no longer fits.
  const [measured, setMeasured] = useState<{ track: Track; progress: Progress } | null>(null);
  const progress = measured?.track === track ? measured.progress : null;
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [reroute, setReroute] = useState<RerouteState>({ kind: "idle" });
  const compass = useCompass();

  // Refs, so the GPS watch keeps running when a new route arrives.
  const trackRef = useRef(track);
  const legIndexRef = useRef(0);
  const positionRef = useRef<LonLat | null>(null);
  const shownRef = useRef<LonLat | null>(null);
  const movingRef = useRef(false);
  const offSinceRef = useRef<number | null>(null);
  const reroutesRef = useRef({ count: 0, lastAt: 0, inFlight: false });
  const latest = useRef({ onPosition, onReroute, destination });
  latest.current = { onPosition, onReroute, destination };

  useWakeLock();

  useEffect(() => {
    trackRef.current = track;
    legIndexRef.current = 0;
    offSinceRef.current = null;
  }, [track]);

  // The arrival estimate also moves while the rider stands still.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(id);
  }, []);

  async function findNewRoute() {
    const r = reroutesRef.current;
    const from = positionRef.current;
    if (!from || r.inFlight || r.count >= MAX_REROUTES || Date.now() - r.lastAt < REROUTE_GAP_MS) return;
    r.inFlight = true;
    r.count += 1;
    r.lastAt = Date.now();
    setReroute({ kind: "searching" });
    try {
      const { destination: to } = latest.current;
      const res = await plan({ from: { lat: from[1], lon: from[0] }, to: { lat: to.lat, lon: to.lon } });
      const next = res.itineraries[0];
      if (!next) throw new Error("no route");
      latest.current.onReroute(next);
      setReroute({ kind: "found" });
    } catch {
      setReroute({ kind: "failed" });
    } finally {
      r.inFlight = false;
    }
  }
  const findNewRouteRef = useRef(findNewRoute);
  findNewRouteRef.current = findNewRoute;

  useEffect(() => {
    if (!("geolocation" in navigator)) {
      setGpsError("This browser can't share your location.");
      return;
    }
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        const raw: LonLat = [pos.coords.longitude, pos.coords.latitude];
        const current = trackRef.current;
        const p = locate(current, raw, legIndexRef.current, pos.coords.speed);
        legIndexRef.current = p.legIndex;
        positionRef.current = raw;
        setMeasured({ track: current, progress: p });
        setNow(Date.now());
        setGpsError(null);

        const moving = (pos.coords.speed ?? 0) >= COURSE_MIN_MPS;
        movingRef.current = moving;
        const course = pos.coords.heading;
        const heading = moving && course != null && !Number.isNaN(course) ? course : compass.current;
        // Close to the route, draw the rider on the line; GPS wanders a few metres either way.
        const onBikeLeg = current.legs[p.legIndex].leg.mode !== "TRANSIT";
        const shown = onBikeLeg && p.offRouteM <= SNAP_M ? p.point : raw;
        shownRef.current = shown;
        latest.current.onPosition({ position: shown, heading });

        // Off the route on a bike or push leg for a while: fetch a new route from here.
        if (onBikeLeg && p.offRouteM > OFF_ROUTE_M) {
          offSinceRef.current ??= Date.now();
          if (Date.now() - offSinceRef.current >= REROUTE_AFTER_MS) void findNewRouteRef.current();
        } else {
          offSinceRef.current = null;
        }
      },
      (err) => {
        setGpsError(
          err.code === err.PERMISSION_DENIED
            ? "Location is blocked. Allow it for this site in your browser settings to follow the route."
            : "Looking for GPS signal…",
        );
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 },
    );
    return () => {
      navigator.geolocation.clearWatch(id);
      latest.current.onPosition(null);
    };
  }, [compass]);

  // Standing still, the compass keeps turning the arrow. While riding, the GPS
  // course that comes with each fix is steadier, so this stays out of the way.
  useEffect(() => {
    let last: number | null = null;
    const id = setInterval(() => {
      const h = compass.current;
      const position = shownRef.current;
      if (h == null || !position || movingRef.current) return;
      if (last != null && Math.abs(((h - last + 540) % 360) - 180) < 10) return;
      last = h;
      latest.current.onPosition({ position, heading: h });
    }, 1000);
    return () => clearInterval(id);
  }, [compass]);

  // Clear the "new route" note after a while.
  useEffect(() => {
    if (reroute.kind !== "found" && reroute.kind !== "failed") return;
    const id = setTimeout(() => setReroute({ kind: "idle" }), 6000);
    return () => clearTimeout(id);
  }, [reroute]);

  const legIndex = progress?.legIndex ?? 0;
  const leg = itinerary.legs[legIndex];
  const nextLeg = itinerary.legs[legIndex + 1];

  let arrow = "…";
  let headline = "Waiting for your location…";
  let detail = "";
  if (progress) {
    // Still on the platform: before departure and not yet moving along the line (a late train has left once it has).
    if (leg.mode === "TRANSIT" && now < Date.parse(leg.startTime) && progress.alongM <= STATION_LENGTH_M) {
      arrow = "🚆";
      headline = `Take ${leg.lineName ?? "the train"}${leg.headsign ? ` towards ${leg.headsign}` : ""}`;
      detail = `Departs ${formatClock(leg.startTime)} from ${leg.from.name}`;
    } else if (leg.mode === "TRANSIT") {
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

  const arrival = progress ? estimateArrival(track, progress, now) : null;
  const arriveAt = arrival ? new Date(arrival.atMs).toISOString() : itinerary.endTime;
  const offRoute = progress != null && leg.mode !== "TRANSIT" && progress.offRouteM > OFF_ROUTE_M;
  const r = reroutesRef.current;
  const canReroute = reroute.kind !== "searching" && r.count < MAX_REROUTES;

  return (
    <section className="trip" aria-live="polite">
      {reroute.kind === "searching" && <p className="trip-status">Finding a new route from here…</p>}
      {reroute.kind === "found" && <p className="trip-status">New route</p>}
      {reroute.kind === "failed" && <p className="trip-warning">Couldn&apos;t find a new route</p>}
      {offRoute && reroute.kind === "idle" && (
        <p className="trip-warning">You are {formatDistance(progress.offRouteM)} off the route</p>
      )}
      {arrival?.missed && reroute.kind === "idle" && (
        <p className="trip-warning">
          You may miss the {arrival.missed.lineName ?? "train"} at {formatClock(arrival.missed.startTime)}
        </p>
      )}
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
          Arrive {formatClock(arriveAt)}
          {arrival && arrival.delayMin > 0 && <span className="trip-delay">+{arrival.delayMin} min</span>}
        </span>
        {(offRoute || arrival?.missed) && canReroute && (
          <button
            type="button"
            className="pill"
            onClick={() => {
              reroutesRef.current.lastAt = 0;
              void findNewRoute();
            }}
          >
            New route
          </button>
        )}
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
