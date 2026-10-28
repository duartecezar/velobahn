"use client";

import type { Itinerary, Leg } from "@/lib/contract";
import { formatClock, formatDistance, formatDuration, legColor, legLabel } from "@/lib/format";

interface Props {
  itineraries: Itinerary[];
  selected: number;
  onSelect: (index: number) => void;
}

function cyclingSeconds(it: Itinerary): number {
  return it.legs.filter((l) => l.mode === "BIKE").reduce((sum, l) => sum + l.durationSec, 0);
}

function LegChip({ leg }: { leg: Leg }) {
  return (
    <span className={`chip chip-${leg.mode.toLowerCase()}`} style={leg.mode === "TRANSIT" ? { background: legColor(leg) } : undefined}>
      {legLabel(leg)}
      {leg.mode !== "TRANSIT" && <> {formatDuration(leg.durationSec)}</>}
    </span>
  );
}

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

export function ItineraryList({ itineraries, selected, onSelect }: Props) {
  return (
    <ol className="itineraries">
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
