// Street addresses for the CSV export (owner, 2026-11-29: the tax office can't know where "Office"
// or a person's name is). "Straße Nr, PLZ Ort", as on a German letter; a street with no number is
// fine. Used on our server for Transitous's answers and on the phone for saved places.

import type { Place } from "./contract";

export interface AddressParts {
  street?: string;
  houseNumber?: string;
  zip?: string;
  city?: string;
}

/** "Musterstraße 1, 10115 Berlin"; null without a street. */
export function formatAddress({ street, houseNumber, zip, city }: AddressParts): string | null {
  const line = [street, houseNumber].map((s) => s?.trim()).filter(Boolean).join(" ");
  if (!street?.trim()) return null;
  const town = [zip, city].map((s) => s?.trim()).filter(Boolean).join(" ");
  return town ? `${line}, ${town}` : line;
}

/** "10115 Berlin" at the end of a suggestion's detail ("Mitte, 10115 Berlin"). */
const ZIP_CITY = /(?:^|,\s*)(\d{5}\s+[^,]+)$/;

/**
 * A place's street address from its own data: the one the server found for it, or for an address
 * chosen before addresses were kept, its name and the postcode and city of its detail. Null for a
 * station or a point of interest without a street.
 */
export function placeAddress(place: Pick<Place, "kind" | "name" | "detail" | "address">): string | null {
  if (place.address) return place.address;
  if (place.kind !== "address") return null;
  const town = place.detail?.match(ZIP_CITY)?.[1];
  return town ? `${place.name}, ${town}` : place.name;
}
