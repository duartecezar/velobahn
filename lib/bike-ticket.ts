// What the app says about the bike ticket (docs/decisions.md P7): from "My bike ticket" in
// Settings and the farthest fare zone the route's trains reach (lib/fare-zones.ts). Once per
// route, never per leg; no prices, as fares change every January.
//
// Its dates (owner, 2026-12-03): the monthly bike ticket doesn't renew by itself. Valid from and
// to, as calendar dates in Berlin whatever the phone's time zone; a reminder from 3 days before the
// end, and after it; an ended ticket counts as none; a calendar file made on the phone.

import type { Itinerary } from "./contract";
import type { BikeTicket, Settings } from "./settings";

/** The VBB's page of bike tickets. */
export const VBB_BIKE_TICKETS_URL = "https://www.vbb.de/tickets/fahrradkarten";

export interface TicketNote {
  text: string;
  /** No bike ticket set: the fine, the VBB's page and Settings go with it. */
  none: boolean;
}

/**
 * The route's line about the bike ticket, or null when there is nothing to say: a ride without
 * trains, an AB ticket within AB, an ABC ticket within ABC. A zone not known counts as Berlin AB.
 * `ticketTo`: the ticket's last day, when set; a trip on a later day is told so.
 */
export function ticketNote(
  itinerary: Pick<Itinerary, "legs" | "fareZone"> & Partial<Pick<Itinerary, "startTime">>,
  ticket: BikeTicket,
  ticketTo?: string,
): TicketNote | null {
  if (!itinerary.legs.some((l) => l.mode === "TRANSIT")) return null;
  if (ticket !== "none" && ticketTo && itinerary.startTime && berlinDate(Date.parse(itinerary.startTime)) > ticketTo) {
    return { text: `🎫 Your bike ticket ends before this trip (${dayText(ticketTo)})`, none: false };
  }
  const zone = itinerary.fareZone ?? "AB";
  if (ticket === "none") {
    const zones = zone === "beyond" ? "beyond Berlin ABC: check the VBB fare" : zone === "C" ? "zone ABC" : "zone AB";
    return { text: `🎫 Bike ticket required (${zones})`, none: true };
  }
  if (zone === "beyond") return { text: "🎫 Outside Berlin ABC: check the VBB fare", none: false };
  if (ticket === "AB" && zone === "C") return { text: "🎫 Zone C: your AB bike ticket needs an extension", none: false };
  return null;
}

/** The reminder shows from this many days before the last day. */
export const ENDING_WITHIN_DAYS = 3;

const berlinDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" });

/** The calendar date in Berlin at a moment, "2026-12-16". */
export function berlinDate(ms: number): string {
  const p = Object.fromEntries(berlinDay.formatToParts(ms).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/** Calendar days on from a date; counted on the calendar, so clock changes don't matter. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Calendar days from one date to another; negative when `to` is earlier. */
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * The last day of a monthly bike ticket starting on `from`: the same date next month, or that
 * month's last day if it has none, less one day (16 Dec → 15 Jan, 31 Jan → 27 Feb). BVG and VBB:
 * a whole month from any day, valid until 24:00 on its last day (roadmap, 2026-12-16).
 */
export function ticketEndFrom(from: string): string {
  const [y, m, d] = from.split("-").map(Number);
  const lastOfNext = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const sameDay = new Date(Date.UTC(y, m, Math.min(d, lastOfNext))).toISOString().slice(0, 10);
  return addDays(sameDay, -1);
}

/** "Sat 2 Jan". */
export function dayText(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

export type TicketStatus =
  | { kind: "none" }
  /** `daysLeft` counts today and the last day: 1 on the last day. */
  | { kind: "valid" | "ending"; to: string; daysLeft: number }
  | { kind: "ended"; to: string };

/** Where the bike ticket stands today, in Berlin: no dates set, valid, near its end, or ended. */
export function ticketStatus(settings: Settings, nowMs: number): TicketStatus {
  if (settings.ticket === "none" || !settings.ticketTo) return { kind: "none" };
  const left = daysBetween(berlinDate(nowMs), settings.ticketTo);
  if (left < 0) return { kind: "ended", to: settings.ticketTo };
  return { kind: left <= ENDING_WITHIN_DAYS ? "ending" : "valid", to: settings.ticketTo, daysLeft: left + 1 };
}

/** The ticket a route is checked against: an ended one counts as none. */
export function ticketOnRoute(settings: Settings, nowMs: number): BikeTicket {
  return ticketStatus(settings, nowMs).kind === "ended" ? "none" : settings.ticket;
}

/** "Valid until Sat 2 Jan · 13 days left". */
export function validUntilText(to: string, nowMs: number): string {
  const left = daysBetween(berlinDate(nowMs), to) + 1;
  return `Valid until ${dayText(to)} · ${left} ${left === 1 ? "day" : "days"} left`;
}

export const endsOnText = (to: string) => `Your bike ticket ends on ${dayText(to)}`;
export const endedText = (to: string) => `Your bike ticket ended on ${dayText(to)}. Bought a new one?`;

/**
 * The ticket's dates changed in Settings. A new start moves the end to a month on (ticketEndFrom)
 * unless it is already later; an end alone starts today; never an end before the start; an empty one clears both.
 */
export function withTicketDates(settings: Settings, change: { from?: string; to?: string }, nowMs: number): Settings {
  const { ticketFrom, ticketTo, ...rest } = settings;
  if (change.from === "" || change.to === "") return rest;
  if (change.from !== undefined) {
    const to = ticketTo && ticketTo >= change.from ? ticketTo : ticketEndFrom(change.from);
    return { ...rest, ticketFrom: change.from, ticketTo: to };
  }
  if (change.to === undefined) return settings;
  const from = ticketFrom ?? berlinDate(nowMs);
  return change.to >= from ? { ...rest, ticketFrom: from, ticketTo: change.to } : settings;
}

/** "Yes, from today": a new monthly ticket from today in Berlin. */
export function renewedFromToday(settings: Settings, nowMs: number): Settings {
  const from = berlinDate(nowMs);
  return { ...settings, ticketFrom: from, ticketTo: ticketEndFrom(from) };
}

/** "Not now", or None chosen: no ticket, and no dates. */
export function withoutTicket(settings: Settings): Settings {
  const { ticketFrom: _f, ticketTo: _t, ...rest } = settings;
  return { ...rest, ticket: "none" };
}

const icsDate = (date: string) => date.replaceAll("-", "");

/**
 * A calendar file for the ticket's last day (RFC 5545), made on the phone: an all-day event with
 * an alarm the day before at 09:00, as Apple Calendar writes "1 day before". The same UID for the
 * same day, so adding it twice updates the event.
 */
export function ticketIcs(to: string, nowMs: number): string {
  const stamp = new Date(nowMs).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const title = endsOnText(to);
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Velobahn//Bike ticket//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:bike-ticket-${icsDate(to)}@velobahn.app`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${icsDate(to)}`,
    `DTEND;VALUE=DATE:${icsDate(addDays(to, 1))}`,
    `SUMMARY:${title}`,
    `URL:${VBB_BIKE_TICKETS_URL}`,
    "TRANSP:TRANSPARENT",
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    `DESCRIPTION:${title}`,
    "TRIGGER:-PT15H",
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}

/**
 * Hands the calendar file to the phone, made here with no server: Safari on the iPhone opens it in
 * Calendar to add; a desktop browser downloads it.
 */
export function addReminderToCalendar(to: string): void {
  const url = URL.createObjectURL(new Blob([ticketIcs(to, Date.now())], { type: "text/calendar" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `bike-ticket-${to}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
