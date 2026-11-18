"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { plan } from "@/lib/api-client";
import type { Itinerary, LatLon, Place, PlanRequest } from "@/lib/contract";
import { shortStationName, toLocalInputValue } from "@/lib/format";
import { HERE, isHere, isLocated, locateHere, locateHereIfAllowed, LocationError } from "@/lib/here";
import {
  allSaved,
  asPlace,
  findByPlace,
  iconOf,
  loadSavedPlaces,
  NO_SAVED_PLACES,
  setSlot,
  storeSavedPlaces,
  type SavedPlaces,
  type SavedSlot,
} from "@/lib/saved-places";
import { AddressInput } from "./AddressInput";
import { ItineraryList } from "./ItineraryList";
import { BERLIN, RouteMap, type Alternative, type RiderFix } from "./RouteMap";
import type { MapSavedPlace } from "./saved-places-layer";
import { SavedPlacesSheet, type SheetRequest } from "./SavedPlacesSheet";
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
/** A saved trip this long after its planned arrival is over. */
const TRIP_EXPIRES_MS = 3 * 3600_000;
/** How long "You have arrived" stays on the map. */
const ARRIVED_NOTE_MS = 5000;

interface SavedTrip {
  itineraries: Itinerary[];
  selected: number;
  from: Place;
  to: Place;
  /** The route being ridden; differs from the selected one after re-routing. */
  itinerary: Itinerary;
}

function loadTrip(): SavedTrip | null {
  try {
    const raw = localStorage.getItem(TRIP_KEY);
    if (!raw) return null;
    const trip = JSON.parse(raw) as SavedTrip;
    if (Date.now() > Date.parse(trip.itinerary.endTime) + TRIP_EXPIRES_MS) {
      localStorage.removeItem(TRIP_KEY);
      return null;
    }
    return trip;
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

export function Planner() {
  // Start from where the user is, like Google Maps; tapping the field changes it.
  const [from, setFrom] = useState<Place | null>(HERE);
  const [to, setTo] = useState<Place | null>(null);
  const [saved, setSaved] = useState<SavedPlaces>(NO_SAVED_PLACES);
  const [sheet, setSheet] = useState<SheetRequest | null>(null);
  const [timeMode, setTimeMode] = useState<TimeMode>("now");
  const [timeValue, setTimeValue] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [selected, setSelected] = useState(0);
  const [center, setCenter] = useState<LatLon | undefined>(undefined);
  const [trip, setTrip] = useState(false);
  const [following, setFollowing] = useState(true);
  const [gps, setGps] = useState<RiderFix | null>(null);
  // The route being ridden. Starts as the selected one and is replaced on re-routing.
  const [tripItinerary, setTripItinerary] = useState<Itinerary | null>(null);
  const [arrivedAt, setArrivedAt] = useState<string | null>(null);
  // A leg tapped in the route card; the count makes a second tap on the same leg zoom again.
  const [focusLeg, setFocusLeg] = useState<{ legIndex: number; count: number } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const resultsRef = useRef<HTMLElement>(null);
  const findRouteRef = useRef<HTMLButtonElement>(null);
  const typedRef = useRef(false);
  const wake = useWakeLock(trip);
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
      resultsRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [status]);

  useEffect(() => {
    if (arrivedAt === null) return;
    const id = setTimeout(() => setArrivedAt(null), ARRIVED_NOTE_MS);
    return () => clearTimeout(id);
  }, [arrivedAt]);

  // localStorage is only available after mount.
  useEffect(() => setSaved(loadSavedPlaces()), []);

  // Carry on with a trip started before the page loaded (see TRIP_KEY).
  useEffect(() => {
    const saved = loadTrip();
    if (!saved) return;
    setFrom(saved.from);
    setTo(saved.to);
    setStatus({ kind: "done", itineraries: saved.itineraries, from: saved.from, to: saved.to });
    setSelected(saved.selected);
    setTripItinerary(saved.itinerary);
    setFollowing(true);
    setTrip(true);
  }, []);

  // If location is already allowed, show "Your location" on the map and bias the search around it.
  useEffect(() => {
    void locateHereIfAllowed().then((here) => {
      if (here) setFrom((current) => (isHere(current) ? here : current));
    });
  }, []);

  function updateSaved(next: SavedPlaces) {
    setSaved(next);
    storeSavedPlaces(next);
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

  function clearResults() {
    abortRef.current?.abort();
    setStatus({ kind: "idle" });
  }

  function changeTo(place: Place | null) {
    setTo(place);
    // One tap on a place is enough: the trip starts from where the user is.
    if (place) setFrom((current) => (!current || current.id === place.id ? HERE : current));
    clearResults();
  }

  function goToSaved(id: string) {
    const entry = allSaved(saved).find((e) => e.id === id);
    if (!entry) return;
    changeTo(asPlace(entry));
    findRouteRef.current?.scrollIntoView({ block: "nearest" });
  }

  async function search(e?: React.FormEvent) {
    e?.preventDefault();
    if (!from || !to) {
      // The button always answers: a silent grey button looks broken.
      const missing = to ? "start" : "destination";
      setStatus({ kind: "error", message: `Choose a ${missing} first: tap a saved place, or pick an address from the list.` });
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setStatus({ kind: "loading" });
    let start = from;
    let end = to;
    try {
      // A fresh fix for "Your location" on every search: the user may have moved.
      if (isHere(start)) start = await locateHere();
      if (isHere(end)) end = await locateHere();
    } catch (err) {
      if (controller.signal.aborted) return;
      setStatus({ kind: "error", message: err instanceof LocationError ? err.message : "Couldn't find your location." });
      return;
    }
    if (controller.signal.aborted) return;
    if (isHere(from)) setFrom(start);
    if (isHere(to)) setTo(end);
    const req: PlanRequest = { from: start, to: end };
    if (timeMode !== "now") {
      const date = new Date(timeValue);
      if (Number.isNaN(date.getTime())) {
        setStatus({ kind: "error", message: "Please pick a valid date and time." });
        return;
      }
      req.time = date.toISOString();
      req.arriveBy = timeMode === "arrive";
    }
    try {
      const res = await plan(req, controller.signal);
      setSelected(0);
      setStatus({ kind: "done", itineraries: withPlaceNames(res.itineraries, start, end), from: start, to: end });
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      setStatus({ kind: "error", message: (err as Error).message });
    }
  }

  function swap() {
    setFrom(to);
    setTo(from);
    clearResults();
  }

  const itineraries = status.kind === "done" ? status.itineraries : [];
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

  async function startTrip() {
    if (!selectedItinerary || status.kind !== "done") return;
    (document.activeElement as HTMLElement | null)?.blur();
    // Asked now, while this tap counts as the user's; the reload would close the prompt.
    await askCompassPermission();
    const saved = storeTrip({
      itineraries: status.itineraries,
      selected,
      from: status.from,
      to: status.to,
      itinerary: selectedItinerary,
    });
    if (saved && typedRef.current) {
      history.scrollRestoration = "manual";
      location.reload();
      return;
    }
    setTripItinerary(selectedItinerary);
    setFollowing(true);
    setTrip(true);
  }

  function endTrip() {
    storeTrip(null);
    setTrip(false);
    setTripItinerary(null);
    setGps(null);
  }

  function arrive() {
    const name = status.kind === "done" ? (status.to.kind === "stop" ? shortStationName(status.to.name) : status.to.name) : "";
    endTrip();
    setFrom(HERE);
    setTo(null);
    clearResults();
    setArrivedAt(name);
  }

  return (
    <div className={trip ? "app trip-mode" : "app"}>
      {/* Not rendered during a trip, so no text field is left with typing for the phone to undo. */}
      {!trip && (
        <aside className="panel">
          <header>
            <h1>Bike Project</h1>
            <p className="muted">Ride, take the train with your bike, ride again.</p>
          </header>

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
            <TimeControl mode={timeMode} value={timeValue} onModeChange={changeTimeMode} onValueChange={setTimeValue} />
            <button ref={findRouteRef} type="submit" className="primary" disabled={status.kind === "loading"}>
              {status.kind === "loading" ? "Searching…" : "Find route"}
            </button>
          </form>

          <section ref={resultsRef} className="results" aria-live="polite">
            {status.kind === "error" && <p className="error">{status.message}</p>}
            {status.kind === "done" && itineraries.length === 0 && (
              <p>No route found where every train or bus allows bikes. Try another time.</p>
            )}
            {itineraries.length > 0 && (
              <>
                <ItineraryList
                  itineraries={itineraries}
                  selected={selected}
                  onSelect={setSelected}
                  onStart={startTrip}
                  onFocusLeg={(legIndex) => setFocusLeg((f) => ({ legIndex, count: (f?.count ?? 0) + 1 }))}
                />
                <p className="muted small">
                  Start follows you on the map with GPS. Your location is sent only to find a route from where you
                  are (when you search, or when you leave the route) and is not saved by this app.
                </p>
                <p className="muted small">
                  Times assume 13 km/h, the average cycling speed in Berlin. Bikes are carried only if there is room; prams and
                  wheelchairs go first. You need a bike ticket.
                </p>
              </>
            )}
          </section>

          {allSaved(saved).length > 0 && (
            <section className="saved muted small">
              Saved places stay only in this browser.{" "}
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
            . Map data ©{" "}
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
            ).
          </footer>
          {sheet && <SavedPlacesSheet request={sheet} saved={saved} near={center} onChange={updateSaved} onClose={() => setSheet(null)} />}
        </aside>
      )}

      <RouteMap
        itinerary={trip ? tripItinerary : selectedItinerary}
        alternatives={alternatives}
        onSelect={setSelected}
        from={from && isLocated(from) ? from : null}
        to={to && isLocated(to) ? to : null}
        savedPlaces={savedOnMap}
        onCenterChange={setCenter}
        rider={gps}
        trip={trip}
        follow={trip && following}
        onUserPan={() => setFollowing(false)}
        onSavedPlace={goToSaved}
        me={whereIAm}
        focusLeg={trip ? null : focusLeg}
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

      {arrivedAt !== null && (
        <div className="arrived" role="status">
          <b>You have arrived</b>
          {arrivedAt && <span>{arrivedAt}</span>}
        </div>
      )}

      {trip && tripItinerary && status.kind === "done" && (
        <TripPanel
          itinerary={tripItinerary}
          destination={status.to}
          onPosition={setGps}
          onReroute={(next) => {
            const [renamed] = withPlaceNames([next], HERE, status.to);
            setTripItinerary(renamed);
            storeTrip({ itineraries: status.itineraries, selected, from: status.from, to: status.to, itinerary: renamed });
          }}
          following={following}
          onRecenter={() => setFollowing(true)}
          wake={wake}
          onArrive={arrive}
          onEnd={endTrip}
        />
      )}
    </div>
  );
}
