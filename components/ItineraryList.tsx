"use client";

import { useEffect, useRef, useState } from "react";
import { askOtherTrains, departures, trainStatus } from "@/lib/api-client";
import type { Departure, Itinerary, Leg, OtherTrain } from "@/lib/contract";
import { formatClock, formatDistance, formatDuration, legColor, legLabel, shortStationName } from "@/lib/format";
import { COBBLES_SHOWN_FROM_M, cobblesText, fewerCobblesIndex, itineraryCobblesM } from "@/lib/cobblestones";
import { roundNote } from "@/lib/fewer-cobbles";
import { lineStyle } from "@/lib/line-colors";
import { boardAtText, boardingPlatform, legPlatform, platformOf, platformText } from "@/lib/platform";
import { fillKey, legsToFill, platformFiller } from "@/lib/platform-fill";
import { otherTrainsKey, otherTrainsShown, wantsOtherTrains } from "@/lib/other-trains";
import { legNotices, REPLACEMENT_BIKES, replacementText, replacementTitle, type TrainNotice } from "@/lib/train-notices";
import type { TrainCheck } from "@/lib/train-status";
import { cyclingSec, profileLabel, vsFastestText } from "@/lib/profiles";
import { PlatformBadge } from "./PlatformBadge";
import { detourText, stationDetours, type DetourSide } from "@/lib/station-detour";
import { elevatorText } from "@/lib/elevator-legs";
import { ticketNote, VBB_BIKE_TICKETS_URL } from "@/lib/bike-ticket";
import { isAvoided, type BikeTicket, type ElevatorMode, type TrainType } from "@/lib/settings";
import { elevatorLines } from "@/lib/elevator-mode";
import { offeredTrains } from "@/lib/trip-trains";
import { cardId } from "@/lib/card-identity";
import { scrollToSelected } from "@/lib/select-route-scroll";

interface Props {
  itineraries: Itinerary[];
  /** The route highlighted on the map. */
  selected: number;
  /** The card open with Start and the legs; none after a search. */
  open: number | null;
  /** A card tapped: open it (and choose its route), or close it with null. */
  onOpen: (index: number | null) => void;
  /** Start the selected route in trip mode. */
  onStart: () => void;
  /** Start is checking the first train with the BVG, or found it cancelled there. */
  startCheck?: StartCheck;
  /** Search again from the same places, for a route without the cancelled train. */
  onNewRoute: () => void;
  /** Show one leg of the selected route on the map. */
  onFocusLeg: (legIndex: number) => void;
  /** "My bike ticket" from Settings, for the route's ticket line (lib/bike-ticket.ts); none once it has ended. */
  ticket: BikeTicket;
  /** Its last day, when its dates are set: a trip on a later day is told so. */
  ticketTo?: string;
  /** Train types the rider leaves out: never offered in a leg's lists. */
  avoid: readonly TrainType[];
  /** How much elevators matter (lib/elevator-mode.ts): what each route says about its stations. */
  elevators: ElevatorMode;
  /** Open Settings, to set the bike ticket. */
  onOpenSettings: () => void;
}

/** Platforms Transitous lacks, from the BVG, for the legs of an opened card (lib/platform-fill.ts). */
const fillPlatform = platformFiller((leg) => trainStatus(leg, "platform"));

/** How many of the line's next departures to list. */
const DEPARTURES_SHOWN = 5;
/** Look a little before the planned train too: the rider may be early. */
const DEPARTURES_FROM_MS = 5 * 60_000;

type DeparturesState = { kind: "loading" } | { kind: "done"; list: Departure[] } | { kind: "error" };

export type StartCheck = { kind: "checking" } | { kind: "cancelled"; leg: Leg };

/** "S85 at 10:21": a train as the rider knows it, by its line and planned time. */
export function trainName(leg: Leg): string {
  return `${leg.lineName ?? "train"} at ${formatClock(leg.scheduledStartTime ?? leg.startTime)}`;
}

/** The S-Bahn / U-Bahn sign before the line badge, as in Google Maps. */
export function ModeSign({ leg }: { leg: Pick<Leg, "transitMode"> }) {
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
    <span className={leg.cancelled ? "chip-group cancelled" : "chip-group"}>
      <ModeSign leg={leg} />
      <span className="chip" style={{ background: style.bg, color: style.fg }}>
        {leg.cancelled ? <s>{legLabel(leg)}</s> : legLabel(leg)}
      </span>
      {leg.cancelled && <span className="chip-cancelled">Cancelled</span>}
    </span>
  );
}

const START_ICON = (
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
    <path d="M8 1 14 14 8 10.8 2 14Z" fill="currentColor" />
  </svg>
);

/** The phone's "Reduce motion" (or the browser's), where there is a window to ask. */
export const reducedMotion = (): boolean =>
  typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const minutesFromNow = (iso: string) => Math.round((Date.parse(iso) - Date.now()) / 60_000);

/** "3 stops before you get off": the stops on the way, then the one to get off at, in bold. */
function StopsOnTheWay({ leg, replaced = false }: { leg: Leg; replaced?: boolean }) {
  const stops = leg.stops ?? [];
  if (stops.length === 0) return null;
  // A bus replaces the train (D1): the time and the station, not the train's platform.
  const alighting = replaced ? null : legPlatform(leg, "to");
  return (
    <>
      <h3>
        {stops.length} {stops.length === 1 ? "stop" : "stops"} before you get off
      </h3>
      <ol className="leg-stops" aria-label="Stops on the way">
        {stops.map((stop, i) => (
          <li key={i}>
            <span className="leg-stop-time">{formatClock(stop.departure ?? stop.arrival ?? leg.startTime)}</span>
            {shortStationName(stop.name)}
          </li>
        ))}
        <li className="leg-stop-off">
          <span className="leg-stop-time">{formatClock(leg.endTime)}</span>
          <span>
            {shortStationName(leg.to.name)} · get off
            {alighting && (
              <>
                {" "}
                <PlatformBadge platform={alighting} word="Pl." />
              </>
            )}
          </span>
        </li>
      </ol>
    </>
  );
}

/** One other train: the line, when it leaves and from which platform, and when it gets there. */
function OtherTrainRow({ train }: { train: OtherTrain }) {
  const style = lineStyle({ lineName: train.line, transitMode: train.mode });
  const late = Math.round((Date.parse(train.time) - Date.parse(train.scheduledTime)) / 60_000);
  const inMin = minutesFromNow(train.time);
  return (
    <li className={train.cancelled ? "other-train cancelled" : "other-train"}>
      <span className="chip-group">
        <ModeSign leg={{ transitMode: train.mode }} />
        <span className="chip" style={{ background: style.bg, color: style.fg }}>
          {train.line}
        </span>
      </span>
      <span className="departure-time">
        {train.cancelled ? <s>{formatClock(train.scheduledTime)}</s> : formatClock(train.scheduledTime)}
        {!train.cancelled && late > 0 && <span className="late"> +{late}</span>}
      </span>
      <span className="departure-what">
        {train.cancelled ? <b>Cancelled</b> : inMin <= 0 ? "now" : `in ${inMin} min`}
        {!train.cancelled && train.arrival && (
          <>
            {" "}
            <span className="muted other-train-arrival">· arr. {formatClock(train.arrival)}</span>
          </>
        )}
      </span>
      {train.track && <PlatformBadge platform={platformOf(train.track, train.scheduledTrack)!} word="Pl." />}
    </li>
  );
}

/**
 * A train leg opened: the stops it passes up to the one to get off at, the next departures of
 * the same line from the same platform, other trains to the same station, and who runs it.
 * Neither list offers a type of train the rider leaves out (Settings), as in trip mode.
 */
function TrainDetails({
  leg,
  state,
  others,
  bikesUnknown,
  avoid,
  notices,
  replacementBus,
}: {
  leg: Leg;
  state: DeparturesState | undefined;
  others: OtherTrain[] | undefined;
  /** The BVG's warnings for this train, from the platform asked when the card was opened. */
  notices?: TrainNotice[];
  /** From the same answer: a bus replaces this train (lib/train-status.ts). */
  replacementBus?: boolean;
  /** From the search without the bike condition: the timetable doesn't say this train takes bikes. */
  bikesUnknown: boolean;
  avoid: readonly TrainType[];
}) {
  const otherShown = otherTrainsShown(offeredTrains(leg, others ?? [], avoid), Date.now(), leg.lineName);
  const departures = state?.kind === "done" ? state.list.filter((d) => !isAvoided(avoid, d.mode)) : [];
  const alerts = legNotices(replacementBus ? [replacementText(leg), ...(leg.alerts ?? [])] : leg.alerts, notices);
  return (
    <div className="leg-details">
      {bikesUnknown && <p className="leg-note">Bikes may not be allowed: the timetable doesn&apos;t say this train takes them.</p>}
      {alerts.length > 0 && (
        <>
          {/* Opened, the collapsed row's "Notices" hint becomes this heading (D12). */}
          <h3 className="leg-alerts-title">Notices</h3>
          <ul className="leg-alerts" aria-label="Notices">
            {alerts.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </>
      )}
      <StopsOnTheWay leg={leg} replaced={replacementBus} />
      <h3>
        Next {leg.lineName ?? "trains"} from {leg.from.name}
      </h3>
      {!leg.from.stopId && <p className="muted small">No departure list for this stop.</p>}
      {state?.kind === "loading" && <p className="muted small">Loading…</p>}
      {state?.kind === "error" && <p className="muted small">Couldn&apos;t load the departures. Close and open this leg to try again.</p>}
      {state?.kind === "done" && departures.length === 0 && <p className="muted small">No other departures in the next hour.</p>}
      {state?.kind === "done" && departures.length > 0 && (
        <ul className="departures">
          {departures.slice(0, DEPARTURES_SHOWN).map((d) => {
            const late = Math.round((Date.parse(d.time) - Date.parse(d.scheduledTime)) / 60_000);
            const yours = Math.abs(Date.parse(d.time) - Date.parse(leg.startTime)) < 60_000;
            const inMin = minutesFromNow(d.time);
            return (
              <li key={d.scheduledTime + d.headsign} className={d.cancelled ? "cancelled" : yours ? "yours" : undefined}>
                <span className="departure-time">
                  {d.cancelled ? <s>{formatClock(d.scheduledTime)}</s> : formatClock(d.scheduledTime)}
                  {!d.cancelled && late > 0 && <span className="late"> +{late}</span>}
                </span>
                <span className="departure-what">
                  {d.cancelled ? <b>Cancelled</b> : inMin <= 0 ? "now" : `in ${inMin} min`}
                  {d.bikesAllowed === false && " · no bikes"}
                  {yours && !d.cancelled && " · your train"}
                </span>
                {d.track && <PlatformBadge platform={platformOf(d.track, d.scheduledTrack)!} word="Pl." />}
              </li>
            );
          })}
        </ul>
      )}
      {/* Only when the BVG found some: no space kept, and nothing said when it can't answer. */}
      {otherShown.length > 0 && (
        <>
          <h3>Other trains to {leg.to.name}</h3>
          <ul className="departures other-trains">
            {otherShown.map((t) => (
              <OtherTrainRow key={`${t.line}-${t.scheduledTime}`} train={t} />
            ))}
          </ul>
        </>
      )}
      {leg.agencyName && <p className="muted small leg-agency">Operated by {leg.agencyName}</p>}
    </div>
  );
}

function LegDetail({
  leg,
  open,
  onTap,
  details,
  detour,
  elevator,
  bvg,
}: {
  leg: Leg;
  open: boolean;
  onTap: () => void;
  details?: React.ReactNode;
  /** Where this bike leg rides a long way round a station. */
  detour?: DetourSide[];
  /** The station elevator this bike leg ends or starts at, in words. */
  elevator?: string;
  /** The BVG's answer for this train, when Transitous had no platform. */
  bvg?: TrainCheck;
}) {
  // A bus replaces this train (D1): no platform and no boarding advice, which were the train's.
  const replaced = bvg?.replacementBus === true;
  let what: string;
  if (leg.mode === "BIKE") what = `Ride to ${leg.to.name}`;
  else if (leg.mode === "WALK") what = `Push your bike to ${leg.to.name}`;
  else what = `${leg.lineName ?? leg.transitMode ?? "Transit"}${leg.headsign ? ` towards ${leg.headsign}` : ""}`;
  const transit = leg.mode === "TRANSIT";
  const boarding = replaced ? null : boardingPlatform(leg, bvg);
  const alighting = replaced ? null : legPlatform(leg, "to");
  // Collapsed, a train with ordinary warnings says so beside the chevron (D12); a bus alone has
  // D1's note instead. Only what is already known: nothing is asked for it.
  const noticesHint = transit && !open && legNotices(leg.alerts, bvg?.notices).length > 0;

  return (
    <li className="leg">
      <span className="leg-bar" style={{ background: legColor(leg) }} />
      <div>
        {/* A bike leg shows itself on the map; a train leg opens its stops and departures. */}
        <button type="button" className="leg-tap" aria-expanded={transit ? open : undefined} onClick={onTap}>
          <div className="leg-time">
            {leg.cancelled ? <s>{formatClock(leg.startTime)}</s> : formatClock(leg.startTime)} · {leg.from.name}
          </div>
          <div className={leg.cancelled ? "leg-what cancelled" : "leg-what"}>
            {leg.cancelled && <b>Cancelled · </b>}
            {what}
            <span className="muted">
              {" "}
              · {formatDuration(leg.durationSec)}
              {leg.distanceM != null && !transit && <> · {formatDistance(leg.distanceM)}</>}
            </span>
            {boarding && (
              <>
                {" "}
                <PlatformBadge platform={boarding} />
              </>
            )}
            {leg.boardAt && !replaced && (
              <span className="board-at">
                {boarding ? " · " : " "}
                {boardAtText(leg.boardAt)}
              </span>
            )}
            {noticesHint && <span className="leg-notices-hint">Notices</span>}
            {transit && (
              <span className="leg-chevron" aria-hidden="true">
                ›
              </span>
            )}
          </div>
          {transit && (
            <div className="leg-time muted">
              {formatClock(leg.endTime)} · get off at {leg.to.name}
              {alighting && ` · ${platformText(alighting)}`}
            </div>
          )}
          {!transit && (leg.cobblestonesM ?? 0) >= COBBLES_SHOWN_FROM_M && (
            <div className="leg-time muted">{cobblesText(leg.cobblestonesM!)} on cobblestones</div>
          )}
          {elevator && (
            <div className="leg-note leg-elevator">
              <span aria-hidden="true">🛗</span> {elevator}
            </div>
          )}
          {detour?.map((side) => (
            <div key={side} className="leg-note">
              {detourText(side)}
            </div>
          ))}
        </button>
        {open && details}
      </div>
    </li>
  );
}

/** A warning about the bike ticket's zones, for the compact card's 🎫: not the plain "required" within AB. */
function zoneWarning(itinerary: Itinerary, ticket: BikeTicket): boolean {
  // Zones only: a ticket ending before the trip is said in the card's ticket line.
  const note = ticketNote(itinerary, ticket);
  return note !== null && (!note.none || (itinerary.fareZone !== undefined && itinerary.fareZone !== "AB"));
}

/** The route's bike ticket, once for the whole route (P7): what it needs, or what the rider's ticket lacks. */
function TicketLine({
  itinerary,
  ticket,
  ticketTo,
  onOpenSettings,
}: {
  itinerary: Itinerary;
  ticket: BikeTicket;
  ticketTo?: string;
  onOpenSettings: () => void;
}) {
  const note = ticketNote(itinerary, ticket, ticketTo);
  if (!note) return null;
  return (
    <div className="ticket-note">
      <p>
        <b>{note.text}</b>
      </p>
      {note.none && (
        <p className="small">
          Travelling without one can lead to a fine.{" "}
          <a href={VBB_BIKE_TICKETS_URL} target="_blank" rel="noopener">
            VBB bike tickets
          </a>{" "}
          ·{" "}
          <button type="button" className="link" onClick={onOpenSettings}>
            Set your bike ticket in Settings
          </button>
        </p>
      )}
    </div>
  );
}

/**
 * Start, unless a train of the route is cancelled: by Transitous, already in the route, or by
 * the BVG, checked on the tap. Then a short sentence says which, with New route next to it.
 */
function StartButton({
  itinerary,
  check,
  onStart,
  onNewRoute,
  describedBy,
}: {
  itinerary: Itinerary;
  check?: StartCheck;
  onStart: () => void;
  onNewRoute: () => void;
  /** The replacement bus warnings just above it (D1). */
  describedBy?: string;
}) {
  const cancelled = itinerary.legs.find((l) => l.mode === "TRANSIT" && l.cancelled) ?? (check?.kind === "cancelled" ? check.leg : undefined);
  if (cancelled) {
    return (
      <div className="start-blocked" role="alert">
        <p>This {trainName(cancelled)} is cancelled. Choose another route.</p>
        <button type="button" className="primary" onClick={onNewRoute}>
          New route
        </button>
      </div>
    );
  }
  return (
    <button type="button" className="primary start" onClick={onStart} disabled={check?.kind === "checking"} aria-describedby={describedBy}>
      {START_ICON} {check?.kind === "checking" ? "Checking your train…" : "Start"}
    </button>
  );
}

export function ItineraryList({
  itineraries,
  selected,
  open,
  onOpen,
  onStart,
  startCheck,
  onNewRoute,
  onFocusLeg,
  ticket,
  ticketTo,
  avoid,
  elevators,
  onOpenSettings,
}: Props) {
  const [openLegs, setOpenLegs] = useState<ReadonlySet<number>>(new Set());
  // Departures already fetched for a leg, so closing and opening it makes no new call.
  const [fetched, setFetched] = useState<ReadonlyMap<string, DeparturesState>>(new Map());
  const itinerary = open === null ? undefined : itineraries[open];

  // Another card opened, or a new search: its legs start closed.
  useEffect(() => setOpenLegs(new Set()), [itinerary]);

  // An opened card: the platforms Transitous lacks, from the BVG, one call per such train at
  // most every two minutes; the same answer brings the BVG's warnings for those trains, and
  // whether a bus replaces one, shown under the leg's Notices. No space is kept for them; each badge appears when it arrives.
  const [filled, setFilled] = useState<ReadonlyMap<string, TrainCheck>>(new Map());
  useEffect(() => {
    if (!itinerary) return;
    let current = true;
    for (const leg of legsToFill(itinerary.legs)) {
      void fillPlatform(leg).then((check) => {
        if (current && (check.platform || check.notices || check.replacementBus)) setFilled((map) => new Map(map).set(fillKey(leg), check));
      });
    }
    return () => {
      current = false;
    };
  }, [itinerary]);

  function tapLeg(leg: Leg, j: number) {
    if (leg.mode !== "TRANSIT") {
      onFocusLeg(j);
      return;
    }
    const next = new Set(openLegs);
    if (!next.delete(j)) next.add(j);
    setOpenLegs(next);
    if (next.has(j)) {
      void loadDepartures(leg);
      void loadOtherTrains(leg);
    }
  }

  // Other trains to an opened leg's get-off station: one BVG call per leg in two minutes, shown when it answers.
  const [others, setOthers] = useState<ReadonlyMap<string, OtherTrain[]>>(new Map());
  async function loadOtherTrains(leg: Leg) {
    if (!wantsOtherTrains(leg)) return;
    const trains = await askOtherTrains(leg);
    setOthers((map) => new Map(map).set(otherTrainsKey(leg), trains));
  }

  /** One call, only on a tap, and only if this leg has none yet (a failed one may be tried again by hand). */
  async function loadDepartures(leg: Leg) {
    const stopId = leg.from.stopId;
    const key = `${stopId}:${leg.lineName}:${leg.startTime}`;
    if (!stopId || fetched.get(key)?.kind === "done" || fetched.get(key)?.kind === "loading") return;
    const put = (state: DeparturesState) => setFetched((map) => new Map(map).set(key, state));
    put({ kind: "loading" });
    try {
      const res = await departures({
        stopId,
        time: new Date(Date.parse(leg.startTime) - DEPARTURES_FROM_MS).toISOString(),
        ...(leg.lineName ? { line: leg.lineName } : {}),
        ...(leg.directionId ? { directionId: leg.directionId } : {}),
        ...(leg.transitMode ? { mode: leg.transitMode } : {}),
      });
      put({ kind: "done", list: res.departures });
    } catch {
      put({ kind: "error" });
    }
  }

  // A route picked on the map, or a card opened: bring it (and its Start button) into view; in one
  // jump when the phone asks for less motion (D11); never past a focused Select route radio.
  const listRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    scrollToSelected(listRef.current, reducedMotion());
  }, [selected, open]);

  // Marked, not moved up: the earliest arrival stays first. A way round them, when there is one, is the one marked.
  const fewerCobbles = itineraries.some((it) => it.fewerCobbles) ? null : fewerCobblesIndex(itineraries);
  // After the labelled cards and the trains close to them, the later trains (lib/profiles.ts cardOrder).
  const firstOther = itineraries.findIndex((it) => it.later);

  return (
    <ol className="itineraries" ref={listRef}>
      {itineraries.map((it, i) => {
        const isSelected = i === selected;
        const isOpen = i === open;
        const realTime = it.legs.some((l) => l.realTime);
        const cobbles = itineraryCobblesM(it);
        const detours = stationDetours(it);
        const stationLines = elevatorLines(it, elevators);
        const stairs = stationLines.some((l) => l.level !== "note");
        // The opened card's trains a bus replaces, from the answers it already has (D1): none asked for this.
        const replaced = isOpen ? it.legs.flatMap((leg, j) => (leg.mode === "TRANSIT" && filled.get(fillKey(leg))?.replacementBus ? [{ leg, j }] : [])) : [];
        const card = (
          <li key={cardId(it)} className={isSelected ? "itinerary selected" : "itinerary"}>
            <button
              type="button"
              className="itinerary-head"
              aria-expanded={isOpen}
              aria-current={isSelected ? true : undefined}
              onClick={() => onOpen(isOpen ? null : i)}
            >
              {it.profiles && <span className="profile-label">{profileLabel(it.profiles)}</span>}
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
                {formatDuration(cyclingSec(it))} cycling · {it.transfers} {it.transfers === 1 ? "transfer" : "transfers"}
                {cobbles >= COBBLES_SHOWN_FROM_M && ` · ${cobblesText(cobbles)} cobblestones`}
              </span>
              {it.vsFastest && vsFastestText(it.vsFastest) && <span className="vs-fastest">{vsFastestText(it.vsFastest)}</span>}
              {(i === fewerCobbles || it.fewerCobbles || detours.size > 0 || it.bikesUnknown || zoneWarning(it, ticket) || stairs) && (
                <span className="route-notes">
                  {stairs && (
                    <span className={elevators === "required" ? "route-note bad" : "route-note"} title={stationLines[0].text}>
                      ⚠️ {stationLines.every((l) => l.level === "note" || l.out) ? "Elevator out of service" : elevators === "required" ? "No elevator" : "Stairs"}
                    </span>
                  )}
                  {zoneWarning(it, ticket) && (
                    <span className="route-note" title={ticketNote(it, ticket)?.text}>
                      🎫 {it.fareZone === "beyond" ? "Beyond ABC" : "Zone C"}
                    </span>
                  )}
                  {it.bikesUnknown && <span className="route-note">Bikes may not be allowed</span>}
                  {i === fewerCobbles && <span className="route-note good">Fewer cobblestones</span>}
                  {it.fewerCobbles && <span className="route-note good">{roundNote(it)}</span>}
                  {detours.size > 0 && <span className="route-note">Long way round a station</span>}
                </span>
              )}
            </button>
            {/* D1: each bus known to replace a train of this route, in leg order, right above Start, which stays. */}
            {replaced.map(({ leg, j }) => (
              <div key={j} id={`replacement-${i}-${j}`} className="replacement-note">
                <b>{replacementTitle(leg)}</b>
                <span>{REPLACEMENT_BIKES}</span>
              </div>
            ))}
            {isOpen && (
              <StartButton
                itinerary={it}
                check={startCheck}
                onStart={onStart}
                onNewRoute={onNewRoute}
                describedBy={replaced.length > 0 ? replaced.map(({ j }) => `replacement-${i}-${j}`).join(" ") : undefined}
              />
            )}
            {isOpen && <TicketLine itinerary={it} ticket={ticket} ticketTo={ticketTo} onOpenSettings={onOpenSettings} />}
            {isOpen && stationLines.length > 0 && (
              <ul className="elevator-notes">
                {stationLines.map((line) => (
                  <li key={line.text} className={line.level}>
                    {line.text}
                  </li>
                ))}
              </ul>
            )}
            {isOpen && (
              <ol className="legs">
                {it.legs.map((leg, j) => (
                  <LegDetail
                    key={j}
                    leg={leg}
                    open={openLegs.has(j)}
                    onTap={() => tapLeg(leg, j)}
                    detour={detours.get(j)}
                    elevator={elevatorText(leg, it.legs[j + 1]?.mode === "TRANSIT") ?? undefined}
                    bvg={leg.mode === "TRANSIT" ? filled.get(fillKey(leg)) : undefined}
                    details={
                      leg.mode === "TRANSIT" ? (
                        <TrainDetails
                          leg={leg}
                          bikesUnknown={it.bikesUnknown === true}
                          avoid={avoid}
                          state={fetched.get(`${leg.from.stopId}:${leg.lineName}:${leg.startTime}`)}
                          others={others.get(otherTrainsKey(leg))}
                          notices={filled.get(fillKey(leg))?.notices}
                          replacementBus={filled.get(fillKey(leg))?.replacementBus === true}
                        />
                      ) : undefined
                    }
                  />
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
        if (i !== firstOther) return card;
        return [
          <li key="other-options" className="other-options">
            <h2>Other options</h2>
          </li>,
          card,
        ];
      })}
    </ol>
  );
}
