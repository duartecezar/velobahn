"use client";

import { useEffect, useRef } from "react";
import type { Itinerary, Leg } from "@/lib/contract";
import { formatClock, formatDistance, formatDuration, legColor, legLabel } from "@/lib/format";
import { lineStyle } from "@/lib/line-colors";

interface Props {
  itineraries: Itinerary[];
  selected: number;
  onSelect: (index: number) => void;
  /** Start the selected route in trip mode. */
  onStart: () => void;
}

function cyclingSeconds(it: Itinerary): number {
  return it.legs.filter((l) => l.mode === "BIKE").reduce((sum, l) => sum + l.durationSec, 0);
}

/** The S-Bahn / U-Bahn sign before the line badge, as in Google Maps. */
export function ModeSign({ leg }: { leg: Leg }) {
  if (leg.transitMode === "SUBURBAN") return <span className="mode-sign mode-s" aria-hidden="true">S</span>;
  if (leg.transitMode === "SUBWAY") return <span className="mode-sign mode-u" aria-hidden="true">U</span>;
  return null;
}

function LegChip({ leg }: { leg: Leg }) {
  if (leg.mode !== "TRANSIT") {
    return (
      <span className={`chip chip-${leg.mode.toLowerCase()}`}>
        {legLabel(leg)} {formatDuration(leg.durationSec)}
      </span>
    );
  }
  const style = lineStyle(leg);
  return (
    <span className="chip-group">
      <ModeSign leg={leg} />
      <span className="chip" style={{ background: style.bg, color: style.fg }}>
        {legLabel(leg)}
      </span>
    </span>
  );
}

const START_ICON = (
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
    <path d="M8 1 14 14 8 10.8 2 14Z" fill="currentColor" />
  </svg>
);

function LegDetail({ leg }: { leg: Leg }) {
  let what: string;
  if (leg.mode === "BIKE") what = `Ride to ${leg.to.name}`;
  else if (leg.mode === "WALK") what = `Push your bike to ${leg.to.name}`;
  else what = `${leg.lineName ?? leg.transitMode ?? "Transit"}${leg.headsign ? ` towards ${leg.headsign}` : ""}`;

  return (
    <li className="leg">
      <span className="leg-bar" style={{ background: legColor(leg) }} />
      <div>
        <div className="leg-time">
          {formatClock(leg.startTime)} · {leg.from.name}
        </div>
        <div className="leg-what">
          {what}
          <span className="muted">
            {" "}
            · {formatDuration(leg.durationSec)}
            {leg.distanceM != null && leg.mode !== "TRANSIT" && <> · {formatDistance(leg.distanceM)}</>}
            {leg.mode === "TRANSIT" && leg.agencyName && <> · {leg.agencyName}</>}
          </span>
        </div>
        {leg.mode === "TRANSIT" && (
          <div className="leg-time muted">
            {formatClock(leg.endTime)} · get off at {leg.to.name}
          </div>
        )}
      </div>
    </li>
  );
}

export function ItineraryList({ itineraries, selected, onSelect, onStart }: Props) {
  // A route picked on the map: bring its card (and its Start button) into view.
  const listRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    listRef.current?.querySelector(".itinerary.selected")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [selected]);

  return (
    <ol className="itineraries" ref={listRef}>
      {itineraries.map((it, i) => {
        const isSelected = i === selected;
        const realTime = it.legs.some((l) => l.realTime);
        return (
          <li key={`${it.startTime}-${i}`} className={isSelected ? "itinerary selected" : "itinerary"}>
            <button type="button" className="itinerary-head" aria-expanded={isSelected} onClick={() => onSelect(i)}>
              <span className="total">{formatDuration(it.durationSec)}</span>
              <span className="times">
                {formatClock(it.startTime)} – {formatClock(it.endTime)}
                {realTime && <span className="live" title="Includes real-time data"> live</span>}
              </span>
              <span className="chips">
                {it.legs.map((leg, j) => (
                  <LegChip key={j} leg={leg} />
                ))}
              </span>
              <span className="muted summary">
                {formatDuration(cyclingSeconds(it))} cycling · {it.transfers} {it.transfers === 1 ? "transfer" : "transfers"}
              </span>
            </button>
            {isSelected && (
              <button type="button" className="primary start" onClick={onStart}>
                {START_ICON} Start
              </button>
            )}
            {isSelected && (
              <ol className="legs">
                {it.legs.map((leg, j) => (
                  <LegDetail key={j} leg={leg} />
                ))}
                <li className="leg">
                  <span className="leg-bar end" />
                  <div className="leg-time">
                    {formatClock(it.endTime)} · {it.legs[it.legs.length - 1]?.to.name ?? "Destination"}
                  </div>
                </li>
              </ol>
            )}
          </li>
        );
      })}
    </ol>
  );
}
