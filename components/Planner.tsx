"use client";

import { useEffect, useRef, useState } from "react";
import { plan } from "@/lib/api-client";
import type { Itinerary, LatLon, Place, PlanRequest } from "@/lib/contract";
import { toLocalInputValue } from "@/lib/format";
import { loadSavedPlaces, storeSavedPlaces, type SavedPlaces, type SavedSlot } from "@/lib/saved-places";
import { AddressInput } from "./AddressInput";
import { ItineraryList } from "./ItineraryList";
import { RouteMap } from "./RouteMap";
import { TimeControl, type TimeMode } from "./TimeControl";
import { TripPanel, type GpsFix } from "./TripPanel";

// MOTIS names coordinate endpoints "START" / "END"; show the user's own place names instead.
function withPlaceNames(itineraries: Itinerary[], from: Place, to: Place): Itinerary[] {
  const rename = <T extends { name: string }>(p: T): T =>
    p.name === "START" ? { ...p, name: from.name } : p.name === "END" ? { ...p, name: to.name } : p;
  return itineraries.map((it) => ({ ...it, legs: it.legs.map((l) => ({ ...l, from: rename(l.from), to: rename(l.to) })) }));
}

type Status = { kind: "idle" } | { kind: "loading" } | { kind: "error"; message: string } | { kind: "done"; itineraries: Itinerary[] };

export function Planner() {
  const [from, setFrom] = useState<Place | null>(null);
  const [to, setTo] = useState<Place | null>(null);
  const [saved, setSaved] = useState<SavedPlaces>({});
  const [timeMode, setTimeMode] = useState<TimeMode>("now");
  const [timeValue, setTimeValue] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [selected, setSelected] = useState(0);
  const [center, setCenter] = useState<LatLon | undefined>(undefined);
  const [trip, setTrip] = useState(false);
  const [following, setFollowing] = useState(true);
  const [gps, setGps] = useState<GpsFix | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // localStorage is only available after mount.
  useEffect(() => setSaved(loadSavedPlaces()), []);

  function saveAs(slot: SavedSlot, place: Place) {
    const next = { ...saved, [slot]: place };
    setSaved(next);
    storeSavedPlaces(next);
  }

  function forget(slot: SavedSlot) {
    const next = { ...saved };
    delete next[slot];
    setSaved(next);
    storeSavedPlaces(next);
  }

  function changeTimeMode(mode: TimeMode) {
    setTimeMode(mode);
    if (mode !== "now" && !timeValue) setTimeValue(toLocalInputValue(new Date()));
  }

  function clearResults() {
    abortRef.current?.abort();
    setStatus({ kind: "idle" });
  }

  async function search(e?: React.FormEvent) {
    e?.preventDefault();
    if (!from || !to) return;
    const req: PlanRequest = { from, to };
    if (timeMode !== "now") {
      const date = new Date(timeValue);
      if (Number.isNaN(date.getTime())) {
        setStatus({ kind: "error", message: "Please pick a valid date and time." });
        return;
      }
      req.time = date.toISOString();
      req.arriveBy = timeMode === "arrive";
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setStatus({ kind: "loading" });
    try {
      const res = await plan(req, controller.signal);
      setSelected(0);
      setStatus({ kind: "done", itineraries: withPlaceNames(res.itineraries, from, to) });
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

  function startTrip() {
    setFollowing(true);
    setTrip(true);
  }

  function endTrip() {
    setTrip(false);
    setGps(null);
  }
  const commute =
    saved.home && saved.work
      ? [
          { label: "Home → Work", from: saved.home, to: saved.work },
          { label: "Work → Home", from: saved.work, to: saved.home },
        ]
      : [];

  return (
    <div className={trip ? "app trip-mode" : "app"}>
      <aside className="panel">
        <header>
          <h1>Bike Project</h1>
          <p className="muted">Ride, take the train with your bike, ride again.</p>
        </header>

        {commute.length > 0 && (
          <div className="commute">
            {commute.map((c) => (
              <button
                key={c.label}
                type="button"
                className="pill"
                onClick={() => {
                  setFrom(c.from);
                  setTo(c.to);
                  clearResults();
                }}
              >
                {c.label}
              </button>
            ))}
          </div>
        )}

        <form onSubmit={search} className="form">
          <AddressInput
            label="From"
            placeholder="Start address or station"
            value={from}
            onChange={(p) => {
              setFrom(p);
              clearResults();
            }}
            saved={saved}
            onSave={saveAs}
            near={to ?? center}
          />
          <button type="button" className="swap" onClick={swap} aria-label="Swap start and destination" title="Swap">
            ⇅
          </button>
          <AddressInput
            label="To"
            placeholder="Destination address or station"
            value={to}
            onChange={(p) => {
              setTo(p);
              clearResults();
            }}
            saved={saved}
            onSave={saveAs}
            near={from ?? center}
          />
          <TimeControl mode={timeMode} value={timeValue} onModeChange={changeTimeMode} onValueChange={setTimeValue} />
          <button type="submit" className="primary" disabled={!from || !to || status.kind === "loading"}>
            {status.kind === "loading" ? "Searching…" : "Find route"}
          </button>
        </form>

        <section className="results" aria-live="polite">
          {status.kind === "error" && <p className="error">{status.message}</p>}
          {status.kind === "done" && itineraries.length === 0 && (
            <p>No route found where every train or bus allows bikes. Try another time.</p>
          )}
          {itineraries.length > 0 && (
            <>
              <ItineraryList itineraries={itineraries} selected={selected} onSelect={setSelected} />
              <button type="button" className="primary" onClick={startTrip}>
                Start trip
              </button>
              <p className="muted small">
                Start trip follows you on the map with GPS. Your location stays on this device: it is never sent or
                stored.
              </p>
              <p className="muted small">
                Times assume an average cycling speed of 17 km/h. Bikes are carried only if there is room; prams and
                wheelchairs go first. You need a bike ticket.
              </p>
            </>
          )}
        </section>

        {(saved.home || saved.work) && (
          <section className="saved muted small">
            {(["home", "work"] as const).map(
              (slot) =>
                saved[slot] && (
                  <div key={slot}>
                    {slot === "home" ? "Home" : "Work"}: {saved[slot].name}{" "}
                    <button type="button" className="link" onClick={() => forget(slot)}>
                      Forget
                    </button>
                  </div>
                ),
            )}
            <div>Saved only in this browser.</div>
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
          .
        </footer>
      </aside>

      <RouteMap
        itinerary={selectedItinerary}
        from={from}
        to={to}
        onCenterChange={setCenter}
        userPosition={gps?.position ?? null}
        trip={trip}
        follow={trip && following}
        onUserPan={() => setFollowing(false)}
      />

      {trip && selectedItinerary && (
        <TripPanel
          itinerary={selectedItinerary}
          onPosition={setGps}
          following={following}
          onRecenter={() => setFollowing(true)}
          onEnd={endTrip}
        />
      )}
    </div>
  );
}
