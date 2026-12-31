"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { placeAddress } from "@/lib/address";
import { RIDE_MODE_KEY } from "@/lib/device-prefs";
import { hereSide, movedNoticeShown, NEW_URL, setMovedNotice } from "@/lib/move-data";
import { ApiRequestError, bikeRoute, compareWithoutBike, elevatorRoute, plan, reverseGeocode, trainStatus } from "@/lib/api-client";
import { ticketOnRoute } from "@/lib/bike-ticket";
import { keepDataIfWorth } from "@/lib/backup";
import { elevatorLegs, viaElevators } from "@/lib/elevator-legs";
import type { ElevatorOut, Itinerary, LatLon, OtherTrain, Place, PlanRequest } from "@/lib/contract";
import { withTrainsTaken } from "@/lib/trip-trains";
import { sameCard } from "@/lib/card-identity";
import { insertAfter, legToAvoid, withFewerCobbles } from "@/lib/fewer-cobbles";
import { elevatorsOut, rankInMode, stairsStations } from "@/lib/elevator-mode";
import { cardOf, loadFirstProfile, PROFILES, SELECT_ROUTE_LABEL, storeFirstProfile, type Profile } from "@/lib/profiles";
import { fromBerlinInput, shortStationName, toLocalInputValue } from "@/lib/format";
import { noticesOfCheck, type TrainNotices } from "@/lib/train-notices";
import { checkable } from "@/lib/train-status";
import { plannedArrivalMs, type TripClock } from "@/lib/trip-pause";
import { DEFAULT_SETTINGS, loadSettings, speedMps, speedText, spokenAlertsOn, stampSettings, storeSettings, type Settings } from "@/lib/settings";
import { openTarget, registerServiceWorker, type OpenTarget } from "@/lib/pwa";
import { appSync, setTripProbe } from "@/lib/sync-app";
import { ticketPush } from "@/lib/ticket-push";
import { addTombstones } from "@/lib/sync-state";
import { primeSpeech } from "@/lib/speech";
import { readRerouted, withRerouted } from "@/lib/stayed-on";
import { withBoardingPlatform } from "@/lib/platform";
import { reportSearch } from "@/lib/report";
import { syncOffered } from "@/lib/sync-auth";
import { sendStartCounts } from "@/lib/usage-client";
import { HERE, isHere, isLocated, locateHere, locateHereIfAllowed, LocationError } from "@/lib/here";
import {
  addRecord,
  finishLog,
  loadHistory,
  logFix,
  pausedSoFar,
  pauseLog,
  resumeLog,
  startLog,
  storeHistory,
  type LogFix,
  type TripLog,
} from "@/lib/history";
import {
  allSaved,
  asPlace,
  findByPlace,
  iconOf,
  loadSavedPlaces,
  nearestSaved,
  newId,
  NO_SAVED_PLACES,
  setSlot,
  stampPlaces,
  storeSavedPlaces,
  type SavedPlaces,
  type SavedSlot,
} from "@/lib/saved-places";
import { AddressInput } from "./AddressInput";
import { HistorySheet } from "./HistorySheet";
import { ItineraryList, type StartCheck } from "./ItineraryList";
import { BERLIN, RouteMap, type Alternative, type RiderFix } from "./RouteMap";
import type { MapSavedPlace } from "./saved-places-layer";
import { SavedPlacesSheet, type SheetRequest } from "./SavedPlacesSheet";
import { SettingsSheet } from "./SettingsSheet";
import { ReportSheet } from "./ReportSheet";
import { onRadioKey, radioTabIndex } from "./radio";
import { GPS_TEXT, SAVED_TEXT, withSyncCopy } from "@/lib/storage-text";
import { TicketReminder } from "./TicketReminder";
import { stationPlace, type StationTap } from "./station-card";
import { StationSheet } from "./StationSheet";
import { TimeControl, type TimeMode } from "./TimeControl";
import { askCompassPermission, TripPanel } from "./TripPanel";
import { useWakeLock } from "./use-wake-lock";
import { useWhereIAm } from "./use-where-i-am";
import { WeatherChip } from "./WeatherChip";

// MOTIS names coordinate endpoints "START" / "END"; show the user's own place names instead.
// Station names lose "Bhf" and "(Berlin)", as in Google Maps.
function withPlaceNames(itineraries: Itinerary[], from: Place, to: Place): Itinerary[] {
  // A start or destination that is itself a station is shortened like the other stations.
  const nameOf = (place: Place) => (place.kind === "stop" ? shortStationName(place.name) : place.name);
  const rename = <T extends { name: string }>(p: T): T =>
    p.name === "START"
      ? { ...p, name: nameOf(from) }
      : p.name === "END"
        ? { ...p, name: nameOf(to) }
        : { ...p, name: shortStationName(p.name) };
  return itineraries.map((it) => ({
    ...it,
    legs: it.legs.map((l) => ({
      ...l,
      from: rename(l.from),
      to: rename(l.to),
      ...(l.headsign ? { headsign: shortStationName(l.headsign) } : {}),
    })),
  }));
}

/**
 * What a search came to, said once by the one status under Find route (D11, v0.9.1): set by a
 * search only, so a restored list, an opened card or a cobblestone option later says nothing.
 * Errors and empty results are also shown there; progress and a count are only heard.
 */
export type Outcome = { kind: "searching" | "found" | "empty" | "error"; text: string };

export const SEARCHING_TEXT = "Searching\u2026";
export const OFFLINE_SEARCH_TEXT = "You\u2019re offline. Reconnect and tap Find route.";
export const foundText = (n: number) => (n === 1 ? "1 route found." : `${n} routes found.`);
export const emptyText = (bikeOnly: boolean) => (bikeOnly ? "No bike route found. Try Bike + train." : "No route found. Try another time.");

type Status =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "done"; itineraries: Itinerary[]; from: Place; to: Place };

// A trip in progress, kept in this browser. Typing in the address fields leaves entries
// in the iPhone's undo history, and shaking the phone while riding then asks "Undo
// Typing?". Only loading the page again clears that history, so after typing Start saves
// the trip here and reloads; the fresh page carries on with it. A reload mid-ride resumes it too.
// Without typing it doesn't reload: a fresh page may only keep the screen on after a tap.
// localStorage, not sessionStorage: an iPhone closes a page left in the background for
// a while (another app open on the train), and a web app on the home screen then starts
// a new session, without the trip.
const TRIP_KEY = "bike.trip";
/** A saved trip this long after its planned arrival, its pauses left out, is over. */
const TRIP_EXPIRES_MS = 3 * 3600_000;
/** How long "You have arrived" stays on the map; longer after a paused trip, whose note says more. */
const ARRIVED_NOTE_MS = 5000;
const PAUSED_ARRIVED_NOTE_MS = 10_000;
/** A start or end this close to a saved place is called by its name in the history. */
const NAMED_WITHIN_M = 150;
/** The trip's history log is written to storage at most this often while riding, and when the page is left. */
const LOG_SAVE_MS = 15_000;

interface SavedTrip {
  itineraries: Itinerary[];
  selected: number;
  from: Place;
  to: Place;
  /** The route being ridden; differs from the selected one after re-routing. */
  itinerary: Itinerary;
  /** What the history will keep of this trip (lib/history.ts), with its pauses: one under way survives a reload. */
  log?: TripLog;
  /** The trains that already asked for a new route on this trip (lib/stayed-on.ts, readRerouted): once each, across a reload. */
  rerouted?: string[];
}

function loadTrip(): SavedTrip | null {
  try {
    const raw = localStorage.getItem(TRIP_KEY);
    if (!raw) return null;
    const trip = JSON.parse(raw) as SavedTrip;
    const paused = trip.log ? pausedSoFar(trip.log, Date.now()) : 0;
    if (Date.now() > Date.parse(trip.itinerary.endTime) + TRIP_EXPIRES_MS + paused) {
      localStorage.removeItem(TRIP_KEY);
      return null;
    }
    // Saved before v0.5.17, none; anything but train keys is dropped.
    const { rerouted, ...rest } = trip;
    const kept = readRerouted(rerouted);
    return kept ? { ...rest, rerouted: kept } : rest;
  } catch {
    return null;
  }
}

/** False when the browser blocks storage. */
function storeTrip(trip: SavedTrip | null): boolean {
  try {
    if (trip) localStorage.setItem(TRIP_KEY, JSON.stringify(trip));
    else localStorage.removeItem(TRIP_KEY);
    return true;
  } catch {
    return false;
  }
}

/** How the history calls one end of a trip: a saved place's name when there is one, else the place's own. */
function endName(place: Place, saved: SavedPlaces, at: { lat: number; lon: number } | undefined, street?: string): string {
  const entry = findByPlace(saved, place.id) ?? (at ? nearestSaved(saved, at.lat, at.lon, NAMED_WITHIN_M) : undefined);
  if (entry) return entry.name;
  if (!isHere(place)) return place.kind === "stop" ? shortStationName(place.name) : place.name;
  return street || "Your location";
}

/** A new history log for a trip on this route. */
function newLog(trip: Omit<SavedTrip, "log">, saved: SavedPlaces, nowMs: number): TripLog {
  const first = trip.itinerary.legs[0];
  const last = trip.itinerary.legs.at(-1);
  const start = first ? { lat: first.from.lat, lon: first.from.lon } : undefined;
  const end = last ? { lat: last.to.lat, lon: last.to.lon } : undefined;
  // From where the user stood, the first street of the ride names the start.
  const street = first?.steps?.find((s) => s.streetName)?.streetName;
  return startLog(endName(trip.from, saved, start, street), endName(trip.to, saved, end), nowMs);
}

/** The trip's clock for the trip screen: its start, the planned duration at Start, and its pauses. */
function tripClock(trip: SavedTrip | null, log: TripLog | null): TripClock {
  const planned = trip ? (trip.itineraries[trip.selected] ?? trip.itinerary) : null;
  return {
    startedAt: log?.startedAt ?? Date.now(),
    plannedMs: (planned?.durationSec ?? 0) * 1000,
    ...(planned && log ? { plannedArrivalMs: plannedArrivalMs(planned, log.startedAt) } : {}),
    ...(log?.pausedMs ? { pausedMs: log.pausedMs } : {}),
    ...(log?.pausedAt !== undefined ? { pausedAt: log.pausedAt } : {}),
  };
}

const GEAR_ICON = (
  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
    <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </g>
  </svg>
);

/** No train taken instead of a planned one. */
const NO_TRAINS: ReadonlyMap<string, OtherTrain> = new Map();

export function Planner() {
  // Start from where the user is, like Google Maps; tapping the field changes it.
  const [from, setFrom] = useState<Place | null>(HERE);
  const [to, setTo] = useState<Place | null>(null);
  const [saved, setSaved] = useState<SavedPlaces>(NO_SAVED_PLACES);
  const [sheet, setSheet] = useState<SheetRequest | null>(null);
  const [timeMode, setTimeMode] = useState<TimeMode>("now");
  // "Bike only": the whole way by bike, no trains. Remembered on this device.
  const [bikeOnly, setBikeOnly] = useState(false);
  // Which profile's card comes first: Fastest unless chosen otherwise on this device (lib/profiles.ts).
  const [firstProfile, setFirstProfile] = useState<Profile>("fastest");
  const [timeValue, setTimeValue] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const outcomeRef = useRef<HTMLParagraphElement>(null);
  const fail = (text: string) => {
    setStatus({ kind: "error", message: text });
    setOutcome({ kind: "error", text });
  };
  const [selected, setSelected] = useState(0);
  // The route card open with Start and its legs, if any: apart from the selected route, which
  // stays highlighted on the map when its card is closed. Cards start closed after a search.
  const [openCard, setOpenCard] = useState<number | null>(null);
  const [center, setCenter] = useState<LatLon | undefined>(undefined);
  const [trip, setTrip] = useState(false);
  // Elevators found out of service on the way (TripPanel's checks, DB FaSta), for the map.
  const [outOnTrip, setOutOnTrip] = useState<ElevatorOut[]>([]);
  // The trains taken instead of the planned ones on this trip (TripPanel), for the map (BUG-082).
  const [trainsTaken, setTrainsTaken] = useState<ReadonlyMap<string, OtherTrain>>(NO_TRAINS);
  // When the trip was paused (the log keeps it, under TRIP_KEY); null while it runs.
  const [pausedAt, setPausedAt] = useState<number | null>(null);
  const [following, setFollowing] = useState(true);
  const [gps, setGps] = useState<RiderFix | null>(null);
  // The route being ridden. Starts as the selected one and is replaced on re-routing.
  const [tripItinerary, setTripItinerary] = useState<Itinerary | null>(null);
  // "You have arrived", with where; `shownAt` once the page is seen (a paused trip may end while it is hidden).
  const [arrivedAt, setArrivedAt] = useState<{ name: string; paused: boolean; shownAt: number | null } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  // The bike, its speed and the train types to leave out (lib/settings.ts); as before until changed.
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // "Report a problem" (v0.8.0): offered only where the app has its database, as sync. Where it was
  // opened from (D5): from Settings, Settings stays open behind it; focus goes back there on closing.
  // The button tapped is kept as it was tapped: WebKit doesn't focus a tapped button (review of v0.9.0).
  const [report, setReport] = useState<{ from: "settings" | "results"; opener: HTMLElement | null } | null>(null);
  const settingsGearRef = useRef<HTMLButtonElement>(null);
  /** Where Settings opens: at My bike ticket from its notification. */
  const [settingsFocus, setSettingsFocus] = useState<OpenTarget | null>(null);
  /** On the old address, once its data is copied: where the app lives now, until closed (lib/move-data.ts). */
  const [movedNote, setMovedNote] = useState(false);
  /** Data from the old address added here: the page loads again on leaving Settings, so every part reads it. */
  const movedInRef = useRef(false);
  // A station tapped on the map, with its departures; never during a trip.
  const [station, setStation] = useState<StationTap | null>(null);
  const [startCheck, setStartCheck] = useState<StartCheck | undefined>(undefined);
  // The BVG's warnings for the first train, from the check at Start, for the trip's banner.
  const [startNotice, setStartNotice] = useState<TrainNotices | null>(null);
  const startAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => startAbortRef.current?.abort(), []);
  // A leg tapped in the route card; the count makes a second tap on the same leg zoom again.
  const [focusLeg, setFocusLeg] = useState<{ legIndex: number; count: number } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  // The list as now shown, for what arrives after the search (the Fewer cobblestones option).
  const statusRef = useRef(status);
  statusRef.current = status;
  const resultsRef = useRef<HTMLElement>(null);
  const findRouteRef = useRef<HTMLButtonElement>(null);
  const typedRef = useRef(false);
  // The trip being ridden and its history log, kept out of React state: a fix comes every second.
  const tripRef = useRef<SavedTrip | null>(null);
  const logRef = useRef<TripLog | null>(null);
  const logSavedAtRef = useRef(0);
  const wake = useWakeLock(trip, pausedAt !== null);
  // During a trip the trip's own position is drawn instead.
  const whereIAm = useWhereIAm(!trip);

  // Anything typed on this page, in any field (see TRIP_KEY).
  useEffect(() => {
    const onInput = () => {
      typedRef.current = true;
    };
    document.addEventListener("input", onInput, true);
    return () => document.removeEventListener("input", onInput, true);
  }, []);

  // The form can fill the screen on a phone; a message under it must not go unseen.
  useEffect(() => {
    if (status.kind === "error" || (status.kind === "done" && status.itineraries.length === 0)) {
      outcomeRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [status]);

  // The note shows from when the page is seen, for its time.
  useEffect(() => {
    if (arrivedAt === null) return;
    if (arrivedAt.shownAt !== null) {
      const id = setTimeout(() => setArrivedAt(null), arrivedAt.paused ? PAUSED_ARRIVED_NOTE_MS : ARRIVED_NOTE_MS);
      return () => clearTimeout(id);
    }
    const show = () => {
      if (document.visibilityState === "visible") setArrivedAt((a) => (a && a.shownAt === null ? { ...a, shownAt: Date.now() } : a));
    };
    show();
    document.addEventListener("visibilitychange", show);
    return () => document.removeEventListener("visibilitychange", show);
  }, [arrivedAt]);

  // localStorage is only available after mount.
  useEffect(() => setSaved(loadSavedPlaces()), []);
  useEffect(() => {
    try {
      setBikeOnly(localStorage.getItem(RIDE_MODE_KEY) === "bike");
    } catch {
      // Storage blocked: bike and train, as by default.
    }
  }, []);

  useEffect(() => setFirstProfile(loadFirstProfile()), []);
  useEffect(() => setMovedNote(hereSide() === "old" && movedNoticeShown(localStorage)), []);
  useEffect(() => setSettings(loadSettings()), []);
  // The ticket's notifications follow its end date (v0.6): renewed or edited here or by sync, our
  // server's row is updated; set to None or its dates cleared, deleted. Read from storage, not from
  // this state, which starts without a ticket before the stored settings load.
  useEffect(() => void ticketPush()?.follow(loadSettings().ticketTo), [settings.ticket, settings.ticketTo]);
  // Once there is a trip, a saved place or a ticket date: ask the browser to keep them (lib/backup.ts).
  useEffect(() => keepDataIfWorth(localStorage), [saved, settings.ticketTo, trip]);

  /** New settings, kept at once. Routes found with another speed or other trains go; the bike ticket only changes what is said. */
  function changeSettings(next: Settings) {
    // The elevator mode decides which routes show: a new search, as for the speed and the trains.
    const replan = next.speedKmh !== settings.speedKmh || next.avoid.join() !== settings.avoid.join() || next.elevators !== settings.elevators;
    // When, for sync (v0.6): the last change wins on the other phones.
    const stamped = stampSettings(settings, next, Date.now());
    setSettings(stamped);
    storeSettings(stamped);
    appSync()?.changedHere();
    if (replan) clearResults();
  }

  /** Another profile chosen (Select route): its card is selected; the cards keep their order. */
  function changeFirstProfile(profile: Profile) {
    cancelStart();
    setFirstProfile(profile);
    storeFirstProfile(profile);
    if (status.kind !== "done" || tripRef.current) return;
    setSelected(cardOf(status.itineraries, profile));
    setOpenCard(null);
  }

  /** A route card tapped, or a route picked on the map: chosen and opened. Null closes the open card. */
  function openRoute(index: number | null) {
    if (index !== null && index !== selected) cancelStart();
    if (index !== null) setSelected(index);
    setOpenCard(index);
    const shown = statusRef.current;
    if (index !== null && shown.kind === "done" && shown.itineraries[index]) void toElevators(shown.itineraries[index]);
  }

  /** The earliest a route may leave, for a bike leg made longer to reach its elevator: the time asked for, or now. */
  function earliestStart(): number {
    if (timeMode !== "depart") return Date.now();
    const asked = fromBerlinInput(timeValue).getTime();
    return Number.isFinite(asked) ? Math.max(asked, Date.now()) : Date.now();
  }

  /**
   * An opened route's bike legs moved to their stations' elevators (lib/elevator-legs.ts): at once
   * when the elevator is on or beside the leg's line, else after BRouter's piece. The route then
   * takes the place of the one shown, unless a new search or a started trip came first.
   */
  async function toElevators(itinerary: Itinerary) {
    if (elevatorLegs(itinerary).length === 0) return;
    const moved = await viaElevators(
      itinerary,
      earliestStart(),
      (from, to) => elevatorRoute({ lat: from[1], lon: from[0] }, { lat: to[1], lon: to[0] }),
      speedMps(settings.speedKmh),
    );
    const shown = statusRef.current;
    const at = shown.kind === "done" ? shown.itineraries.indexOf(itinerary) : -1;
    if (moved === itinerary || shown.kind !== "done" || at === -1 || tripRef.current) return;
    // The same card (lib/card-identity.ts): its header, and the focus on it, stay.
    setStatus({ ...shown, itineraries: shown.itineraries.map((it, i) => (i === at ? sameCard(it, moved) : it)) });
  }

  function changeRideMode(only: boolean) {
    setBikeOnly(only);
    try {
      localStorage.setItem(RIDE_MODE_KEY, only ? "bike" : "any");
    } catch {
      // Storage blocked: the choice holds until the page closes.
    }
    clearResults();
  }

  // Carry on with a trip started before the page loaded (see TRIP_KEY).
  useEffect(() => {
    const saved = loadTrip();
    if (!saved) return;
    tripRef.current = saved;
    // A trip started before the history existed starts its log now.
    logRef.current = saved.log ?? newLog(saved, loadSavedPlaces(), Date.now());
    setPausedAt(logRef.current.pausedAt ?? null);
    setFrom(saved.from);
    setTo(saved.to);
    setStatus({ kind: "done", itineraries: saved.itineraries, from: saved.from, to: saved.to });
    setSelected(saved.selected);
    setOpenCard(saved.selected);
    setTripItinerary(saved.itinerary);
    setFollowing(true);
    setTrip(true);
  }, []);

  // Sync (v0.6), when it's on: a round on opening, back in the foreground after 5 min, never during a
  // trip; what a round brings is read again. After the trip resumed above, so it counts as running.
  useEffect(() => {
    setTripProbe(() => tripRef.current !== null);
    const sync = appSync();
    if (!sync) return;
    void sync.syncNow();
    const off = sync.onChanged(() => {
      setSaved(loadSavedPlaces());
      setSettings(loadSettings());
    });
    const back = () => {
      if (document.visibilityState === "visible") void sync.syncIfStale();
    };
    document.addEventListener("visibilitychange", back);
    return () => {
      off();
      document.removeEventListener("visibilitychange", back);
    };
  }, []);

  // The installable app (v0.6): its service worker, and a notification's tap. Opened from one
  // ("/?settings=ticket"), Settings at My bike ticket; already open, the worker says where, and
  // nothing reloads (a trip may be running).
  useEffect(() => {
    registerServiceWorker();
    const open = (address: string) => {
      if (openTarget(address) !== "ticket") return;
      setSettingsFocus("ticket");
      setSettingsOpen(true);
    };
    const address = window.location?.href;
    if (address && openTarget(address)) {
      open(address);
      window.history.replaceState(null, "", window.location.pathname);
    }
    const told = (e: MessageEvent) => {
      if (e.data?.type === "velobahn:open" && typeof e.data.url === "string") open(e.data.url);
    };
    navigator.serviceWorker?.addEventListener("message", told);
    return () => navigator.serviceWorker?.removeEventListener("message", told);
  }, []);

  // If location is already allowed, show "Your location" on the map and bias the search around it.
  useEffect(() => {
    void locateHereIfAllowed().then((here) => {
      if (here) setFrom((current) => (isHere(current) ? here : current));
    });
  }, []);

  function updateSaved(changed: SavedPlaces) {
    // When each changed, and what is gone, for sync (v0.6).
    const now = Date.now();
    const { saved: next, removed } = stampPlaces(saved, changed, now);
    setSaved(next);
    storeSavedPlaces(next);
    addTombstones(localStorage, removed, now);
    appSync()?.changedHere();
    // A place in the address fields follows its new name.
    const renamed = (place: Place | null) => {
      const entry = findByPlace(next, place?.id);
      return place && entry && entry.name !== place.name ? asPlace(entry) : place;
    };
    setFrom(renamed);
    setTo(renamed);
  }

  function saveAs(slot: SavedSlot, place: Place) {
    updateSaved(setSlot(saved, slot, place));
  }

  function changeTimeMode(mode: TimeMode) {
    setTimeMode(mode);
    if (mode !== "now" && !timeValue) setTimeValue(toLocalInputValue(new Date()));
  }

  function cancelStart() {
    startAbortRef.current?.abort();
    startAbortRef.current = null;
    setStartCheck(undefined);
  }

  function clearResults() {
    cancelStart();
    abortRef.current?.abort();
    setStatus({ kind: "idle" });
    setOutcome(null);
  }

  function changeTo(place: Place | null) {
    setTo(place);
    // One tap on a place is enough: the trip starts from where the user is.
    if (place) setFrom((current) => (!current || current.id === place.id ? HERE : current));
    clearResults();
  }

  /** "Route here" on a station's card: from where the user is (or the start already chosen) to the station, found at once. */
  function routeToStation(station: Place) {
    const start = from && from.id !== station.id ? from : HERE;
    setFrom(start);
    setTo(station);
    void search(undefined, { from: start, to: station });
    findRouteRef.current?.scrollIntoView({ block: "nearest" });
  }

  function goToSaved(id: string) {
    const entry = allSaved(saved).find((e) => e.id === id);
    if (!entry) return;
    changeTo(asPlace(entry));
    findRouteRef.current?.scrollIntoView({ block: "nearest" });
  }

  /** Find route. `ends` are the start and destination when they were just chosen, before the state has them. */
  async function search(e?: React.FormEvent, ends: { from: Place | null; to: Place | null } = { from, to }) {
    e?.preventDefault();
    const { from, to } = ends;
    if (!from || !to) {
      // The button always answers: a silent grey button looks broken.
      const missing = to ? "start" : "destination";
      fail(`Choose a ${missing} first: tap a saved place, or pick an address from the list.`);
      return;
    }
    cancelStart();
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setStatus({ kind: "loading" });
    setOutcome({ kind: "searching", text: SEARCHING_TEXT });
    let start = from;
    let end = to;
    try {
      // A fresh fix for "Your location" on every search: the user may have moved.
      if (isHere(start)) start = await locateHere();
      if (isHere(end)) end = await locateHere();
    } catch (err) {
      if (controller.signal.aborted) return;
      fail(err instanceof LocationError ? err.message : "Couldn't find your location.");
      return;
    }
    if (controller.signal.aborted) return;
    if (isHere(from)) setFrom(start);
    if (isHere(to)) setTo(end);
    const req: PlanRequest = {
      from: start,
      to: end,
      ...(bikeOnly ? { bikeOnly: true } : { profiles: true }),
      speedKmh: settings.speedKmh,
      ...(!bikeOnly && settings.avoid.length > 0 ? { avoid: settings.avoid } : {}),
    };
    if (timeMode !== "now") {
      const date = fromBerlinInput(timeValue);
      if (Number.isNaN(date.getTime())) {
        fail("Please pick a valid date and time.");
        return;
      }
      req.time = date.toISOString();
      req.arriveBy = timeMode === "arrive";
    }
    let found: Itinerary[];
    try {
      const res = await plan(req, controller.signal);
      const options = bikeOnly
        ? res.itineraries
        : rankInMode(res, req.arriveBy === true, settings.elevators);
      found = withPlaceNames(options, start, end);
      setSelected(bikeOnly ? 0 : cardOf(found, firstProfile));
      setOpenCard(null);
      setStatus({ kind: "done", itineraries: found, from: start, to: end });
      setOutcome(found.length > 0 ? { kind: "found", text: foundText(found.length) } : { kind: "empty", text: emptyText(bikeOnly) });
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      // No connection at all says so; the server's own and the input errors stay as they are.
      const offline = err instanceof ApiRequestError && err.code === "network" && typeof navigator !== "undefined" && navigator.onLine === false;
      fail(offline ? OFFLINE_SEARCH_TEXT : (err as Error).message);
      return;
    }
    // Then, for a bike leg with a lot of cobblestones or some rough ways, one more option round them; on any trouble, none.
    const avoid = legToAvoid(found, { bikeOnly });
    if (!avoid) return;
    const leg = found[avoid.index].legs[avoid.legIndex];
    const route = await bikeRoute(leg.from, leg.to, controller.signal);
    // Not after another search, a cleared one, or a started trip: the list must stay as it was.
    if (!route || controller.signal.aborted || abortRef.current !== controller || tripRef.current) return;
    const earliest = req.time && !req.arriveBy ? Date.parse(req.time) : Date.now();
    const source = found[avoid.index];
    const option = withFewerCobbles(source, avoid.legIndex, route, earliest, speedMps(settings.speedKmh));
    // Right after the option it comes from, wherever that one is now.
    const shown = statusRef.current;
    const at = shown.kind === "done" ? shown.itineraries.indexOf(source) : -1;
    if (!option || shown.kind !== "done" || at === -1) return;
    setStatus({ ...shown, itineraries: insertAfter(shown.itineraries, at, option) });
    setSelected((s) => (s > at ? s + 1 : s));
    setOpenCard((o) => (o !== null && o > at ? o + 1 : o));
  }

  function swap() {
    setFrom(to);
    setTo(from);
    clearResults();
  }

  const itineraries = status.kind === "done" ? status.itineraries : [];
  const tripMapItinerary = useMemo(() => tripItinerary && withTrainsTaken(tripItinerary, trainsTaken), [tripItinerary, trainsTaken]);
  const selectedItinerary = itineraries[selected] ?? null;
  // Not while riding, to keep that map clear; and not under the start and destination markers.
  const savedOnMap = useMemo<MapSavedPlace[]>(
    () =>
      trip
        ? []
        : allSaved(saved)
            .filter((e) => e.place.id !== from?.id && e.place.id !== to?.id)
            .map((e) => ({ id: e.id, name: e.name, icon: iconOf(e, saved), lat: e.place.lat, lon: e.place.lon })),
    [saved, from?.id, to?.id, trip],
  );
  const alternatives = useMemo<Alternative[]>(
    () => itineraries.flatMap((itinerary, index) => (index === selected ? [] : [{ index, itinerary }])),
    [itineraries, selected],
  );

  // Another route or a new search: the last check was about another train.
  useEffect(() => {
    if (!startAbortRef.current) setStartCheck(undefined);
  }, [selectedItinerary]);

  async function startTrip() {
    if (!selectedItinerary || status.kind !== "done" || startAbortRef.current !== null) return;
    const controller = new AbortController();
    startAbortRef.current = controller;
    setStartCheck({ kind: "checking" });
    try {
      (document.activeElement as HTMLElement | null)?.blur();
      // This tap lets the phone speak the get-off alerts later (lib/speech.ts).
      if (spokenAlertsOn(settings)) primeSpeech();
      // Asked now, while this tap counts as the user's; the reload would close the prompt.
      await askCompassPermission();
      if (controller.signal.aborted) return;
      // The first train, by the BVG's own board: Transitous misses most cancellations. Up to 4 s;
      // if the BVG can't say, the trip starts as before.
      const firstTrain = selectedItinerary.legs.find((l) => l.mode === "TRANSIT");
      let ridden = selectedItinerary;
      let notice: TrainNotices | null = null;
      if (firstTrain && checkable(firstTrain)) {
        const train = await trainStatus(firstTrain);
        if (controller.signal.aborted) return;
        if (train.status === "cancelled") {
          setStartCheck({ kind: "cancelled", leg: firstTrain });
          return;
        }
        notice = noticesOfCheck(firstTrain, train);
        // The same board gives the platform, which Transitous lacks at many S-Bahn stations.
        const boarded = withBoardingPlatform(firstTrain, train);
        if (boarded !== firstTrain) {
          ridden = { ...selectedItinerary, legs: selectedItinerary.legs.map((l) => (l === firstTrain ? boarded : l)) };
        }
      }
      // Each bike leg to or from a train at its station's elevator, if the card's opening didn't already.
      ridden = await viaElevators(
        ridden,
        earliestStart(),
        (from, to) => elevatorRoute({ lat: from[1], lon: from[0] }, { lat: to[1], lon: to[0] }, controller.signal),
        speedMps(settings.speedKmh),
      );
      if (controller.signal.aborted) return;
      const started = { itineraries: status.itineraries, selected, from: status.from, to: status.to, itinerary: ridden };
      tripRef.current = started;
      // With "Send anonymous usage counts" on only: this Start's totals (lib/usage-counts.ts).
      sendStartCounts(selectedItinerary, settings);
      logRef.current = newLog(started, saved, Date.now());
      setPausedAt(null);
      const stored = saveTrip();
      if (stored && typedRef.current) {
        history.scrollRestoration = "manual";
        location.reload();
        return;
      }
      setStartNotice(notice);
      setTripItinerary(ridden);
      setFollowing(true);
      setTrip(true);
    } finally {
      if (startAbortRef.current === controller) {
        startAbortRef.current = null;
        setStartCheck((check) => check?.kind === "checking" ? undefined : check);
      }
    }
  }

  /** The trip with its log, to storage now. False when the browser blocks storage. */
  function saveTrip(): boolean {
    const current = tripRef.current;
    logSavedAtRef.current = Date.now();
    return storeTrip(current ? { ...current, ...(logRef.current ? { log: logRef.current } : {}) } : null);
  }

  /** One more fix for the history; written to storage now and then, not every second. */
  function recordFix(fix: LogFix) {
    const log = logRef.current;
    const itinerary = tripRef.current?.itinerary;
    // Paused, the way moved isn't ridden (TripPanel sends no fixes then either).
    if (!log || !itinerary || log.pausedAt !== undefined) return;
    const next = logFix(log, itinerary, fix);
    if (next === log) return;
    logRef.current = next;
    if (Date.now() - logSavedAtRef.current >= LOG_SAVE_MS) saveTrip();
  }

  // Leaving the page (another app, the phone locked): keep what was ridden so far.
  useEffect(() => {
    if (!trip) return;
    const flush = () => {
      if (document.visibilityState === "hidden" && tripRef.current) saveTrip();
    };
    document.addEventListener("visibilitychange", flush);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", flush);
      window.removeEventListener("pagehide", flush);
    };
  }, [trip]);

  // The time saved needs the same trip without a bike: asked once per trip, marked as asked
  // first so a reload doesn't ask again. A failure leaves it unknown, without a message.
  useEffect(() => {
    const log = logRef.current;
    const itinerary = tripRef.current?.itinerary;
    if (!trip || pausedAt !== null || !log || log.withoutBikeMin !== undefined || !itinerary) return;
    const first = itinerary.legs[0];
    const last = itinerary.legs.at(-1);
    if (!first || !last) return;
    logRef.current = { ...log, withoutBikeMin: null };
    saveTrip();
    void compareWithoutBike({
      from: { lat: first.from.lat, lon: first.from.lon },
      to: { lat: last.to.lat, lon: last.to.lon },
      time: new Date(log.startedAt).toISOString(),
    })
      .then(({ minutes }) => {
        if (minutes === null || !logRef.current || logRef.current.startedAt !== log.startedAt) return;
        logRef.current = { ...logRef.current, withoutBikeMin: minutes };
        saveTrip();
      })
      .catch(() => {});
  }, [trip, pausedAt]);

  /** Pause, or Resume: written at once, so a reload or another app keeps it. */
  function setPaused(paused: boolean) {
    const log = logRef.current;
    if (!log) return;
    const now = Date.now();
    logRef.current = paused ? pauseLog(log, now) : resumeLog(log, now);
    saveTrip();
    setPausedAt(logRef.current.pausedAt ?? null);
  }

  // The street address of each end, for the CSV export: from the place's own data (a saved or
  // searched address), else one reverse geocode of its point ("Your location", a station). A
  // failure leaves it to the export (lib/trip-addresses.ts).
  useEffect(() => {
    const log = logRef.current;
    const current = tripRef.current;
    if (!trip || !log || !current) return;
    const ends = [
      { field: "fromAddress", place: current.from, leg: current.itinerary.legs[0]?.from },
      { field: "toAddress", place: current.to, leg: current.itinerary.legs.at(-1)?.to },
    ] as const;
    for (const { field, place, leg } of ends) {
      if (logRef.current?.[field] !== undefined) continue;
      const own = isHere(place) ? null : placeAddress(findByPlace(loadSavedPlaces(), place.id)?.place ?? place);
      if (own) {
        logRef.current = { ...logRef.current!, [field]: own };
        saveTrip();
        continue;
      }
      const at = isLocated(place) ? place : leg;
      if (!at) continue;
      void reverseGeocode({ lat: at.lat, lon: at.lon })
        .then((address) => {
          if (!address || logRef.current?.startedAt !== log.startedAt) return;
          logRef.current = { ...logRef.current, [field]: address };
          saveTrip();
        })
        .catch(() => {});
    }
  }, [trip]);

  /** The trip is over: by arriving (at `atMs` when it was paused), or by End. Worth keeping, it goes into the history. */
  function finishTrip(arrived: boolean, atMs = Date.now()) {
    const log = logRef.current;
    const record = log ? finishLog(log, atMs, arrived, newId()) : null;
    if (record) storeHistory(addRecord(loadHistory(), record));
    logRef.current = null;
    tripRef.current = null;
    storeTrip(null);
    // The trip just ridden, to the other phones: right after it, as sync waits during a trip.
    void appSync()?.syncNow();
    setPausedAt(null);
    setTrip(false);
    setOutOnTrip([]);
    setTrainsTaken(NO_TRAINS);
    setTripItinerary(null);
    setGps(null);
  }

  function endTrip() {
    finishTrip(false);
  }

  /** At the destination; while paused, the trip ends when the rider got there, the pause until then left out. */
  function arrive(whilePaused?: { atMs: number }) {
    const name = status.kind === "done" ? (status.to.kind === "stop" ? shortStationName(status.to.name) : status.to.name) : "";
    finishTrip(true, whilePaused?.atMs);
    setFrom(HERE);
    setTo(null);
    clearResults();
    setArrivedAt({ name, paused: whilePaused !== undefined, shownAt: null });
  }

  return (
    <main className={trip ? "app trip-mode" : "app"}>
      {/* The page's one h1 during a trip, for heading navigation; never the changing distance. */}
      {trip && <h1 className="sr-only">Trip</h1>}
      {/* Not rendered during a trip, so no text field is left with typing for the phone to undo. */}
      {!trip && (
        <div className="panel">
          <header className="panel-head">
            <div>
              <h1>Velobahn</h1>
              <p className="muted">Ride, take the train with your bike, ride again.</p>
            </div>
            <div className="panel-head-actions">
              <button type="button" className="history-open" onClick={() => setHistoryOpen(true)}>
                History
              </button>
              <button ref={settingsGearRef} type="button" className="history-open settings-open" aria-label="Settings" title="Settings" onClick={() => setSettingsOpen(true)}>
                {GEAR_ICON}
              </button>
            </div>
          </header>

          {movedNote && (
            <p className="moved-note" role="status">
              <span>
                Velobahn now lives at{" "}
                <a href={NEW_URL} target="_blank" rel="noopener">
                  velobahn.app
                </a>
                . Your data was copied there.
              </span>
              <button
                type="button"
                aria-label="Close"
                onClick={() => {
                  setMovedNotice(localStorage, "dismissed");
                  setMovedNote(false);
                }}
              >
                ×
              </button>
            </p>
          )}

          <TicketReminder settings={settings} nowMs={Date.now()} onChange={changeSettings} />

          <form onSubmit={search} className="form">
            <AddressInput
              label="From"
              placeholder="Start address or station"
              value={from}
              onChange={(p) => {
                setFrom(p);
                clearResults();
              }}
              near={to && isLocated(to) ? to : center}
              planner={{ saved, onSave: saveAs, onOpenSheet: setSheet, other: to }}
            />
            <button type="button" className="swap" onClick={swap} aria-label="Swap start and destination" title="Swap">
              ⇅
            </button>
            <AddressInput
              label="To"
              placeholder="Destination address or station"
              value={to}
              onChange={changeTo}
              near={from && isLocated(from) ? from : center}
              planner={{ saved, onSave: saveAs, onOpenSheet: setSheet, other: from }}
            />
            <div className="segmented ride-mode" role="radiogroup" aria-label="How">
              {[
                { only: false, label: "Bike + train" },
                { only: true, label: "Bike only" },
              ].map((o, i) => (
                <button
                  key={o.label}
                  type="button"
                  role="radio"
                  aria-checked={bikeOnly === o.only}
                  tabIndex={radioTabIndex(bikeOnly === o.only, i, true)}
                  onKeyDown={onRadioKey}
                  className={bikeOnly === o.only ? "on" : undefined}
                  onClick={() => changeRideMode(o.only)}
                >
                  {o.label}
                </button>
              ))}
            </div>
            <TimeControl mode={timeMode} value={timeValue} onModeChange={changeTimeMode} onValueChange={setTimeValue} />
            <button ref={findRouteRef} type="submit" className="primary" disabled={status.kind === "loading"}>
              {status.kind === "loading" ? "Searching…" : "Find route"}
            </button>
          </form>

          {/* One status for what a search came to (D11): never the list itself. */}
          <p
            ref={outcomeRef}
            role="status"
            aria-atomic="true"
            className={
              outcome?.kind === "error" ? "search-outcome error" : outcome?.kind === "empty" ? "search-outcome" : "sr-only"
            }
          >
            {outcome?.text ?? ""}
          </p>
          <section ref={resultsRef} className="results">
            {itineraries.length > 0 && (
              <>
                <h2 className="sr-only">Routes</h2>
                {itineraries.some((it) => it.profiles) && (
                  <div className="show-first">
                    <span className="muted small" id="show-first-label">
                      {SELECT_ROUTE_LABEL}
                    </span>
                    <div className="segmented" role="radiogroup" aria-labelledby="show-first-label">
                      {PROFILES.map((p, i) => (
                        <button
                          key={p.id}
                          type="button"
                          role="radio"
                          aria-checked={firstProfile === p.id}
                          tabIndex={radioTabIndex(firstProfile === p.id, i, PROFILES.some((q) => q.id === firstProfile))}
                          onKeyDown={onRadioKey}
                          className={firstProfile === p.id ? "on" : undefined}
                          onClick={() => changeFirstProfile(p.id)}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <ItineraryList
                  itineraries={itineraries}
                  selected={selected}
                  open={openCard}
                  onOpen={openRoute}
                  onStart={startTrip}
                  startCheck={startCheck}
                  onNewRoute={() => void search()}
                  onFocusLeg={(legIndex) => setFocusLeg((f) => ({ legIndex, count: (f?.count ?? 0) + 1 }))}
                  ticket={ticketOnRoute(settings, Date.now())}
                  ticketTo={settings.ticketTo}
                  avoid={settings.avoid}
                  elevators={settings.elevators}
                  onOpenSettings={() => setSettingsOpen(true)}
                />
                {/* Doesn't matter (P6): once, under the list, that stations weren't checked. */}
                {settings.elevators === "any" && itineraries.some((it) => it.stations) && (
                  <p className="muted small elevators-off">
                    Elevators not checked ·{" "}
                    <button type="button" className="link" onClick={() => setSettingsOpen(true)}>
                      Settings
                    </button>
                  </p>
                )}
                <p className="storage-note">{withSyncCopy(GPS_TEXT, syncOffered)}</p>
                <p className="muted small">
                  Times assume {speedText(settings.speedKmh)} on {settings.bike === "ebike" ? "an e-bike" : "a normal bike"} (see Settings): they
                  are estimates based on an average speed. Bikes are carried only if there is room; prams and wheelchairs go first. You need a
                  bike ticket.
                </p>
                {syncOffered && (
                  <button type="button" className="link report-link" onClick={(e) => setReport({ from: "results", opener: e.currentTarget })}>
                    Report a problem
                  </button>
                )}
              </>
            )}
          </section>

          {allSaved(saved).length > 0 && (
            <section className="saved storage-note">
              {withSyncCopy(SAVED_TEXT, syncOffered)}{" "}
              <button type="button" className="link" onClick={() => setSheet({ kind: "all" })}>
                Manage
              </button>
            </section>
          )}

          <footer className="muted small">
            Routes by{" "}
            <a href="https://transitous.org" target="_blank" rel="noopener">
              Transitous
            </a>{" "}
            using{" "}
            <a href="https://transitous.org/sources/" target="_blank" rel="noopener">
              these data sources
            </a>
            , ways round cobblestones by{" "}
            <a href="https://brouter.de/brouter/" target="_blank" rel="noopener">
              BRouter
            </a>
            . Map and street data ©{" "}
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">
              OpenStreetMap contributors
            </a>
            , tiles by{" "}
            <a href="https://openfreemap.org" target="_blank" rel="noopener">
              OpenFreeMap
            </a>{" "}
            /{" "}
            <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">
              OpenMapTiles
            </a>
            . Weather by{" "}
            <a href="https://open-meteo.com/" target="_blank" rel="noopener">
              Open-Meteo.com
            </a>{" "}
            (
            <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">
              CC BY 4.0
            </a>
            ). Elevator status:{" "}
            <a href="https://developers.deutschebahn.com/db-api-marketplace/apis/product/fasta" target="_blank" rel="noopener">
              DB InfraGO (FaSta)
            </a>
            ,{" "}
            <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">
              CC BY 4.0
            </a>
            .
          </footer>
          {sheet && <SavedPlacesSheet request={sheet} saved={saved} near={center} onChange={updateSaved} onClose={() => setSheet(null)} />}
          {report && (
            <ReportSheet
              search={status.kind === "done" && status.itineraries.length > 0 ? reportSearch(status.from.name, status.to.name, status.itineraries) : null}
              onClose={() => setReport(null)}
              returnFocus={{
                opener: report.opener,
                fallback: () => (report.from === "settings" ? settingsGearRef.current : findRouteRef.current),
              }}
            />
          )}
          {historyOpen && <HistorySheet settings={settings} onChange={changeSettings} onClose={() => setHistoryOpen(false)} />}
          {settingsOpen && (
            <SettingsSheet
              settings={settings}
              focus={settingsFocus}
              onChange={changeSettings}
              onClose={() => {
                setSettingsOpen(false);
                setSettingsFocus(null);
                if (movedInRef.current) window.location.reload();
              }}
              onReport={(opener) => setReport({ from: "settings", opener })}
              onCopied={() => {
                setMovedNotice(localStorage, "copied");
                setMovedNote(true);
              }}
              onAdded={() => {
                appSync()?.changedHere();
                movedInRef.current = true;
                // A change made before Done builds on the settings just added, not over them.
                setSettings(loadSettings());
              }}
            />
          )}
        </div>
      )}

      <RouteMap
        itinerary={trip ? tripMapItinerary : selectedItinerary}
        alternatives={alternatives}
        onSelect={openRoute}
        from={from && isLocated(from) ? from : null}
        to={to && isLocated(to) ? to : null}
        savedPlaces={savedOnMap}
        onCenterChange={setCenter}
        rider={gps}
        trip={trip}
        follow={trip && following}
        onUserPan={() => setFollowing(false)}
        onSavedPlace={goToSaved}
        onRouteToStation={trip ? undefined : routeToStation}
        onOpenStation={trip ? undefined : setStation}
        me={whereIAm}
        focusLeg={trip ? null : focusLeg}
        stairs={stairsStations(trip ? tripItinerary : selectedItinerary, settings.elevators)}
        elevatorsOut={[...elevatorsOut(trip ? tripItinerary : selectedItinerary, settings.elevators), ...(trip ? outOnTrip : [])]}
      />

      {/* From the start: where the user is if location is already allowed (never asked for here), else central Berlin. */}
      <WeatherChip
        trip={trip}
        at={
          trip
            ? (gps?.position ?? null)
            : (whereIAm ??
              (from && isLocated(from) ? [from.lon, from.lat] : (selectedItinerary?.legs[0]?.geometry[0] ?? BERLIN)))
        }
      />

      {station && !trip && (
        <StationSheet
          station={station}
          onRoute={() => {
            setStation(null);
            routeToStation(stationPlace(station.name, station.at));
          }}
          onClose={() => setStation(null)}
        />
      )}

      {arrivedAt?.shownAt != null && (
        <div key={arrivedAt.shownAt} className={arrivedAt.paused ? "arrived paused" : "arrived"} role="status">
          <b>You have arrived</b>
          {arrivedAt.paused ? (
            <span>Your paused trip ended when you reached {arrivedAt.name || "your destination"}</span>
          ) : (
            arrivedAt.name && <span>{arrivedAt.name}</span>
          )}
        </div>
      )}

      {trip && tripItinerary && status.kind === "done" && (
        <TripPanel
          settings={settings}
          itinerary={tripItinerary}
          destination={status.to}
          onPosition={setGps}
          onReroute={(next) => {
            const [renamed] = withPlaceNames([next], HERE, status.to);
            setTripItinerary(renamed);
            const rerouted = tripRef.current?.rerouted;
            tripRef.current = { itineraries: status.itineraries, selected, from: status.from, to: status.to, itinerary: renamed, ...(rerouted ? { rerouted } : {}) };
            saveTrip();
          }}
          onFix={recordFix}
          clock={tripClock(tripRef.current, logRef.current)}
          onPause={() => setPaused(true)}
          onResume={() => setPaused(false)}
          following={following}
          onRecenter={() => setFollowing(true)}
          wake={wake}
          onArrive={arrive}
          onEnd={endTrip}
          onElevatorsOut={setOutOnTrip}
          onTrainsTaken={setTrainsTaken}
          startNotice={startNotice}
          rerouted={tripRef.current?.rerouted}
          onTrainRerouted={(key) => {
            const current = tripRef.current;
            if (!current) return;
            tripRef.current = { ...current, rerouted: withRerouted(current.rerouted, key) };
            saveTrip();
          }}
        />
      )}
    </main>
  );
}
