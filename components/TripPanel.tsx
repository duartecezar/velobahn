"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiRequestError, askOtherTrains, elevatorStatus, plan, trainStatus, transitStations } from "@/lib/api-client";
import type { BoardAt, ElevatorOut, Itinerary, Leg, OtherTrain, Place, StationCheck } from "@/lib/contract";
import { formatClock, formatDistance, legLabel, shortStationName } from "@/lib/format";
import { distanceM, type LonLat } from "@/lib/geo";
import type { LogFix } from "@/lib/history";
import { lineStyle } from "@/lib/line-colors";
import { detourText, stationDetours } from "@/lib/station-detour";
import { OTHER_TRAINS_FROM_MS, wantsOtherTrains } from "@/lib/other-trains";
import {
  breakQuestion,
  KEEP_GOING_MS,
  LONG_HIDDEN_MS,
  mayBeOnBreak,
  pausedText,
  rerouteOnResume,
  stoppedForMs,
  trainAhead,
  tripNowMs,
  WATCH_START,
  watchFix,
  type TripClock,
  type Watch,
} from "@/lib/trip-pause";
import { boardAtText, boardingPlatform, platformOf, type Platform } from "@/lib/platform";
import { FAR_TURN_M, maneuverDistance, maneuverOf, type Glyph } from "@/lib/maneuver";
import { rerouteOption } from "@/lib/profiles";
import { ELEVATOR_CHECK_MS, elevatorLines, newlyOut, outOfServiceText, rerouteOptions, stationLegs } from "@/lib/elevator-mode";
import { nextShown, type Shown } from "@/lib/rider-position";
import { spokenAlertsOn, type Settings } from "@/lib/settings";
import { primeSpeech, speak, stopSpeaking } from "@/lib/speech";
import { nextStationAhead, otherTrainText, stayedOnText, TRAIN_MPS } from "@/lib/stayed-on";
import { momentTrain, phraseOf, rideKey, SpokenAlerts, spokenStationName, type PhraseKind } from "@/lib/spoken-alerts";
import { onTrainText, sentence, takeTrainText, TripAnnouncer, type Say } from "@/lib/trip-announce";
import { ticketNote, ticketOnRoute } from "@/lib/bike-ticket";
import { trainCheckDue, trainKey, type TrainCheck } from "@/lib/train-status";
import {
  cancelledText,
  cancelledWarning,
  earlierTrain,
  isOurTrain,
  leftAtMs,
  mergeTrains,
  missedInStation,
  missedText,
  nextTrain,
  offeredTrains,
  orTrainText,
  ourTrainGone,
  rolledOnTrain,
  trainsAskDue,
  trainsToCome,
  trainTaken,
  type TrainsAsked,
} from "@/lib/trip-trains";
import {
  arrivalDelta,
  atDestination,
  atDestinationPaused,
  buildTrack,
  type Countdown,
  endNeedsConfirm,
  estimateArrival,
  fixTimeMs,
  gpsOf,
  hasArrived,
  locate,
  mayReroute,
  MISSED_AFTER_MS,
  type Moment,
  movedOffOnTrain,
  nextCountdown,
  OFF_ROUTE_M,
  offRouteProgress,
  offRouteText,
  ON_ROUTE,
  ON_TRAIN_MPS,
  onAnotherTrain,
  PAUSED_ARRIVE_AFTER_MS,
  PRECISE_FIX_M,
  type Progress,
  remainingDistanceM,
  rerouteDue,
  type Reroutes,
  STATION_LENGTH_M,
  stayedOn,
  stepText,
  surelyOffM,
  type Track,
  tripMoment,
} from "@/lib/trip";
import {
  bannerSpoken,
  noticesKey,
  noticesOfCheck,
  noticeTitle,
  REPLACEMENT_BIKES,
  replacementText,
  replacementTitle,
  updatedText,
  type TrainNotices,
} from "@/lib/train-notices";
import { ModeSign, trainName } from "./ItineraryList";
import { ManeuverGlyph } from "./ManeuverGlyph";
import { PlatformBadge } from "./PlatformBadge";
import type { RiderFix } from "./RouteMap";
import type { WakeState } from "./use-wake-lock";

/** How long the note about a long way round a station stays, from the start of the leg. */
/** Below this much room the banner's notice pins nothing: everything scrolls with it (D2). */
const SHORT_BANNER_PX = 176;
const DETOUR_NOTE_MS = 20_000;
/** The bike ticket's line shows this long after Start (P7), then never nags again. */
const TICKET_NOTE_MS = 20_000;
/** A reroute's search gives up after this: one stuck on a poor connection would block every later one. */
const REROUTE_WAIT_MS = 40_000;

interface Props {
  settings: Settings;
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
  /** The rider reached the destination; while paused, at the time given (lib/trip.ts, atDestinationPaused). */
  onArrive: (whilePaused?: { atMs: number }) => void;
  onEnd: () => void;
  /** When the trip started, its planned duration and its pauses (lib/trip-pause.ts). */
  clock: TripClock;
  onPause: () => void;
  onResume: () => void;
  /** Elevators out of service found on the way (DB FaSta), for the map; empty again with a new route. */
  onElevatorsOut?: (elevators: ElevatorOut[]) => void;
  /** The trains that already asked for a new route on this trip, as saved with it (a reload). */
  rerouted?: readonly string[];
  /** A train asked for a new route (stayed on, another train): to save with the trip. */
  onTrainRerouted?: (key: string) => void;
  /** The trains taken instead of the planned ones, by the planned train's key: for the map (BUG-082). */
  onTrainsTaken?: (taken: ReadonlyMap<string, OtherTrain>) => void;
  /** The BVG's warnings for the first train, from the check at Start; not kept over a reload. */
  startNotice?: TrainNotices | null;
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

const PAUSE_ICON = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <g fill="currentColor">
      <rect x="6.5" y="5" width="3.8" height="14" rx="1.2" />
      <rect x="13.7" y="5" width="3.8" height="14" rx="1.2" />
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

export function TripPanel({
  settings,
  itinerary,
  destination,
  onPosition,
  onReroute,
  onFix,
  following,
  onRecenter,
  wake,
  onArrive,
  onEnd,
  clock,
  onPause,
  onResume,
  onElevatorsOut,
  rerouted,
  onTrainRerouted,
  onTrainsTaken,
  startNotice,
}: Props) {
  const track = useMemo(() => buildTrack(itinerary), [itinerary]);
  // Progress belongs to the route it was measured on; after re-routing, the old one no longer fits.
  const [measured, setMeasured] = useState<{ track: Track; progress: Progress; position: LonLat } | null>(null);
  const progress = measured?.track === track ? measured.progress : null;
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [reroute, setReroute] = useState<RerouteState>({ kind: "idle" });
  // "You stayed on: new route from X" or "You're on another train: …", while that new route is sought
  // and just after (lib/stayed-on.ts).
  const [stayedOnNote, setStayedOnNote] = useState<string | null>(null);
  // The trains the rider was found staying on, or not on, by trainKey: one new route each, across a
  // reload too (the saved trip keeps those that asked).
  const stayedOnRef = useRef(new Set<string>(rerouted));
  const compass = useCompass();

  // Refs, so the GPS watch keeps running when a new route arrives.
  const trackRef = useRef(track);
  const legIndexRef = useRef(0);
  const positionRef = useRef<LonLat | null>(null);
  const shownRef = useRef<LonLat | null>(null);
  const drawnRef = useRef<Shown | null>(null);
  const movingRef = useRef(false);
  // Leaving the route, arriving and standing still, from fix to fix; nothing while paused.
  const watchRef = useRef<Watch>(WATCH_START);
  const reroutesRef = useRef<Reroutes>({ lastAt: 0, inFlight: false, noneLeft: false });
  const rerouteAbortRef = useRef<AbortController | null>(null);
  const liftsAbortRef = useRef<AbortController | null>(null);
  const resumeEpochRef = useRef(0);
  const paused = clock.pausedAt !== undefined;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  // "Taking a break?" stays away until then, after Keep going; and when the page last came back.
  const [quietUntil, setQuietUntil] = useState(0);
  // End tapped away from the destination: "End the trip here?" until answered.
  const [confirmEnd, setConfirmEnd] = useState(false);
  const visibleSinceRef = useRef(0);
  const lastFixRef = useRef<{ atMs: number; accuracyM: number; speedMps: number | null } | null>(null);
  const endedRef = useRef(false);
  // Trains already asked about at the BVG on this trip: once each, near their station.
  const askedRef = useRef(new Set<string>());
  const [cancelledTrain, setCancelledTrain] = useState<Leg | null>(null);
  // What the BVG said about each train asked about near its station, for its platform.
  const [checks, setChecks] = useState<ReadonlyMap<string, TrainCheck>>(new Map());
  // The trains that go straight to each train leg's get-off station (lib/trip-trains.ts), from
  // bounded BVG calls per train on this trip: near its station, or once it was missed.
  const [trainsTo, setTrainsTo] = useState<ReadonlyMap<string, OtherTrain[]>>(new Map());
  const trainsAskedRef = useRef(new Map<string, TrainsAsked>());
  // When the rider moved off each train's platform, to tell which train they boarded.
  const [movedAt, setMovedAt] = useState<ReadonlyMap<string, number>>(new Map());
  // Another train than planned, once known to be the one boarded: kept, so it doesn't flip back.
  const [boardedOn, setBoardedOn] = useState<ReadonlyMap<string, OtherTrain>>(new Map());
  // When the rider was found still in each train's boarding station after it left: missed, until they move off.
  const [missedOn, setMissedOn] = useState<ReadonlyMap<string, number>>(new Map());
  const progressRef = useRef<Progress | null>(null);
  // The train types the rider leaves out, and their bike ticket, as when the trip began.
  const { avoid } = settings;
  // The note about a long way round a station: once per leg, as the leg begins (off the train).
  const [detourNote, setDetourNote] = useState<{ text: string; untilMs: number } | null>(null);
  const detourShownRef = useRef(new Set<string>());
  const barRef = useRef<HTMLElement>(null);
  // A question above the bar ("End the trip here?", "Taking a break?") pushes the map buttons up by
  // its height, so they never sit under it (--trip-question-space in the CSS). React 19 runs the
  // returned cleanup when the question goes away.
  const questionRef = useCallback((question: HTMLElement | null) => {
    if (!question) return;
    const root = document.documentElement.style;
    const observer = new ResizeObserver(() => root.setProperty("--trip-question-space", `${question.offsetHeight + 10}px`));
    observer.observe(question);
    return () => {
      observer.disconnect();
      root.removeProperty("--trip-question-space");
    };
  }, []);
  const latest = useRef({ onPosition, onReroute, onArrive, onFix, onTrainRerouted, destination, itinerary, settings });
  latest.current = { onPosition, onReroute, onArrive, onFix, onTrainRerouted, destination, itinerary, settings };

  useEffect(() => {
    trackRef.current = track;
    legIndexRef.current = 0;
    watchRef.current = { ...watchRef.current, offRoute: ON_ROUTE };
    progressRef.current = null;
    // After re-routing, place the rider on the new route right away instead of waiting for the next fix.
    const position = positionRef.current;
    if (position) {
      const fix = lastFixRef.current;
      const p = locate(track, position, 0, fix?.speedMps, fix?.accuracyM);
      legIndexRef.current = p.legIndex;
      setMeasured({ track, progress: p, position });
    }
  }, [track]);

  /**
   * The trains to a train leg's get-off station: asked once per train on this trip, again after an
   * empty answer, and while the rider lets trains go and fewer than 2 are left to come
   * (lib/trip-trains.ts, trainsAskDue). The first list starts 5 min before now or the planned
   * train, whichever is earlier; a later one 5 min before now. Each answer is added to the list.
   */
  function askTrainsTo(train: Leg, waiting = false) {
    const key = trainKey(train);
    if (!wantsOtherTrains(train)) return;
    const known = trainsTo.get(key);
    // A list in hand is only refreshed for a rider still waiting at the station.
    if (known && !waiting) return;
    const nowMs = Date.now();
    if (!trainsAskDue(trainsAskedRef.current.get(key), known ? trainsToCome(known, nowMs) : null, nowMs)) return;
    const asked = trainsAskedRef.current.get(key);
    trainsAskedRef.current.set(key, { asks: (asked?.asks ?? 0) + 1, lastMs: nowMs });
    const fromMs = (known ? nowMs : Math.min(nowMs, Date.parse(train.startTime))) - OTHER_TRAINS_FROM_MS;
    void askOtherTrains(train, fromMs).then((trains) => {
      if (endedRef.current || trains.length === 0) return;
      setTrainsTo((map) => new Map(map).set(key, mergeTrains(map.get(key) ?? [], trains)));
    });
  }

  // Near the boarding station, or waiting on the platform: ask the BVG once whether the train runs,
  // and which other trains go to the same get-off station. Silent unless it is cancelled; no new
  // route is fetched by itself.
  useEffect(() => {
    if (paused) return;
    const due = trainCheckDue(track, progress, now, askedRef.current);
    if (!due) return;
    askedRef.current.add(trainKey(due));
    askTrainsTo(due);
    void trainStatus(due).then((check) => {
      if (endedRef.current) return;
      if (check.status === "cancelled") setCancelledTrain(due);
      if (check.platform) setChecks((map) => new Map(map).set(trainKey(due), check));
      // D1: a bus known to replace it; a known answer without one (running, cancelled) supersedes an
      // earlier one. Unknown without the flag adds nothing: a missing train is never taken for a bus.
      const key = trainKey(due);
      if (check.replacementBus) setReplaced(key);
      else if (check.status !== "unknown") {
        // The train runs (or is cancelled) after all: its bus and the bus warning go in the same
        // update, OK tapped or not. Another train's notice stays; one from this answer follows.
        setReplaced((known) => (known === key ? null : known));
        setNotice((shown) => (shown?.replacementBus && trainKey(shown.leg) === key ? null : shown));
      }
      const banner = noticesOfCheck(due, check);
      if (banner) showNotice(banner);
    });
  }, [track, progress, now, paused]);

  // The BVG's warnings for a train (lib/train-notices.ts), or the bus that replaces it, from the
  // checks above and the one at Start: one train's at a time, the next train's replacing them,
  // the same ones never twice.
  const [notice, setNotice] = useState<TrainNotices | null>(startNotice ?? null);
  // The train a bus replaces (D1), apart from its notice, which OK dismisses: while the rider waits
  // for it, the banner says "Check at …", never "Take the …". In memory only, as the notices.
  const [replaced, setReplaced] = useState<string | null>(startNotice?.replacementBus ? trainKey(startNotice.leg) : null);
  const [noticeMore, setNoticeMore] = useState(false);
  // D2: OK gives focus back to the instruction; More shows the first new paragraph's start.
  const noticeRef = useRef<HTMLDivElement>(null);
  // D2: the banner's room (its max-height, from the CSS) under SHORT_BANNER_PX: nothing pinned.
  const bannerRef = useRef<HTMLElement>(null);
  const [short, setShort] = useState(false);
  useEffect(() => {
    const banner = bannerRef.current;
    if (!banner || typeof ResizeObserver === "undefined") return;
    const measure = () => setShort(parseFloat(getComputedStyle(banner).maxHeight) < SHORT_BANNER_PX);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(banner);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [paused]);
  const instructionRef = useRef<HTMLDivElement>(null);
  const cancelledRef = useRef<HTMLParagraphElement>(null);
  const firstMoreRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (noticeMore) firstMoreRef.current?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }, [noticeMore]);
  function dismissNotice() {
    const active = typeof document !== "undefined" ? document.activeElement : null;
    const inside = active != null && noticeRef.current?.contains(active) === true;
    setNotice(null);
    setNoticeMore(false);
    if (inside) (instructionRef.current ?? cancelledRef.current)?.focus();
  }
  const noticesShownRef = useRef(new Set<string>(startNotice ? [noticesKey(trainKey(startNotice.leg), startNotice.notices, startNotice.replacementBus)] : []));
  function showNotice(next: TrainNotices) {
    const key = noticesKey(trainKey(next.leg), next.notices, next.replacementBus);
    if (noticesShownRef.current.has(key)) return;
    noticesShownRef.current.add(key);
    setNotice(next);
    setNoticeMore(false);
  }
  // Until OK, or until the rider has got off that train; gone with a new route without it.
  const noticeLeg = notice ? itinerary.legs.findIndex((l) => l.mode === "TRANSIT" && trainKey(l) === trainKey(notice.leg)) : -1;
  const noticeNow = notice && noticeLeg >= 0 && (!progress || progress.legIndex <= noticeLeg) ? notice : null;
  // The same for the replaced train: forgotten once the rider has left its leg, or with a new route without it.
  const replacedLeg = replaced ? itinerary.legs.findIndex((l) => l.mode === "TRANSIT" && trainKey(l) === replaced) : -1;
  const replacedNow = replacedLeg >= 0 && (!progress || progress.legIndex <= replacedLeg) ? replaced : null;
  useEffect(() => {
    if (replaced && !replacedNow) setReplaced(null);
  }, [replaced, replacedNow]);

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
      if (!pausedRef.current && rerouteDue(watchRef.current.offRoute, reroutesRef.current, now)) void findNewRouteRef.current();
    }, 5_000);
    return () => clearInterval(id);
  }, []);

  /**
   * The rider stayed on past the station to get off at, or is on another train: a new route from the
   * next station, for when the train reaches it. `behind`: a point the train has passed, for which way it goes.
   */
  async function rerouteFromNextStation(key: string, why: "stayed-on" | "other-train", behind: LonLat, at: LonLat) {
    const epoch = resumeEpochRef.current;
    const current = trackRef.current;
    const fix = lastFixRef.current;
    const next = nextStationAhead(await transitStations(), behind, at);
    if (endedRef.current || pausedRef.current || resumeEpochRef.current !== epoch || trackRef.current !== current || !gpsOf(fix, Date.now()).firm) {
      stayedOnRef.current.delete(key);
      return;
    }
    setStayedOnNote((why === "stayed-on" ? stayedOnText : otherTrainText)(next?.name ?? null));
    const origin = next ? { from: next.at, timeMs: Date.now() + (distanceM(at, next.at) / TRAIN_MPS) * 1000 } : undefined;
    // Asked (whatever the answer): this train is done, also after a reload. Not asked: it may ask again.
    if (await findNewRouteRef.current(false, origin)) latest.current.onTrainRerouted?.(key);
    else stayedOnRef.current.delete(key);
  }

  /** `asked`: the rider tapped New route. `origin`: from there and then, instead of here and now. */
  async function findNewRoute(asked = false, origin?: { from: LonLat; timeMs: number }) {
    const r = reroutesRef.current;
    const from = origin?.from ?? positionRef.current;
    if (pausedRef.current || endedRef.current || !from || !mayReroute(r, Date.now(), asked)) return false;
    const controller = new AbortController();
    rerouteAbortRef.current = controller;
    r.inFlight = true;
    r.lastAt = Date.now();
    setReroute({ kind: "searching" });
    try {
      const { destination: to, settings } = latest.current;
      // A ride without trains stays without them: "Bike only" doesn't turn into a train ride.
      const bikeOnly = !latest.current.itinerary.legs.some((l) => l.mode === "TRANSIT");
      const res = await plan(
        {
          from: { lat: from[1], lon: from[0] },
          to: { lat: to.lat, lon: to.lon },
          ...(origin ? { time: new Date(origin.timeMs).toISOString() } : {}),
          ...(bikeOnly ? { bikeOnly } : {}),
          // As the search was: the rider's speed and train types (lib/settings.ts).
          speedKmh: settings.speedKmh,
          ...(!bikeOnly && settings.avoid.length > 0 ? { avoid: settings.avoid } : {}),
        },
        AbortSignal.any([controller.signal, AbortSignal.timeout(REROUTE_WAIT_MS)]),
      );
      // Riding there when that is about as fast; never a short train hop another option comes close to;
      // in the elevator mode, as the planner would list them (lib/elevator-mode.ts).
      const next = rerouteOption(rerouteOptions(res.itineraries, settings.elevators));
      if (!next) throw new Error("no route");
      // The trip ended or was paused while searching: a late answer must not bring it back.
      if (endedRef.current || pausedRef.current || reroutesRef.current !== r) return true;
      latest.current.onReroute(next);
      setReroute({ kind: "found" });
    } catch (caught) {
      if (endedRef.current || pausedRef.current || reroutesRef.current !== r) return true;
      // The day's routes are used up on our server: no use asking again on this trip.
      if (caught instanceof ApiRequestError && caught.code === "rate_limited") r.noneLeft = true;
      setReroute({ kind: "failed" });
    } finally {
      r.inFlight = false;
      if (rerouteAbortRef.current === controller) rerouteAbortRef.current = null;
    }
    return true;
  }
  const findNewRouteRef = useRef(findNewRoute);
  findNewRouteRef.current = findNewRoute;

  /** Pause: only the blue dot goes on, and the phone may sleep (Planner releases the screen). */
  function pause() {
    pausedRef.current = true;
    resumeEpochRef.current++;
    rerouteAbortRef.current?.abort();
    liftsAbortRef.current?.abort();
    rerouteAbortRef.current = null;
    // An old request owns its old state, including its finally and cooldown.
    reroutesRef.current = { lastAt: 0, inFlight: false, noneLeft: reroutesRef.current.noneLeft };
    watchRef.current = WATCH_START;
    setReroute({ kind: "idle" });
    stopSpeaking();
    onPause();
  }

  /**
   * Resume: everything goes on from here. Leaving the route counts from now, by the usual rule; and
   * when the train to take left during the pause, the BVG is asked once for the next one to the same
   * station, with a new route only when there is none (lib/trip-pause.ts, rerouteOnResume).
   */
  function resume() {
    pausedRef.current = false;
    watchRef.current = WATCH_START;
    const nowMs = Date.now();
    // Not asked again right after choosing to go on, however long the trip has been.
    setQuietUntil(nowMs + KEEP_GOING_MS);
    setNow(nowMs);
    // This tap lets the phone speak (lib/speech.ts).
    if (spokenAlertsOn(latest.current.settings)) primeSpeech();
    onResume();
    const p = progressRef.current;
    const current = trackRef.current;
    const train = p ? trainAhead(current, p) : null;
    if (!p || !train) return;
    const key = trainKey(train);
    const known = trainsTo.get(key) ?? [];
    if (!ourTrainGone(train, known, nowMs)) return;
    const fix = lastFixRef.current;
    const arrival = estimateArrival(current, p, nowMs, gpsOf(fix, nowMs));
    const reachMs = arrival.missed === train ? (arrival.missedReachMs ?? nowMs) : nowMs;
    const epoch = resumeEpochRef.current;
    const decide = (trains: OtherTrain[]) => {
      if (endedRef.current || pausedRef.current || trackRef.current !== current || resumeEpochRef.current !== epoch) return;
      if (rerouteOnResume(train, trains, reachMs, Date.now(), avoid)) void findNewRouteRef.current(true);
    };
    if (!wantsOtherTrains(train)) return decide(known);
    const asked = trainsAskedRef.current.get(key);
    trainsAskedRef.current.set(key, { asks: (asked?.asks ?? 0) + 1, lastMs: nowMs });
    void askOtherTrains(train, nowMs - OTHER_TRAINS_FROM_MS).then((answer) => {
      if (answer.length > 0 && !endedRef.current) setTrainsTo((map) => new Map(map).set(key, mergeTrains(map.get(key) ?? [], answer)));
      decide(mergeTrains(known, answer));
    });
  }

  // Back after a long time in the background (in a shop, the phone in a pocket): ask at once when a
  // break looks likely, Keep going or not. Standing still counts again only from a fix after it.
  useEffect(() => {
    let hiddenAt: number | null = null;
    const onVisibility = () => {
      const nowMs = Date.now();
      if (document.visibilityState === "hidden") {
        hiddenAt = nowMs;
        // A phrase cut off half said is said again on return, if still within its minute.
        const said = saidRef.current;
        if (stopSpeaking() && said) alertsRef.current!.again(said.ride, said.kind);
        return;
      }
      visibleSinceRef.current = nowMs;
      if (hiddenAt !== null && nowMs - hiddenAt > LONG_HIDDEN_MS) setQuietUntil(0);
      hiddenAt = null;
      setNow(nowMs);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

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
        const isPaused = pausedRef.current;
        // Moving off the platform: the time tells which train the rider took.
        if (!isPaused && movedOffOnTrain(current, progressRef.current, p, pos.coords.speed)) {
          const key = trainKey(current.legs[p.legIndex].leg);
          const at = Date.now();
          setMovedAt((map) => (map.has(key) ? map : new Map(map).set(key, at)));
        }
        progressRef.current = p;
        const before = positionRef.current;
        positionRef.current = raw;
        // A delayed GPS callback is not a new observation at the boarding station (lib/trip.ts, fixTimeMs).
        lastFixRef.current = { atMs: fixTimeMs(pos.timestamp, Date.now()), accuracyM: pos.coords.accuracy, speedMps: pos.coords.speed };
        setMeasured({ track: current, progress: p, position: raw });
        // Still on the train well past the station to get off at (owner, 2026-12-04), or on another train
        // well off our line (roadmap, 2026-12-16): a new route from the next station, once per train.
        const gps = gpsOf(lastFixRef.current, Date.now());
        const stayed = isPaused ? null : stayedOn(current, p, raw, gps);
        const other = isPaused || stayed !== null ? null : onAnotherTrain(current, p, raw, gps, pos.coords.accuracy);
        const leftIndex = stayed ?? other;
        if (leftIndex !== null) {
          const train = current.legs[leftIndex].leg;
          const key = trainKey(train);
          if (!stayedOnRef.current.has(key)) {
            stayedOnRef.current.add(key);
            // Which way the train goes: away from the station passed; on another train, from the fix before.
            const behind: LonLat = stayed !== null ? [train.to.lon, train.to.lat] : (before ?? raw);
            void rerouteFromNextStation(key, stayed !== null ? "stayed-on" : "other-train", behind, raw);
          }
        }
        setNow(Date.now());
        setGpsError(null);
        // Paused, the way moved isn't ridden.
        if (!isPaused) latest.current.onFix?.({ at: raw, accuracyM: pos.coords.accuracy, ms: Date.now(), legIndex: p.legIndex, alongM: p.alongM });

        // Close to the route, draw the rider on the line; GPS wanders a few metres either way. Steadied
        // from fix to fix so the arrow doesn't tremble (lib/rider-position.ts).
        const drawn = nextShown(drawnRef.current, {
          raw,
          onRoute: p.point,
          offRouteM: p.offRouteM,
          onTrain: current.legs[p.legIndex].leg.mode === "TRANSIT",
          accuracyM: pos.coords.accuracy,
          speedMps: pos.coords.speed,
          course: pos.coords.heading,
          compass: compass.current,
        });
        drawnRef.current = drawn;
        movingRef.current = drawn.byCourse;
        shownRef.current = drawn.position;
        latest.current.onPosition({ position: drawn.position, heading: drawn.heading });

        const { lat, lon } = latest.current.destination;
        // Paused, the rider walks wherever: only the distance to the destination counts.
        const there = isPaused
          ? atDestinationPaused([lon, lat], raw, pos.coords.accuracy, pos.coords.speed)
          : atDestination(current, p, [lon, lat], raw, pos.coords.accuracy, pos.coords.speed);
        // Off the route on a bike or push leg for a while, or far off for a moment: fetch a new route from here.
        watchRef.current = watchFix(watchRef.current, {
          paused: isPaused,
          track: current,
          progress: p,
          at: raw,
          accuracyM: pos.coords.accuracy,
          speedMps: pos.coords.speed,
          there,
          nowMs: Date.now(),
        });
        if (!isPaused && rerouteDue(watchRef.current.offRoute, reroutesRef.current, Date.now())) void findNewRouteRef.current();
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
      stopTrip();
    };
  }, []);

  // Checked by the clock too: a phone lying still may stop sending positions. Paused, the trip ends
  // when the rider got there, the pause until then left out.
  useEffect(() => {
    let arrived = false;
    const id = setInterval(() => {
      const { atDestinationSince, pausedThereSince } = watchRef.current;
      if (arrived || endedRef.current) return;
      if (!pausedRef.current) {
        arrived = hasArrived(atDestinationSince, Date.now());
        if (arrived) {
          stopTrip();
          latest.current.onArrive();
        }
      } else if (pausedThereSince !== null && hasArrived(pausedThereSince, Date.now(), PAUSED_ARRIVE_AFTER_MS)) {
        arrived = true;
        stopTrip();
        latest.current.onArrive({ atMs: pausedThereSince });
      }
    }, 1000);
    return () => clearInterval(id);
  }, []);

  function stopTrip() {
    endedRef.current = true;
    resumeEpochRef.current++;
    rerouteAbortRef.current?.abort();
    liftsAbortRef.current?.abort();
    stopSpeaking();
  }

  function endTrip() {
    stopTrip();
    onEnd();
  }

  /** End: at once near the destination, else asked first (a tap by mistake on the way loses the trip). */
  function askEnd() {
    const { lat, lon } = latest.current.destination;
    if (endNeedsConfirm(positionRef.current, [lon, lat])) setConfirmEnd(true);
    else endTrip();
  }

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
      if (drawnRef.current) drawnRef.current = { ...drawnRef.current, heading: h };
      latest.current.onPosition({ position, heading: h });
    }, 1000);
    return () => clearInterval(id);
  }, [compass]);

  // Clear the "new route" note after a while.
  useEffect(() => {
    if (reroute.kind !== "found" && reroute.kind !== "failed") return;
    const id = setTimeout(() => {
      setReroute({ kind: "idle" });
      setStayedOnNote(null);
    }, 6000);
    return () => clearTimeout(id);
  }, [reroute]);

  const legIndex = progress?.legIndex ?? 0;
  const leg = itinerary.legs[legIndex];
  const nextLeg = itinerary.legs[legIndex + 1];

  const fix = lastFixRef.current;
  // Fresh draws the rider on the route; only firm says get off (lib/trip.ts, gpsOf).
  const gps = gpsOf(fix, now);
  // Off the route on a bike or push leg: no manoeuvre, and what is left goes in a straight line to
  // where the route goes on, never from the nearest point of the route (often its very end).
  const offRoute = progress != null && leg.mode !== "TRANSIT" && surelyOffM(progress.offRouteM, fix?.accuracyM) > OFF_ROUTE_M;
  const shown = offRoute && measured ? offRouteProgress(track, progress, measured.position) : progress;
  let moment: Moment = tripMoment(track, shown, now, gps);
  const r = reroutesRef.current;

  // Banner: Apple/Google style, in a colour of its own for each moment of the trip, so
  // a change is noticed: green riding, blue waiting, dark on the train, orange to get off.
  // The big line says what matters now, the small line where and when.
  let icon: React.ReactNode = "…";
  let big = "Waiting for your location…";
  let small = "";
  let pulse = false;
  // Riding: the street to take (or what to do), big under the distance, and the manoeuvre right after.
  let street = "";
  let thenStep: { glyph: Glyph; label: string } | null = null;
  // The train's platform, shown big while waiting and on the way to the station; nothing when unknown.
  let platform: Platform | null = null;
  // Waiting for a train: the part of it to board, to get off by the elevator (lib/boarding.ts).
  // Only ever our own train's, in its own running instruction (review of v0.9.1, BUG-084).
  let boardAt: BoardAt | undefined;
  // Ours cancelled with nothing instead: the red line and New route say it all; no instruction.
  let instructionShown = true;
  // Another train than planned, under the waiting banner ("or S5 in 2 min · …").
  let orTrain = "";
  // Missed in the station: "You missed the S3 · next: S3 at 15:38".
  let missedNote = "";
  // What to tell a screen reader about waiting for a train (lib/trip-announce.ts); the other
  // moments are worked out below the banner, from what it shows.
  let waitSay: Say | null = null;
  // The arrival of another train than planned, boarded or awaited: the trip's arrival follows it.
  let trainEndMs: number | undefined;
  // Another train than planned, boarded: from when the rider moved off, or from where they are.
  let boarded: { key: string; train: OtherTrain } | null = null;
  const platformFor = (train: Leg) => boardingPlatform(train, checks.get(trainKey(train)));
  const towards = (l: Leg) => (l.headsign ? `towards ${l.headsign}` : "");
  const trainsFor = (train: Leg) => trainsTo.get(trainKey(train)) ?? [];
  // The trains offered instead (earlier, next, after a cancelled or missed one): never a type the
  // rider leaves out (lib/settings.ts). Boarding detection still knows them all: one may be taken anyway.
  const offeredFor = (train: Leg) => offeredTrains(train, trainsFor(train), avoid);
  const badgeOf = (t: OtherTrain) => <LineBadge line={{ lineName: t.line, transitMode: t.mode }} />;
  // Resolve boarding before choosing a banner, including when the original timetable already
  // says to get off. Keep its arrival through that warning and through gaps in GPS.
  const train = leg.mode === "TRANSIT" ? leg : moment.kind === "on-train" || moment.kind === "get-off" ? moment.leg : null;
  // Paused, no boarding is looked for.
  if (!paused && train && (moment.kind !== "waiting" || movedAt.has(trainKey(train)) || boardedOn.has(trainKey(train)))) {
    const key = trainKey(train);
    const trains = trainsFor(train);
    const moved = movedAt.get(key);
    // Past the station at train speed, with a precise fix: on a train for sure, not a jump of the GPS on the platform.
    const onLine =
      progress &&
      itinerary.legs[progress.legIndex] === train &&
      gps.fresh &&
      fix!.accuracyM <= PRECISE_FIX_M &&
      progress.alongM > STATION_LENGTH_M &&
      (gps.speedMps ?? 0) > ON_TRAIN_MPS
        ? { alongM: progress.alongM, lengthM: track.legs[progress.legIndex].lengthM, stationM: STATION_LENGTH_M }
        : null;
    const other = trainTaken(train, trains, moved, now, onLine, boardedOn.get(key));
    if (other) {
      boarded = { key, train: other };
      if (other.arrival) {
        trainEndMs = Date.parse(other.arrival);
        moment = tripMoment(track, shown, now, gps, trainEndMs);
      }
    }
  }
  // Still in the boarding station 3 min after the train the trip has them on left: the rider missed it
  // (lib/trip-trains.ts), however the trip got there (a poor fix in the station hall, the clock, a
  // jump of the GPS). Back to waiting, rolling on to the next train, until they move off again;
  // the train whose departure explains that move then wins, ours included. Never on the line.
  const aboard = moment.kind === "on-train" || moment.kind === "get-off" ? moment.leg : null;
  const aboardKey = aboard ? trainKey(aboard) : "";
  // A miss clears the move-off before it, so one seen since means the rider left on a train after all.
  const stillMissed = aboard !== null && missedOn.has(aboardKey) && !movedAt.has(aboardKey);
  const stationFix = positionRef.current && fix ? { at: positionRef.current, accuracyM: fix.accuracyM, atMs: fix.atMs } : null;
  const missesNow =
    !paused &&
    aboard !== null &&
    !stillMissed &&
    missedInStation(
      aboard,
      leftAtMs(aboard, trainsFor(aboard), boarded?.key === aboardKey ? boarded.train : null),
      stationFix,
      now,
      itinerary.legs[itinerary.legs.indexOf(aboard) - 1]?.elevator,
    );
  const onTheLine =
    progress !== null && itinerary.legs[progress.legIndex] === aboard && gps.fresh && progress.alongM > STATION_LENGTH_M;
  const missedTrain = aboard && (stillMissed || missesNow) && !onTheLine ? aboard : null;
  useEffect(() => {
    if (!missesNow) return;
    const without = <T,>(map: ReadonlyMap<string, T>) => {
      if (!map.has(aboardKey)) return map;
      const next = new Map(map);
      next.delete(aboardKey);
      return next;
    };
    setMissedOn((map) => new Map(map).set(aboardKey, Date.now()));
    setMovedAt(without);
    setBoardedOn(without);
  }, [missesNow, aboardKey]);
  if (missedTrain) {
    moment = { kind: "waiting", leg: missedTrain, startMs: Date.parse(missedTrain.startTime) };
    boarded = null;
    trainEndMs = undefined;
  }

  if (moment.kind === "waiting") {
    const { leg: train } = moment;
    const trains = offeredFor(train);
    const oursCancelled =
      (trainCancelled && trainKey(cancelledTrain!) === trainKey(train)) || trains.some((t) => t.cancelled && isOurTrain(train, t));
    // Ours cancelled: the first to arrive at the same get-off station, as the red banner says. Ours
    // gone without the rider: the next to leave for it, then the next, until they leave on one.
    const gone = oursCancelled || ourTrainGone(train, trains, now);
    const next = oursCancelled ? nextTrain(train, trains, now, true) : rolledOnTrain(train, trains, now);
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
      if (missedTrain) missedNote = missedText(missedTrain, next);
      // Another train than planned: no boarding advice, which was worked out for ours.
      const key = `wait:${next.line}@${next.scheduledTime}:`;
      const take = missedTrain
        ? [`You missed the ${missedTrain.lineName ?? "train"}. Take the ${next.line} at ${formatClock(next.time)}.`, next.track && `Platform ${next.track}.`]
            .filter(Boolean)
            .join(" ")
        : takeTrainText(next.line, next.headsign, next.track ?? null, null);
      waitSay = { key: key + (next.track ?? ""), text: take };
    } else if (missedTrain) {
      // Missed, and no other train to the same station known (yet): not ours again.
      icon = <LineBadge line={train} />;
      big = "Waiting for the next train";
      small = [towards(train), `from ${train.from.name}`].filter(Boolean).join(" · ");
      missedNote = `You missed the ${train.lineName ?? "train"} at ${formatClock(train.startTime)}`;
      waitSay = { key: `missed:${trainKey(train)}`, text: `You missed the ${train.lineName ?? "train"}. Waiting for the next train.` };
    } else if (replacedNow === trainKey(train)) {
      // Ours, replaced by a bus (D1): where to look, and when it was planned. No countdown, platform,
      // boarding advice or pulse, which were the train's; the warning itself is in the notice below.
      icon = <LineBadge line={train} />;
      big = `Check at ${shortStationName(train.from.name)}`;
      small = `Planned ${formatClock(train.scheduledStartTime ?? train.startTime)} · ${train.lineName ?? "train"}`;
      const earlier = gone ? null : earlierTrain(train, trains, now);
      if (earlier) orTrain = orTrainText(earlier, now);
      waitSay = { key: `wait:bus:${rideKey(trainKey(train), missedOn.get(trainKey(train)))}`, text: `Check at ${spokenStationName(train.from.name)}.` };
    } else if (oursCancelled) {
      // Ours cancelled and no train instead (BUG-084): never its countdown, platform, boarding
      // advice or pulse. Warned in red (with New route), that is the whole banner; cancelled only
      // on the departures board, waiting for the next one.
      if (trainCancelled && trainKey(cancelledTrain!) === trainKey(train)) instructionShown = false;
      else {
        icon = <LineBadge line={train} />;
        big = "Waiting for the next train";
        small = [towards(train), `from ${train.from.name}`].filter(Boolean).join(" · ");
        waitSay = { key: `cancelled:${trainKey(train)}`, text: `Your ${train.lineName ?? "train"} is cancelled. Waiting for the next train.` };
      }
    } else {
      // Ours, late by the BVG: its live time and arrival.
      boardAt = train.boardAt;
      const ours = trains.find((t) => isOurTrain(train, t));
      const startMs = ours && !gone ? Date.parse(ours.time) : moment.startMs;
      if (ours?.arrival && !gone) trainEndMs = Date.parse(ours.arrival);
      const minutes = Math.ceil((startMs - now) / 60_000);
      icon = <LineBadge line={train} />;
      big = minutes > 1 ? `Train in ${minutes} min` : now < startMs ? "Train arriving" : "Train due now";
      small = [towards(train), `from ${train.from.name}`].filter(Boolean).join(" · ");
      if (now >= moment.startMs) small = `Planned ${formatClock(train.startTime)} · ${small}`;
      platform = platformFor(train);
      pulse = minutes <= 1;
      const earlier = gone ? null : earlierTrain(train, trains, now);
      if (earlier) orTrain = orTrainText(earlier, now);
      // Its scheduled identity, never the live time: a delay is no new instruction. A platform
      // moved while waiting is said on its own.
      const key = `wait:${rideKey(trainKey(train), missedOn.get(trainKey(train)))}:`;
      const advice = train.boardAt ? boardAtText(train.boardAt) : null;
      const moved = platform?.was ? `Platform changed to ${platform.track}.` : null;
      const take = [
        takeTrainText(train.lineName, train.headsign, null, null),
        moved ?? (platform && `Platform ${platform.track}.`),
        advice && `${advice}.`,
      ]
        .filter(Boolean)
        .join(" ");
      waitSay = { key: key + (platform?.track ?? ""), text: take, ifSeenPrefix: moved ? { prefix: key, text: moved } : undefined };
    }
  } else if (moment.kind === "on-train") {
    const { leg: train, stopsLeft, minutes } = moment;
    const other = boarded?.train;
    icon = other ? badgeOf(other) : <LineBadge line={train} />;
    big = `Get off at ${train.to.name}`;
    small =
      stopsLeft === null
        ? `${minutes} min · arr. ${formatClock(new Date(moment.arrivalMs).toISOString())}`
        : `${stopsLeft} ${stopsLeft === 1 ? "stop" : "stops"} · ${minutes} min`;
  } else if (moment.kind === "get-off") {
    icon = <span className="trip-exit">{EXIT_ICON}</span>;
    big = moment.here ? "Get off here" : "Get off at the next stop";
    small = moment.leg.to.name;
    pulse = true;
  } else if (progress && offRoute) {
    icon = "↻";
    big = `${formatDistance(progress.offRouteM)} off the route`;
    small = offRouteText(r, reroute.kind === "failed");
  } else if (progress) {
    // Apple Maps style (lib/maneuver.ts): the junction drawn, the distance big, the street to take.
    const maneuver = maneuverOf(track, progress);
    if (maneuver) {
      icon = <ManeuverGlyph glyph={maneuver.glyph} label={maneuver.label} />;
      big = maneuver.distance;
      street = maneuver.text;
      thenStep = maneuver.then ?? null;
      // The station's elevator (lib/elevator-legs.ts): up to the train's platform, or down to the street.
      if (progress.nextStep?.direction === "ELEVATOR" && progress.distanceToNextStepM! <= FAR_TURN_M && leg.elevator) {
        const ends = nextLeg?.mode === "TRANSIT";
        const where = ends ? leg.elevator.platform && `Platform ${leg.elevator.platform}` : `down to ${leg.elevator.street ?? "the street"}`;
        if (where) street = `${maneuver.text} · ${where}`;
      }
    } else {
      const text = nextLeg ? `${leg.mode === "WALK" ? "Push your bike" : "Ride"} to ${leg.to.name}` : `Arrive at ${leg.to.name}`;
      big = maneuverDistance(progress.remainingLegM);
      icon = <ManeuverGlyph glyph={{ kind: nextLeg ? "straight" : "arrive" }} label={`${text}, ${big}`} />;
      street = text;
      // Not a replaced train's platform (D1): the bus doesn't leave from it.
      if (nextLeg?.mode === "TRANSIT" && trainKey(nextLeg) !== replacedNow) platform = platformFor(nextLeg);
    }
  }

  // Paused, the estimate stays as it was when the pause began.
  const tripNow = tripNowMs(clock, now);
  const arrival = shown ? estimateArrival(track, shown, tripNow, gps, trainEndMs) : null;
  // Missed a train on the way to its station: which trains go there instead.
  const missedNow = arrival?.missed && now > Date.parse(arrival.missed.startTime) + MISSED_AFTER_MS ? arrival.missed : null;
  // Waiting for a train, on it, or having missed it: the trains to its get-off station, asked
  // again while the BVG has answered nothing, or while waiting with few left (askTrainsTo spaces the asks).
  const trainsWanted = moment.kind === "waiting" || moment.kind === "on-train" ? moment.leg : missedNow;
  useEffect(() => {
    if (trainsWanted && !paused) askTrainsTo(trainsWanted, moment.kind === "waiting");
  }, [trainsWanted, now, paused]);
  // Spoken alerts on the train (lib/spoken-alerts.ts): from the banner's own moment, once per ride,
  // the next train after a miss being another ride. Never paused, never from a hidden page later.
  const alertsRef = useRef<SpokenAlerts | null>(null);
  alertsRef.current ??= new SpokenAlerts();
  const saidRef = useRef<{ ride: string; kind: PhraseKind } | null>(null);
  const sayTrain = momentTrain(moment);
  const phrase = sayTrain && spokenAlertsOn(settings) ? phraseOf(moment) : null;
  const ride = sayTrain ? rideKey(trainKey(sayTrain), missedOn.get(trainKey(sayTrain))) : "";
  useEffect(() => {
    if (endedRef.current) return;
    const text = alertsRef.current!.next(ride, phrase, Date.now(), { paused, visible: document.visibilityState === "visible" });
    if (!text) return;
    saidRef.current = { ride, kind: phrase!.kind };
    speak(text);
  }, [ride, phrase?.text, paused, now]);
  useEffect(() => {
    if (!spokenAlertsOn(settings)) stopSpeaking();
  }, [settings.spokenAlerts]);
  // An iPhone speaks only once the page has spoken in a tap: the first touch of the trip screen
  // (after Start reloaded the page, or a trip reopened) does it, silently.
  useEffect(() => {
    const prime = () => {
      if (!pausedRef.current && !endedRef.current && document.visibilityState === "visible" && spokenAlertsOn(latest.current.settings)) primeSpeech();
      for (const type of ["touchend", "click"] as const) document.removeEventListener(type, prime, { capture: true });
    };
    for (const type of ["touchend", "click"] as const) document.addEventListener(type, prime, { capture: true, passive: true });
    return () => {
      for (const type of ["touchend", "click"] as const) document.removeEventListener(type, prime, { capture: true });
      stopSpeaking();
    };
  }, []);

  // Waiting for a train or on it, in Required or Preferred: the stations ahead checked again, at
  // boarding and every 5 minutes (DB FaSta, through our server; v0.5.2). Never while paused, and
  // never a new route by itself: a banner, and New route.
  const [liftsOut, setLiftsOut] = useState<{ for: Itinerary; stations: StationCheck[] }>({ for: itinerary, stations: [] });
  const outAhead = liftsOut.for === itinerary ? liftsOut.stations : [];
  const liftTrain = !paused && settings.elevators !== "any" ? (moment.kind === "waiting" ? moment.leg : sayTrain) : null;
  const liftsOnBoard = sayTrain !== null;
  useEffect(() => {
    if (!liftTrain || endedRef.current) return;
    const controller = new AbortController();
    liftsAbortRef.current = controller;
    const check = async () => {
      if (controller.signal.aborted || pausedRef.current || endedRef.current) return;
      const route = latest.current.itinerary;
      const from = route.legs.indexOf(liftTrain);
      if (from < 0) return;
      const stations = await elevatorStatus(stationLegs(route.legs, from), controller.signal);
      if (controller.signal.aborted || endedRef.current || !stations || pausedRef.current || latest.current.itinerary !== route) return;
      setLiftsOut({ for: route, stations: newlyOut(route.stations, stations) });
    };
    if (liftsOnBoard) void check();
    const id = setInterval(() => void check(), ELEVATOR_CHECK_MS);
    return () => {
      controller.abort();
      if (liftsAbortRef.current === controller) liftsAbortRef.current = null;
      clearInterval(id);
    };
  }, [liftTrain, liftsOnBoard]);
  const outKey = JSON.stringify(outAhead.flatMap((s) => s.outOfService ?? []));
  useEffect(() => {
    onElevatorsOut?.(outAhead.flatMap((s) => s.outOfService ?? []));
  }, [outKey]);

  // At the station the next train is the one to take: no "You missed", no New route.
  const missed = moment.kind === "waiting" ? undefined : arrival?.missed;
  useEffect(() => {
    if (boarded) setBoardedOn((map) => (map.has(boarded.key) ? map : new Map(map).set(boarded.key, boarded.train)));
  }, [boarded?.key, boarded?.train]);
  // The map draws the train taken, not the one planned (BUG-082).
  useEffect(() => {
    onTrainsTaken?.(boardedOn);
  }, [boardedOn]);
  const afterMissed = missedNow ? nextTrain(missedNow, offeredFor(missedNow), arrival?.missedReachMs ?? now, true) : null;
  // Once the rider has left on a train, any train, the warning has done its job: that train's banner instead.
  const cancelledKey = cancelledTrain ? trainKey(cancelledTrain) : "";
  const warnCancelled =
    trainCancelled &&
    cancelledWarning(true, movedAt.get(cancelledKey), boardedOn.get(cancelledKey) ?? (boarded?.key === cancelledKey ? boarded.train : null));
  const insteadOfCancelled = warnCancelled && cancelledTrain ? nextTrain(cancelledTrain, offeredFor(cancelledTrain), now, true) : null;
  const arriveAt = arrival ? new Date(arrival.atMs).toISOString() : itinerary.endTime;
  const minutesLeft = Math.max(0, Math.round(((arrival?.atMs ?? Date.parse(itinerary.endTime)) - tripNow) / 60_000));
  const kmLeft = (shown ? remainingDistanceM(track, shown) : track.legs.reduce((sum, l) => sum + l.lengthM, 0)) / 1000;
  const canReroute = reroute.kind !== "searching" && !r.noneLeft;
  // Early or late against the arrival planned at Start, whatever new routes came since.
  const delta = !paused && arrival ? arrivalDelta(arrival.atMs, clock.plannedArrivalMs ?? Date.parse(itinerary.endTime)) : null;
  // An ended ticket counts as none; one ending before the trip says so (lib/bike-ticket.ts).
  const ticketAtStart = ticketNote(itinerary, ticketOnRoute(settings, clock.startedAt), settings.ticketTo);
  // Stairs on the route, in Required (the best there was) or Preferred: said once at Start, as the ticket.
  const stairsAtStart = elevatorLines(itinerary, settings.elevators).filter((l) => l.level !== "note");
  const breakReason = breakQuestion({
    clock,
    nowMs: now,
    stoppedMs: stoppedForMs(watchRef.current.stopped, now, visibleSinceRef.current),
    onBikeLeg: moment.kind === "riding" && mayBeOnBreak(track, progress),
    quietUntilMs: quietUntil,
  });

  // Screen readers (lib/trip-announce.ts): the banner changes with every fix, so it isn't a live
  // region. A hidden one says a sentence when the instruction itself changes, keyed by the route's
  // revision, the leg, the step and its phase, or the ride and its moment; never by the distance,
  // the minutes or the stops left. Independent of Spoken alerts.
  const revRef = useRef({ route: itinerary, n: 0 });
  if (revRef.current.route !== itinerary) revRef.current = { route: itinerary, n: revRef.current.n + 1 };
  const rev = revRef.current.n;
  const instruction = ((): Say | null => {
    if (moment.kind === "waiting") return waitSay;
    if (moment.kind === "on-train") {
      // No stop in between: the next-station phrase, the same one get off then doesn't repeat.
      const direct = phraseOf(moment);
      if (direct) return { key: `train:${ride}:next`, text: direct.text };
      return { key: `train:${ride}:on`, text: onTrainText(spokenStationName(moment.leg.to.name), moment.stopsLeft) };
    }
    if (moment.kind === "get-off") {
      const said = phraseOf(moment)!;
      return { key: `train:${ride}:${said.kind}`, text: said.text };
    }
    if (!progress) return { key: `nofix:${gpsError ?? ""}`, text: gpsError ?? "Waiting for your location." };
    if (offRoute) return null;
    const base = `ride:${rev}:${legIndex}`;
    const i = progress.nextStepIndex;
    const step = i === undefined ? undefined : leg.steps?.[i];
    if (step && progress.distanceToNextStepM !== undefined) {
      const near = `${base}:${i}:near`;
      const sign = step.direction === "STAIRS" || step.direction === "ELEVATOR";
      // Far from the turn, "Continue on …"; once the turn was said, a GPS jump back doesn't undo it.
      if (progress.distanceToNextStepM > FAR_TURN_M && !sign) {
        return { key: `${base}:${i}:far`, text: sentence(maneuverOf(track, progress)?.text ?? "Continue"), skipIf: [near] };
      }
      const platformAt = step.direction === "ELEVATOR" && nextLeg?.mode === "TRANSIT" ? leg.elevator?.platform : undefined;
      return { key: near, text: sentence(stepText(step).text) + (platformAt ? ` Platform ${platformAt}.` : "") };
    }
    const text = nextLeg ? `${leg.mode === "WALK" ? "Push your bike" : "Ride"} to ${leg.to.name}.` : "Continue to your destination.";
    return { key: `${base}:end`, text };
  })();
  let say = instruction;
  if (offRoute) {
    const prefix = `off:${rev}:`;
    say =
      reroute.kind === "searching"
        ? { key: `${prefix}searching:${r.lastAt}`, text: "You’re off the route. Finding a new route.", ifSeenPrefix: { prefix, text: "Finding a new route." } }
        : { key: `${prefix}idle`, text: "You’re off the route." };
  } else if (reroute.kind === "searching") {
    say = { key: `search:${rev}:${r.lastAt}`, text: stayedOnNote ? sentence(stayedOnNote) : "Finding a new route." };
  }
  if (reroute.kind === "found") {
    const news = stayedOnNote ? sentence(stayedOnNote) : "New route.";
    say = instruction
      ? { key: `found:${rev}`, text: `${news} ${instruction.text}`, also: [instruction.key] }
      : { key: `found:${rev}`, text: news };
  } else if (reroute.kind === "failed") {
    say = { key: `failed:${rev}:${r.lastAt}`, text: r.noneLeft ? "No new routes available today." : "Couldn't find a new route." };
  }
  // A cancelled train goes first, and only to its own alert.
  if (warnCancelled) say = null;
  // The notice on the banner (D2), told once through the same polite region, after the instruction;
  // held while a cancellation or a get-off has the floor. Never the operator's words.
  const note =
    noticeNow && !warnCancelled && moment.kind !== "get-off"
      ? {
          key: noticesKey(trainKey(noticeNow.leg), noticeNow.notices, noticeNow.replacementBus),
          text: noticeNow.replacementBus ? replacementText(noticeNow.leg) : `${noticeTitle(noticeNow.leg)}.`,
        }
      : null;
  // Async board answers never speak directly: the current trip decides priority.
  const spokenNoticesRef = useRef(new Set<string>());
  useEffect(() => {
    if (!noticeNow || !note || phrase || paused || endedRef.current || !spokenAlertsOn(settings) || document.visibilityState !== "visible") return;
    if (spokenNoticesRef.current.has(note.key)) return;
    spokenNoticesRef.current.add(note.key);
    speak(bannerSpoken(noticeNow));
  }, [note?.key, phrase?.text, paused, now, settings.spokenAlerts]);
  const announcerRef = useRef<TripAnnouncer | null>(null);
  announcerRef.current ??= new TripAnnouncer();
  // Numbered, so a sentence equal to the last one ("Turn right." twice) is a new node and said again.
  const [live, setLive] = useState({ text: "", n: 0 });
  // The notice sentence the region holds now, if any.
  const liveNoteRef = useRef<string | null>(null);
  useEffect(() => {
    if (endedRef.current) return;
    const text = announcerRef.current!.next(say, { paused, visible: document.visibilityState === "visible" }, note);
    if (!text) return;
    liveNoteRef.current = note && text.endsWith(note.text) ? note.text : null;
    setLive((last) => ({ text, n: last.n + 1 }));
  }, [say?.key, note?.key, paused, now]);
  // The notice gone (OK, its train left behind, a new route): its sentence doesn't stay to be found
  // in the region. Clearing it says nothing.
  useEffect(() => {
    if (noticeNow || !liveNoteRef.current) return;
    liveNoteRef.current = null;
    setLive((last) => ({ text: "", n: last.n + 1 }));
  }, [noticeNow]);
  const cancelledSay =
    warnCancelled && cancelledTrain
      ? [
          `Your ${cancelledTrain.lineName ?? "train"} at ${formatClock(cancelledTrain.startTime)} is cancelled.`,
          insteadOfCancelled
            ? [`Take the ${insteadOfCancelled.line} at ${formatClock(insteadOfCancelled.time)}.`, insteadOfCancelled.track && `Platform ${insteadOfCancelled.track}.`]
                .filter(Boolean)
                .join(" ")
            : canReroute && "Tap New route.",
        ]
          .filter(Boolean)
          .join(" ")
      : "";

  return (
    <>
      {/* For screen readers only: a sentence per new instruction, and a cancelled train on its own. */}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {live.text && <span key={live.n}>{live.text}</span>}
      </div>
      <div className="sr-only" role="alert">
        {cancelledSay}
      </div>
      {paused ? (
        <section className="trip-banner moment-paused">
          <div className="trip-instruction">
            <span className="trip-paused-icon">{PAUSE_ICON}</span>
            <div>
              <div className="trip-big">{pausedText(clock.pausedAt!, now)}</div>
              <div className="trip-small">Time, distance and route checks wait until you resume</div>
            </div>
          </div>
          <div className="trip-paused-actions">
            <button type="button" className="resume" onClick={resume}>
              Resume
            </button>
            <button type="button" className="exit" onClick={askEnd}>
              End
            </button>
          </div>
          {gpsError && <p className="trip-note warn">{gpsError}</p>}
        </section>
      ) : (
        <section
          ref={bannerRef}
          className={`trip-banner moment-${warnCancelled ? "cancelled" : moment.kind}${pulse ? " pulse" : ""}${short ? " short" : ""}`}
        >
          {warnCancelled && cancelledTrain && (
            <p className="trip-cancelled" ref={cancelledRef} tabIndex={-1}>
              {insteadOfCancelled
                ? cancelledText(cancelledTrain, insteadOfCancelled)
                : `Your ${trainName(cancelledTrain)} is cancelled. Tap New route.`}
            </p>
          )}
          {instructionShown && (
            <div className="trip-instruction" ref={instructionRef} tabIndex={-1}>
              {typeof icon === "string" ? (
                <span className="trip-arrow" aria-hidden="true">
                  {icon}
                </span>
              ) : (
                icon
              )}
              <div>
                <div className="trip-big">{big}</div>
                {street && <div className="trip-street">{street}</div>}
                {small && <div className="trip-small">{small}</div>}
                {(platform || boardAt) && (
                  <div className="trip-platform">
                    {platform && <PlatformBadge platform={platform} />}
                    {boardAt && (
                      <span className="board-at">
                        {platform && " · "}
                        {boardAtText(boardAt)}
                      </span>
                    )}
                  </div>
                )}
                {orTrain && <div className="trip-small trip-or">{orTrain}</div>}
              </div>
            </div>
          )}
          {thenStep && (
            <div className="trip-then" aria-label={thenStep.label}>
              <span aria-hidden="true">Then</span>
              <ManeuverGlyph glyph={thenStep.glyph} small />
            </div>
          )}
          {shown && moment.kind === "riding" && <CountdownLine countdown={nextCountdown(track, shown, now, gps)} />}
          {detourNote && now < detourNote.untilMs && moment.kind === "riding" && <p className="trip-note">{detourNote.text}</p>}
          {/* Once, at Start: what the route needs of the bike ticket. */}
          {ticketAtStart && now < clock.startedAt + TICKET_NOTE_MS && <p className="trip-note">{ticketAtStart.text}</p>}
          {now < clock.startedAt + TICKET_NOTE_MS &&
            stairsAtStart.map((line) => (
              <p key={line.text} className="trip-note warn">
                {line.text}
              </p>
            ))}
          {noticeNow && (
            // Not a live region (D2): it holds buttons; the announcer above says it once.
            <div className="trip-note warn trip-notice" ref={noticeRef}>
              {noticeNow.replacementBus ? (
                <>
                  <p className="trip-notice-title">{replacementTitle(noticeNow.leg)}</p>
                  <p>{REPLACEMENT_BIKES}</p>
                </>
              ) : (
                <p className="trip-notice-title">{noticeTitle(noticeNow.leg)}</p>
              )}
              {noticeNow.notices.length > 0 && (
                <div className="trip-notice-items" id="trip-notice-items">
                  {noticeNow.notices.map((n, k) => (
                    <div key={n.id ?? n.summary} className="trip-notice-item">
                      <p>{n.summary}</p>
                      {noticeMore && n.text !== n.summary && (
                        <p ref={k === noticeNow.notices.findIndex((m) => m.text !== m.summary) ? firstMoreRef : undefined}>{n.text}</p>
                      )}
                      {updatedText(n) && <p className="trip-notice-updated">{updatedText(n)}</p>}
                    </div>
                  ))}
                </div>
              )}
              <div className="trip-notice-actions">
                {/* Stays where it is, More then Less, so focus stays on it. */}
                {noticeNow.notices.some((n) => n.text !== n.summary) && (
                  <button type="button" aria-expanded={noticeMore} aria-controls="trip-notice-items" onClick={() => setNoticeMore((more) => !more)}>
                    {noticeMore ? "Less" : "More"}
                  </button>
                )}
                <button type="button" onClick={dismissNotice}>
                  OK
                </button>
              </div>
            </div>
          )}
          {/* Off the route, the banner itself says what is happening. */}
          {reroute.kind === "searching" && !offRoute && <p className="trip-note">{stayedOnNote ?? "Finding a new route from here…"}</p>}
          {reroute.kind === "found" && <p className="trip-note">{stayedOnNote ?? "New route"}</p>}
          {reroute.kind === "failed" && !offRoute && <p className="trip-note warn">Couldn&apos;t find a new route</p>}
          {missed && reroute.kind === "idle" && (
            <p className="trip-note warn">
              {/* Once it has left by the timetable, say so, with the next train to the same station when the BVG knows one. */}
              {missedNow && afterMissed ? (
                missedText(missedNow, afterMissed)
              ) : (
                <>
                  {missedNow ? "You missed" : "You may miss"} the {missed.lineName ?? "train"} at{" "}
                  {formatClock(missed.startTime)}
                </>
              )}
            </p>
          )}
          {missedNote && <p className="trip-note warn">{missedNote}</p>}
          {outAhead.map((s) => (
            <p key={`${s.kind}:${s.station}`} className="trip-note warn">
              {outOfServiceText(s)}
            </p>
          ))}
          {gpsError && <p className="trip-note warn">{gpsError}</p>}
          {wake === "needs-tap" && <p className="trip-note warn">Tap the screen once to keep it on</p>}
          {wake === "refused" && <p className="trip-note warn">Your phone won&apos;t keep the screen on. Is Low Power Mode on?</p>}
        </section>
      )}

      {confirmEnd ? (
        <section className="trip-question" ref={questionRef} role="alertdialog" aria-labelledby="trip-end-title">
          <p>
            <b id="trip-end-title">End the trip here?</b>
            {positionRef.current
              ? `${formatDistance(distanceM(positionRef.current, [destination.lon, destination.lat]))} from ${destination.name}`
              : `Your position isn't known yet`}
          </p>
          <div className="trip-question-actions">
            <button type="button" className="pill end" onClick={endTrip}>
              End now
            </button>
            <button
              type="button"
              className="pill"
              onClick={() => {
                // Going on: not asked about a break right after either.
                setConfirmEnd(false);
                setQuietUntil(Date.now() + KEEP_GOING_MS);
              }}
            >
              Keep going
            </button>
          </div>
        </section>
      ) : (
        breakReason && (
          <section className="trip-question" ref={questionRef} role="alertdialog" aria-labelledby="trip-question-title">
            <p>
              <b id="trip-question-title">Taking a break?</b> Pause or end this trip
            </p>
            <div className="trip-question-actions">
              <button type="button" className="pill" onClick={pause}>
                Pause
              </button>
              <button type="button" className="pill end" onClick={askEnd}>
                End
              </button>
              <button type="button" className="pill" onClick={() => setQuietUntil(Date.now() + KEEP_GOING_MS)}>
                Keep going
              </button>
            </div>
          </section>
        )
      )}

      <section className="trip-bar" ref={barRef}>
        {!paused && (
          <button type="button" className="trip-pause" onClick={pause} aria-label="Pause trip">
            {PAUSE_ICON}
          </button>
        )}
        <div className={paused ? "trip-stats paused" : "trip-stats"}>
          <div>
            {/* Paused, the arrival moves on with the pause: unknown until Resume. */}
            <b className={delta?.kind}>{paused ? "–" : formatClock(arriveAt)}</b>
            <span>
              arrival
              {delta && (
                <>
                  {" · "}
                  <span className={`trip-delta ${delta.kind}`}>{delta.text}</span>
                </>
              )}
            </span>
          </div>
          <div>
            <b>{paused ? "–" : minutesLeft}</b>
            <span>min</span>
          </div>
          <div>
            <b>{kmLeft < 10 ? kmLeft.toFixed(1) : Math.round(kmLeft)}</b>
            <span>km</span>
          </div>
        </div>
        <div className="trip-actions">
          {!paused && (offRoute || missed || warnCancelled || outAhead.length > 0) && canReroute && (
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
          {!paused && (
            <button type="button" className="exit" onClick={askEnd}>
              End
            </button>
          )}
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
