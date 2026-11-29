// What the app says about the bike ticket (docs/decisions.md P7): from "My bike ticket" in
// Settings and the farthest fare zone the route's trains reach (lib/fare-zones.ts). Once per
// route, never per leg; no prices, as fares change every January.

import type { Itinerary } from "./contract";
import type { BikeTicket } from "./settings";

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
 */
export function ticketNote(itinerary: Pick<Itinerary, "legs" | "fareZone">, ticket: BikeTicket): TicketNote | null {
  if (!itinerary.legs.some((l) => l.mode === "TRANSIT")) return null;
  const zone = itinerary.fareZone ?? "AB";
  if (ticket === "none") {
    const zones = zone === "beyond" ? "beyond Berlin ABC: check the VBB fare" : zone === "C" ? "zone ABC" : "zone AB";
    return { text: `🎫 Bike ticket required (${zones})`, none: true };
  }
  if (zone === "beyond") return { text: "🎫 Outside Berlin ABC: check the VBB fare", none: false };
  if (ticket === "AB" && zone === "C") return { text: "🎫 Zone C: your AB bike ticket needs an extension", none: false };
  return null;
}
