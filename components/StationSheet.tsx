"use client";

import { useEffect, useRef, useState } from "react";
import { stationDepartures } from "@/lib/api-client";
import type { Departure } from "@/lib/contract";
import { leavesIn, STATION_SHOWN } from "@/lib/departures";
import { formatClock, shortStationName } from "@/lib/format";
import { lineStyle } from "@/lib/line-colors";
import { platformOf } from "@/lib/platform";
import { ModeSign } from "./ItineraryList";
import { PlatformBadge } from "./PlatformBadge";
import type { StationTap } from "./station-card";

type Board = { kind: "loading" } | { kind: "done"; list: Departure[]; at: number } | { kind: "unavailable" };

const BIKE_ICON = (
  <svg viewBox="0 0 24 16" width="18" height="12" aria-hidden="true">
    <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="5" cy="11" r="4" />
      <circle cx="19" cy="11" r="4" />
      <path d="M5 11 9 3h6l4 8M9 3l3 8h-7M8 1h3" />
    </g>
  </svg>
);

/** One departure: the line, where it goes, the platform and bikes; then when, with the delay. */
function DepartureRow({ departure, nowMs }: { departure: Departure; nowMs: number }) {
  const style = lineStyle({ lineName: departure.line, transitMode: departure.mode, color: departure.color });
  const { minutes, lateMin } = leavesIn(departure, nowMs);
  const scheduled = formatClock(departure.scheduledTime);
  return (
    <li className={departure.cancelled ? "station-departure cancelled" : "station-departure"}>
      <span className="chip-group">
        <ModeSign leg={{ transitMode: departure.mode }} />
        <span className="chip" style={{ background: style.bg, color: style.fg }}>
          {departure.line}
        </span>
      </span>
      <span className="station-departure-where">
        <span className="station-departure-to">{shortStationName(departure.headsign) || departure.line}</span>
        <span className="muted small">
          {departure.track && <PlatformBadge platform={platformOf(departure.track, departure.scheduledTrack)!} word="Pl." />}
          {departure.bikesAllowed === true && (
            <span className="bikes-ok" title="Bikes allowed" aria-label="Bikes allowed">
              {BIKE_ICON}
            </span>
          )}
          {departure.bikesAllowed === false && <span className="bikes-no">No bikes</span>}
        </span>
      </span>
      <span className="station-departure-when">
        {departure.cancelled ? (
          <>
            <b className="station-cancelled">Cancelled</b>
            <s className="muted small">{scheduled}</s>
          </>
        ) : (
          <>
            <b>{minutes === null ? formatClock(departure.time) : minutes === 0 ? "now" : `${minutes} min`}</b>
            <span className="muted small">
              {scheduled}
              {lateMin > 0 && <span className="late"> +{lateMin}</span>}
            </span>
          </>
        )}
      </span>
    </li>
  );
}

/**
 * A station tapped on the map: its name, "Route here", and its next trains, fetched once when
 * it opens and again only with Refresh. A sheet over the bottom of the screen, closed with ×.
 */
export function StationSheet({ station, onRoute, onClose }: { station: StationTap; onRoute: () => void; onClose: () => void }) {
  const [board, setBoard] = useState<Board>({ kind: "loading" });
  const [shown, setShown] = useState(STATION_SHOWN);
  const abortRef = useRef<AbortController | null>(null);
  const [lon, lat] = station.at;

  async function load() {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setBoard({ kind: "loading" });
    const list = await stationDepartures({ lat, lon }, controller.signal);
    if (controller.signal.aborted) return;
    setBoard(list ? { kind: "done", list, at: Date.now() } : { kind: "unavailable" });
  }

  // Another station: its own departures, from the top of the list.
  useEffect(() => {
    setShown(STATION_SHOWN);
    void load();
    return () => abortRef.current?.abort();
  }, [lat, lon]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <section className="station-sheet" aria-label={`${station.name}: departures`}>
      <header className="station-sheet-head">
        <div className="station-card-title">
          {station.kind.split("").map((sign) => (
            <span key={sign} className={`mode-sign mode-${sign.toLowerCase()}`} aria-hidden="true">
              {sign}
            </span>
          ))}
          <h2 className="station-sheet-name">
            <b>{shortStationName(station.name)}</b>
          </h2>
        </div>
        <button type="button" className="station-sheet-close" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </header>
      <button type="button" className="station-card-route" onClick={onRoute}>
        Route here
      </button>
      <div className="station-sheet-sub">
        <h3>Departures</h3>
        {board.kind === "done" && <span className="muted small">at {formatClock(new Date(board.at).toISOString())}</span>}
        <button type="button" className="link small" onClick={() => void load()} disabled={board.kind === "loading"}>
          Refresh
        </button>
      </div>
      {board.kind === "loading" && <p className="muted small">Loading departures…</p>}
      {board.kind === "unavailable" && <p className="muted small">Departures unavailable</p>}
      {board.kind === "done" && board.list.length === 0 && <p className="muted small">No trains in the next hour.</p>}
      {board.kind === "done" && board.list.length > 0 && (
        <>
          <ol className="station-departures">
            {board.list.slice(0, shown).map((d) => (
              <DepartureRow key={`${d.line}-${d.scheduledTime}-${d.headsign}`} departure={d} nowMs={board.at} />
            ))}
          </ol>
          {board.list.length > shown && (
            <button type="button" className="link small station-more" onClick={() => setShown((n) => n + STATION_SHOWN)}>
              Load more
            </button>
          )}
        </>
      )}
    </section>
  );
}
