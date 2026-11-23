"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { askOtherTrains, plan, trainStatus } from "@/lib/api-client";
import type { Itinerary, Leg, OtherTrain, Place } from "@/lib/contract";
import { formatClock, formatDistance, legLabel, shortStationName } from "@/lib/format";
import type { LonLat } from "@/lib/geo";
import type { LogFix } from "@/lib/history";
import { lineStyle } from "@/lib/line-colors";
import { detourText, stationDetours } from "@/lib/station-detour";
import { wantsOtherTrains } from "@/lib/other-trains";
import { boardingPlatform, platformOf, type Platform } from "@/lib/platform";
import { trainCheckDue, trainKey, type TrainCheck } from "@/lib/train-status";
import { boardedTrain, cancelledText, earlierTrain, isOurTrain, missedText, nextTrain, orTrainText } from "@/lib/trip-trains";
import {
  atDestination,
  atDestinationSince,
  BOARDING_M,
  buildTrack,
  estimateArrival,
  hasArrived,
  locate,
  MAX_REROUTES,
  movedOffOnTrain,
  MISSED_AFTER_MS,
  mayReroute,
  nextCountdown,
  offRouteSince,
  OFF_ROUTE_M,
  offRouteText,
  remainingDistanceM,
  rerouteDue,
  SNAP_M,
  stepText,
  STEP_NOW_M,
  TRAIN_SNAP_M,
  tripMoment,
  type Countdown,
  type Moment,
  type Progress,
  type Reroutes,
  type Track,
} from "@/lib/trip";
import { ModeSign, trainName } from "./ItineraryList";
import { PlatformBadge } from "./PlatformBadge";
import type { RiderFix } from "./RouteMap";
import type { WakeState } from "./use-wake-lock";

/** Below this speed (about 7 km/h) the GPS course is unreliable, so the compass gives the heading. */
const COURSE_MIN_MPS = 2;
/** How long the note about a long way round a station stays, from the start of the leg. */
const DETOUR_NOTE_MS = 20_000;
/** A fix older than this (a tunnel, a phone in a pocket), or less precise, leaves the banner to the timetable. */
const FRESH_FIX_MS = 30_000;
const FRESH_FIX_M = 150;

interface Props {
  itinerary: Itinerary;
  destination: Place;
  onPosition: (fix: RiderFix | null) => void;
  /** A new route from the rider's position replaced the current one. */
  onReroute: (itinerary: Itinerary) => void;
  /** Every fix, with where it puts the rider on the route, for the trip history. */
  onFix?: (fix: LogFix) => void;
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

const EXIT_ICON = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <g fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10 4H5.5A1.5 1.5 0 0 0 4 5.5v13A1.5 1.5 0 0 0 5.5 20H10" />
      <path d="M14 8l4 4-4 4M18 12H9" />
    </g>
  </svg>
);

function LineBadge({ line }: { line: Pick<Leg, "lineName" | "transitMode" | "color"> }) {
  const style = lineStyle(line);
  return (
    <span className="trip-line" style={{ background: style.bg, color: style.fg }}>
      {line.lineName ?? "Train"}
    </span>
  );
}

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

export function TripPanel({ itinerary, destination, onPosition, onReroute, onFix, following, onRecenter, wake, onArrive, onEnd }: Props) {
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
  const reroutesRef = useRef<Reroutes>({ count: 0, lastAt: 0, inFlight: false });
  const atDestinationSinceRef = useRef<number | null>(null);
  const lastFixRef = useRef<{ atMs: number; accuracyM: number; speedMps: number | null } | null>(null);
  const endedRef = useRef(false);
  // Trains already asked about at the BVG on this trip: once each, near their station.
  const askedRef = useRef(new Set<string>());
  const [cancelledTrain, setCancelledTrain] = useState<Leg | null>(null);
  // What the BVG said about each train asked about near its station, for its platform.
  const [checks, setChecks] = useState<ReadonlyMap<string, TrainCheck>>(new Map());
  // The trains that go straight to each train leg's get-off station (lib/trip-trains.ts), from
  // one BVG call per train on this trip: near its station, or once it was missed.
  const [trainsTo, setTrainsTo] = useState<ReadonlyMap<string, OtherTrain[]>>(new Map());
  const trainsAskedRef = useRef(new Set<string>());
  // When the rider moved off each train's platform, to tell which train they boarded.
  const [movedAt, setMovedAt] = useState<ReadonlyMap<string, number>>(new Map());
  const progressRef = useRef<Progress | null>(null);
  // The note about a long way round a station: once per leg, as the leg begins (off the train).
  const [detourNote, setDetourNote] = useState<{ text: string; untilMs: number } | null>(null);
  const detourShownRef = useRef(new Set<string>());
  const barRef = useRef<HTMLElement>(null);
  const latest = useRef({ onPosition, onReroute, onArrive, onFix, destination, itinerary });
  latest.current = { onPosition, onReroute, onArrive, onFix, destination, itinerary };

  useEffect(() => {
    trackRef.current = track;
    legIndexRef.current = 0;
    offSinceRef.current = null;
    progressRef.current = null;
    // After re-routing, place the rider on the new route right away instead of waiting for the next fix.
    const position = positionRef.current;
    if (position) {
      const fix = lastFixRef.current;
      const p = locate(track, position, 0, fix?.speedMps, fix?.accuracyM);
      legIndexRef.current = p.legIndex;
      setMeasured({ track, progress: p });
    }
  }, [track]);

  /** The trains to a train leg's get-off station: asked once per train on this trip, shared with an opened leg in the planner. */
  function askTrainsTo(train: Leg) {
    const key = trainKey(train);
    if (!wantsOtherTrains(train) || trainsAskedRef.current.has(key)) return;
    trainsAskedRef.current.add(key);
    void askOtherTrains(train).then((trains) => {
      if (!endedRef.current && trains.length > 0) setTrainsTo((map) => new Map(map).set(key, trains));
    });
  }

  // Near the boarding station, or waiting on the platform: ask the BVG once whether the train runs,
  // and which other trains go to the same get-off station. Silent unless it is cancelled; no new
  // route is fetched by itself.
  useEffect(() => {
    const due = trainCheckDue(track, progress, now, askedRef.current);
    if (!due) return;
    askedRef.current.add(trainKey(due));
    askTrainsTo(due);
    void trainStatus(due).then((check) => {
      if (endedRef.current) return;
      if (check.status === "cancelled") setCancelledTrain(due);
      if (check.platform) setChecks((map) => new Map(map).set(trainKey(due), check));
    });
  }, [track, progress, now]);

  const detours = useMemo(() => stationDetours(itinerary), [itinerary]);
  useEffect(() => {
    if (!progress) return;
    const sides = detours.get(progress.legIndex);
    const key = `${itinerary.legs[progress.legIndex]?.startTime}:${progress.legIndex}`;
    if (!sides || detourShownRef.current.has(key)) return;
    detourShownRef.current.add(key);
    setDetourNote({ text: detourText(sides[0]), untilMs: Date.now() + DETOUR_NOTE_MS });
  }, [detours, itinerary, progress]);

  // A cancelled train no longer on the route (a new route was found) stops being a warning.
  const trainCancelled =
    cancelledTrain !== null && itinerary.legs.some((l) => l.mode === "TRANSIT" && trainKey(l) === trainKey(cancelledTrain));

  // The arrival estimate also moves while the rider stands still. So does re-routing: standing
  // off the route, in a station say, the phone may stop sending fixes.
  useEffect(() => {
    const id = setInterval(() => {
      const now = Date.now();
      setNow(now);
      if (rerouteDue(offSinceRef.current, reroutesRef.current, now)) void findNewRouteRef.current();
    }, 5_000);
    return () => clearInterval(id);
  }, []);

  /** `asked`: the rider tapped New route. */
  async function findNewRoute(asked = false) {
    const r = reroutesRef.current;
    const from = positionRef.current;
    if (!from || !mayReroute(r, Date.now(), asked)) return;
    r.inFlight = true;
    r.count += 1;
    r.lastAt = Date.now();
    setReroute({ kind: "searching" });
    try {
      const { destination: to } = latest.current;
      // A ride without trains stays without them: "Bike only" doesn't turn into a train ride.
      const bikeOnly = !latest.current.itinerary.legs.some((l) => l.mode === "TRANSIT");
      const res = await plan({ from: { lat: from[1], lon: from[0] }, to: { lat: to.lat, lon: to.lon }, ...(bikeOnly ? { bikeOnly } : {}) });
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
        const p = locate(current, raw, legIndexRef.current, pos.coords.speed, pos.coords.accuracy);
        legIndexRef.current = p.legIndex;
        // Moving off the platform: the time tells which train the rider took.
        if (movedOffOnTrain(current, progressRef.current, p, pos.coords.speed)) {
          const key = trainKey(current.legs[p.legIndex].leg);
          const at = Date.now();
          setMovedAt((map) => (map.has(key) ? map : new Map(map).set(key, at)));
        }
        progressRef.current = p;
        positionRef.current = raw;
        lastFixRef.current = { atMs: Date.now(), accuracyM: pos.coords.accuracy, speedMps: pos.coords.speed };
        setMeasured({ track: current, progress: p });
        setNow(Date.now());
        setGpsError(null);
        latest.current.onFix?.({ at: raw, accuracyM: pos.coords.accuracy, ms: Date.now(), legIndex: p.legIndex, alongM: p.alongM });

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
        offSinceRef.current = offRouteSince(offSinceRef.current, current, p, Date.now(), {
          accuracyM: pos.coords.accuracy,
          speedMps: pos.coords.speed,
        });
        if (rerouteDue(offSinceRef.current, reroutesRef.current, Date.now())) void findNewRouteRef.current();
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

  // The bar grows with New route and with longer notes; the weather chip sits above it (--trip-bar-h in the CSS).
  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const root = document.documentElement.style;
    const observer = new ResizeObserver(() => root.setProperty("--trip-bar-h", `${bar.offsetHeight}px`));
    observer.observe(bar);
    return () => {
      observer.disconnect();
      root.removeProperty("--trip-bar-h");
    };
  }, []);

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

  const fix = lastFixRef.current;
  const gps = { fresh: fix !== null && now - fix.atMs < FRESH_FIX_MS && fix.accuracyM <= FRESH_FIX_M, speedMps: fix?.speedMps };
  const moment: Moment = tripMoment(track, progress, now, gps);

  // Banner: Apple/Google style, in a colour of its own for each moment of the trip, so
  // a change is noticed: green riding, blue waiting, dark on the train, orange to get off.
  // The big line says what matters now, the small line where and when.
  let icon: React.ReactNode = "…";
  let big = "Waiting for your location…";
  let small = "";
  let pulse = false;
  // The train's platform, shown big while waiting and on the way to the station; nothing when unknown.
  let platform: Platform | null = null;
  // Another train than planned, under the waiting banner ("or S5 in 2 min · …").
  let orTrain = "";
  // The arrival of another train than planned, boarded or awaited: the trip's arrival follows it.
  let trainEndMs: number | undefined;
  const platformFor = (train: Leg) => boardingPlatform(train, checks.get(trainKey(train)));
  const towards = (l: Leg) => (l.headsign ? `towards ${l.headsign}` : "");
  const trainsFor = (train: Leg) => trainsTo.get(trainKey(train)) ?? [];
  const badgeOf = (t: OtherTrain) => <LineBadge line={{ lineName: t.line, transitMode: t.mode }} />;
  if (moment.kind === "waiting") {
    const { leg: train } = moment;
    const trains = trainsFor(train);
    const oursCancelled =
      (trainCancelled && trainKey(cancelledTrain!) === trainKey(train)) || trains.some((t) => t.cancelled && isOurTrain(train, t));
    // Still on the platform a minute after the planned time, or the train is cancelled: the next
    // train to the same get-off station, which may be ours, late.
    const overdue = now >= moment.startMs + MISSED_AFTER_MS;
    const next = overdue || oursCancelled ? nextTrain(train, trains, now, oursCancelled) : null;
    if (next && !isOurTrain(train, next)) {
      const leavesMs = Date.parse(next.time);
      const minutes = Math.ceil((leavesMs - now) / 60_000);
      icon = badgeOf(next);
      big = minutes > 1 ? `Train in ${minutes} min` : now < leavesMs ? "Train arriving" : "Train due now";
      small = [`Next to ${shortStationName(train.to.name)}`, next.arrival && `arr. ${formatClock(next.arrival)}`]
        .filter(Boolean)
        .join(" · ");
      platform = next.track ? platformOf(next.track, next.scheduledTrack) : null;
      pulse = minutes <= 1;
      if (next.arrival) trainEndMs = Date.parse(next.arrival);
    } else {
      // Ours, late by the BVG: its live time.
      const startMs = next ? Date.parse(next.time) : moment.startMs;
      const minutes = Math.ceil((startMs - now) / 60_000);
      icon = <LineBadge line={train} />;
      big = minutes > 1 ? `Train in ${minutes} min` : now < startMs ? "Train arriving" : "Train due now";
      small = [towards(train), `from ${train.from.name}`].filter(Boolean).join(" · ");
      if (now >= moment.startMs) small = `Planned ${formatClock(train.startTime)} · ${small}`;
      platform = platformFor(train);
      pulse = minutes <= 1;
      const earlier = overdue ? null : earlierTrain(train, trains, now);
      if (earlier) orTrain = orTrainText(earlier, now);
    }
  } else if (moment.kind === "on-train") {
    const { leg: train, stopsLeft, minutes } = moment;
    const moved = movedAt.get(trainKey(train));
    const boarded = moved === undefined ? null : boardedTrain(train, trainsFor(train), moved);
    icon = boarded ? badgeOf(boarded) : <LineBadge line={train} />;
    if (boarded?.arrival) trainEndMs = Date.parse(boarded.arrival);
    big = `Get off at ${train.to.name}`;
    small =
      stopsLeft === null
        ? `${minutes} min · at ${formatClock(new Date(moment.arrivalMs).toISOString())}`
        : `${stopsLeft} ${stopsLeft === 1 ? "stop" : "stops"} · ${minutes} min`;
  } else if (moment.kind === "get-off") {
    icon = <span className="trip-exit">{EXIT_ICON}</span>;
    big = moment.here ? "Get off here" : "Get off at the next stop";
    small = moment.leg.to.name;
    pulse = true;
  } else if (progress) {
    const step = progress.nextStep && progress.distanceToNextStepM != null ? stepText(progress.nextStep) : null;
    if (step && progress.distanceToNextStepM != null) {
      icon = step.arrow;
      big = progress.distanceToNextStepM <= STEP_NOW_M ? "Now" : formatDistance(progress.distanceToNextStepM);
      small = step.text;
    } else {
      icon = nextLeg ? "↑" : "◎";
      big = formatDistance(progress.remainingLegM);
      small = nextLeg ? `${leg.mode === "WALK" ? "Push your bike" : "Ride"} to ${leg.to.name}` : `Arrive at ${leg.to.name}`;
      if (nextLeg?.mode === "TRANSIT") platform = platformFor(nextLeg);
    }
  }

  const arrival = progress ? estimateArrival(track, progress, now, gps, trainEndMs) : null;
  // Missed a train on the way to its station: which trains go there instead (one BVG call, once).
  const missedNow = arrival?.missed && now > Date.parse(arrival.missed.startTime) + MISSED_AFTER_MS ? arrival.missed : null;
  const missedKey = missedNow ? trainKey(missedNow) : null;
  useEffect(() => {
    if (missedNow) askTrainsTo(missedNow);
  }, [missedKey]);
  const afterMissed = missedNow ? nextTrain(missedNow, trainsFor(missedNow), arrival?.missedReachMs ?? now, true) : null;
  const insteadOfCancelled = trainCancelled && cancelledTrain ? nextTrain(cancelledTrain, trainsFor(cancelledTrain), now, true) : null;
  const arriveAt = arrival ? new Date(arrival.atMs).toISOString() : itinerary.endTime;
  const minutesLeft = Math.max(0, Math.round(((arrival?.atMs ?? Date.parse(itinerary.endTime)) - now) / 60_000));
  const kmLeft = (progress ? remainingDistanceM(track, progress) : track.legs.reduce((sum, l) => sum + l.lengthM, 0)) / 1000;
  const offRoute = progress != null && leg.mode !== "TRANSIT" && progress.offRouteM > OFF_ROUTE_M;
  const r = reroutesRef.current;
  const canReroute = reroute.kind !== "searching" && r.count < MAX_REROUTES;

  return (
    <>
      <section className={`trip-banner moment-${trainCancelled ? "cancelled" : moment.kind}${pulse ? " pulse" : ""}`} aria-live="polite">
        {trainCancelled && cancelledTrain && (
          <p className="trip-cancelled" role="alert">
            {insteadOfCancelled
              ? cancelledText(cancelledTrain, insteadOfCancelled)
              : `Your ${trainName(cancelledTrain)} is cancelled. Tap New route.`}
          </p>
        )}
        <div className="trip-instruction">
          {typeof icon === "string" ? (
            <span className="trip-arrow" aria-hidden="true">
              {icon}
            </span>
          ) : (
            icon
          )}
          <div>
            <div className="trip-big">{big}</div>
            {small && <div className="trip-small">{small}</div>}
            {platform && (
              <div className="trip-platform">
                <PlatformBadge platform={platform} />
              </div>
            )}
            {orTrain && <div className="trip-small trip-or">{orTrain}</div>}
          </div>
        </div>
        {progress && moment.kind === "riding" && <CountdownLine countdown={nextCountdown(track, progress, now, gps)} />}
        {detourNote && now < detourNote.untilMs && moment.kind === "riding" && <p className="trip-note">{detourNote.text}</p>}
        {reroute.kind === "searching" && <p className="trip-note">Finding a new route from here…</p>}
        {reroute.kind === "found" && <p className="trip-note">New route</p>}
        {reroute.kind === "failed" && <p className="trip-note warn">Couldn&apos;t find a new route</p>}
        {offRoute && reroute.kind === "idle" && <p className="trip-note warn">{offRouteText(progress.offRouteM, r)}</p>}
        {arrival?.missed && reroute.kind === "idle" && (
          <p className="trip-note warn">
            {/* Once it has left by the timetable, say so, with the next train to the same station when the BVG knows one. */}
            {missedNow && afterMissed ? (
              missedText(missedNow, afterMissed)
            ) : (
              <>
                {missedNow ? "You missed" : "You may miss"} the {arrival.missed.lineName ?? "train"} at{" "}
                {formatClock(arrival.missed.startTime)}
              </>
            )}
          </p>
        )}
        {gpsError && <p className="trip-note warn">{gpsError}</p>}
        {wake === "needs-tap" && <p className="trip-note warn">Tap the screen once to keep it on</p>}
        {wake === "refused" && <p className="trip-note warn">Your phone won&apos;t keep the screen on. Is Low Power Mode on?</p>}
      </section>

      <section className="trip-bar" ref={barRef}>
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
          {(offRoute || arrival?.missed || trainCancelled) && canReroute && (
            <button
              type="button"
              className="pill"
              onClick={() => {
                void findNewRoute(true);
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
          </a>{" "}
          · Weather by{" "}
          <a href="https://open-meteo.com/" target="_blank" rel="noopener">
            Open-Meteo
          </a>
        </p>
      </section>
    </>
  );
}
