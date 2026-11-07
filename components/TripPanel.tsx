"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { plan } from "@/lib/api-client";
import type { Itinerary, Leg, Place } from "@/lib/contract";
import { formatClock, formatDistance, legLabel } from "@/lib/format";
import type { LonLat } from "@/lib/geo";
import { lineStyle } from "@/lib/line-colors";
import {
  atDestination,
  atDestinationSince,
  BOARDING_M,
  buildTrack,
  estimateArrival,
  hasArrived,
  locate,
  nextCountdown,
  OFF_ROUTE_M,
  remainingDistanceM,
  SNAP_M,
  stepText,
  STEP_NOW_M,
  TRAIN_SNAP_M,
  waitingForTrain,
  type Countdown,
  type Progress,
  type Track,
} from "@/lib/trip";
import { ModeSign } from "./ItineraryList";
import type { RiderFix } from "./RouteMap";
import type { WakeState } from "./use-wake-lock";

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
  wake: WakeState;
  /** The rider reached the destination. */
  onArrive: () => void;
  onEnd: () => void;
}

/** iPhones only give compass readings after asking, and only from a tap. */
export async function askCompassPermission(): Promise<void> {
  const request = (DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> }).requestPermission;
  try {
    await request?.call(DeviceOrientationEvent);
  } catch {
    // Declined, or not from a tap: the arrow follows the GPS course while riding.
  }
}

/** Compass heading in degrees from north, or null. iPhones need the permission asked for in Planner.startTrip. */
function useCompass() {
  const heading = useRef<number | null>(null);
  useEffect(() => {
    // The trip page was loaded after that permission was given; an iPhone may want it confirmed by a tap again.
    const onTap = () => void askCompassPermission();
    document.addEventListener("click", onTap, { once: true });
    return () => document.removeEventListener("click", onTap);
  }, []);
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

const BIKE_ICON = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="5.5" cy="16.5" r="3.5" />
      <circle cx="18.5" cy="16.5" r="3.5" />
      <path d="M5.5 16.5 9.5 9h6l3 7.5M9.5 9 8.5 6.5H6.5M15.5 9l-5 7.5H5.5" />
    </g>
  </svg>
);

const CLOCK_ICON = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7v5l3 2" />
    </g>
  </svg>
);

function minutesText(minutes: number): string {
  return minutes === 0 ? "now" : `in ${minutes} min`;
}

/** The next thing that counts, in one line: the web version of a Dynamic Island. */
function CountdownLine({ countdown }: { countdown: Countdown }) {
  if (countdown.kind === "departure" || countdown.kind === "get-off") {
    const what = countdown.kind === "departure" ? "Leaves" : "Get off";
    return (
      <div className="trip-countdown">
        {CLOCK_ICON}
        <b>
          {what} {minutesText(countdown.minutes)}
        </b>
      </div>
    );
  }
  const time = countdown.minutes === 0 ? "Under a minute" : `${countdown.minutes} min`;
  if (countdown.kind === "to-destination") {
    return (
      <div className="trip-countdown">
        {BIKE_ICON}
        <b>{time}</b>
        <span>to your destination</span>
      </div>
    );
  }
  const { line, missed } = countdown;
  const style = lineStyle(line);
  return (
    <div className={missed ? "trip-countdown missed" : "trip-countdown"}>
      {BIKE_ICON}
      <b>{time}</b>
      <span>to the station</span>
      <span className="chip-group trip-countdown-line">
        <ModeSign leg={line} />
        <span className="chip" style={{ background: style.bg, color: style.fg }}>
          {legLabel(line)}
        </span>
      </span>
    </div>
  );
}

export function TripPanel({ itinerary, destination, onPosition, onReroute, following, onRecenter, wake, onArrive, onEnd }: Props) {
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
  const atDestinationSinceRef = useRef<number | null>(null);
  const endedRef = useRef(false);
  const latest = useRef({ onPosition, onReroute, onArrive, destination });
  latest.current = { onPosition, onReroute, onArrive, destination };

  useEffect(() => {
    trackRef.current = track;
    legIndexRef.current = 0;
    offSinceRef.current = null;
    // After re-routing, place the rider on the new route right away instead of waiting for the next fix.
    const position = positionRef.current;
    if (position) {
      const p = locate(track, position, 0);
      legIndexRef.current = p.legIndex;
      setMeasured({ track, progress: p });
    }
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
      // The trip ended while searching: a late answer must not bring it back.
      if (endedRef.current) return;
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
        const shown = p.offRouteM <= (onBikeLeg ? SNAP_M : TRAIN_SNAP_M) ? p.point : raw;
        shownRef.current = shown;
        latest.current.onPosition({ position: shown, heading });

        const { lat, lon } = latest.current.destination;
        const there = atDestination(current, p, [lon, lat], raw, pos.coords.accuracy, pos.coords.speed);
        atDestinationSinceRef.current = atDestinationSince(atDestinationSinceRef.current, there, Date.now());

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

  useEffect(() => {
    endedRef.current = false;
    return () => {
      endedRef.current = true;
    };
  }, []);

  // Checked by the clock too: a phone lying still may stop sending positions.
  useEffect(() => {
    const id = setInterval(() => {
      if (hasArrived(atDestinationSinceRef.current, Date.now())) latest.current.onArrive();
    }, 1000);
    return () => clearInterval(id);
  }, []);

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

  // Banner: Apple/Google style. The big line is the distance to the next turn
  // (or the train), the small line says what to do there.
  let arrow = "…";
  let line: Leg | null = null;
  let big = "Waiting for your location…";
  let small = "";
  const towards = (l: Leg) => (l.headsign ? `towards ${l.headsign}` : "");
  if (progress) {
    if (waitingForTrain(leg, progress, now)) {
      line = leg;
      big = towards(leg) || "Board here";
      small = `Departs ${formatClock(leg.startTime)} from ${leg.from.name}`;
    } else if (leg.mode === "TRANSIT") {
      line = leg;
      big = `Get off at ${leg.to.name}`;
      small = `at ${formatClock(leg.endTime)}${leg.headsign ? ` · towards ${leg.headsign}` : ""}`;
    } else if (nextLeg?.mode === "TRANSIT" && progress.remainingLegM < BOARDING_M) {
      line = nextLeg;
      big = towards(nextLeg) || "Board here";
      small = `Departs ${formatClock(nextLeg.startTime)} from ${nextLeg.from.name}`;
    } else if (progress.nextStep && progress.distanceToNextStepM != null) {
      const step = stepText(progress.nextStep);
      arrow = step.arrow;
      big = progress.distanceToNextStepM <= STEP_NOW_M ? "Now" : formatDistance(progress.distanceToNextStepM);
      small = step.text;
    } else {
      arrow = nextLeg ? "↑" : "◎";
      big = formatDistance(progress.remainingLegM);
      small = nextLeg ? `${leg.mode === "WALK" ? "Push your bike" : "Ride"} to ${leg.to.name}` : `Arrive at ${leg.to.name}`;
    }
  }

  const arrival = progress ? estimateArrival(track, progress, now) : null;
  const arriveAt = arrival ? new Date(arrival.atMs).toISOString() : itinerary.endTime;
  const minutesLeft = Math.max(0, Math.round(((arrival?.atMs ?? Date.parse(itinerary.endTime)) - now) / 60_000));
  const kmLeft = (progress ? remainingDistanceM(track, progress) : track.legs.reduce((sum, l) => sum + l.lengthM, 0)) / 1000;
  const offRoute = progress != null && leg.mode !== "TRANSIT" && progress.offRouteM > OFF_ROUTE_M;
  const r = reroutesRef.current;
  const canReroute = reroute.kind !== "searching" && r.count < MAX_REROUTES;
  const badge = line ? lineStyle(line) : null;

  return (
    <>
      <section className="trip-banner" aria-live="polite">
        <div className="trip-instruction">
          {line && badge ? (
            <span className="trip-line" style={{ background: badge.bg, color: badge.fg }}>
              {line.lineName ?? "Train"}
            </span>
          ) : (
            <span className="trip-arrow" aria-hidden="true">
              {arrow}
            </span>
          )}
          <div>
            <div className="trip-big">{big}</div>
            {small && <div className="trip-small">{small}</div>}
          </div>
        </div>
        {progress && <CountdownLine countdown={nextCountdown(track, progress, now)} />}
        {reroute.kind === "searching" && <p className="trip-note">Finding a new route from here…</p>}
        {reroute.kind === "found" && <p className="trip-note">New route</p>}
        {reroute.kind === "failed" && <p className="trip-note warn">Couldn&apos;t find a new route</p>}
        {offRoute && reroute.kind === "idle" && (
          <p className="trip-note warn">You are {formatDistance(progress.offRouteM)} off the route</p>
        )}
        {arrival?.missed && reroute.kind === "idle" && (
          <p className="trip-note warn">
            You may miss the {arrival.missed.lineName ?? "train"} at {formatClock(arrival.missed.startTime)}
          </p>
        )}
        {gpsError && <p className="trip-note warn">{gpsError}</p>}
        {wake === "needs-tap" && <p className="trip-note warn">Tap the screen once to keep it on</p>}
        {wake === "refused" && <p className="trip-note warn">Your phone won&apos;t keep the screen on. Is Low Power Mode on?</p>}
      </section>

      <section className="trip-bar">
        <div className="trip-stats">
          <div>
            <b className={arrival && arrival.delayMin > 0 ? "late" : undefined}>{formatClock(arriveAt)}</b>
            <span>{arrival && arrival.delayMin > 0 ? `arrival · +${arrival.delayMin} min` : "arrival"}</span>
          </div>
          <div>
            <b>{minutesLeft}</b>
            <span>min</span>
          </div>
          <div>
            <b>{kmLeft < 10 ? kmLeft.toFixed(1) : Math.round(kmLeft)}</b>
            <span>km</span>
          </div>
        </div>
        <div className="trip-actions">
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
          <button type="button" className="exit" onClick={onEnd}>
            End
          </button>
        </div>
        <p className="trip-credit">
          Routes by{" "}
          <a href="https://transitous.org/sources/" target="_blank" rel="noopener">
            Transitous
          </a>
        </p>
      </section>
    </>
  );
}
