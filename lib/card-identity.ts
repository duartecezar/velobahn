/**
 * Each route card's identity on the page (review of v0.9.1, D10). A card's React key used to
 * include its departure time, so a route moved to its station's elevator (08:13:00 → 08:13:24, the
 * same 08:13 on the card) became a new card: its header was rebuilt and keyboard focus fell to the
 * page. The identity is given to a route object the first time it is shown, carried to the route
 * that replaces it (`sameCard`), and new for any other route: a later Fewer cobblestones option,
 * the routes of a new search. Never stored; a reload gives new ones.
 */
import type { Itinerary } from "./contract";

const ids = new WeakMap<Itinerary, string>();
let last = 0;

export function cardId(itinerary: Itinerary): string {
  let id = ids.get(itinerary);
  if (id === undefined) {
    id = `card-${++last}`;
    ids.set(itinerary, id);
  }
  return id;
}

/** `next` takes `previous`'s place in the list: the same card, with the same identity. */
export function sameCard(previous: Itinerary, next: Itinerary): Itinerary {
  if (next !== previous) ids.set(next, cardId(previous));
  return next;
}
