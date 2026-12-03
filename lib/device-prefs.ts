// Small choices remembered on this device, read where they are used (components/Planner.tsx,
// components/RouteMap.tsx, lib/profiles.ts) and carried to the new address with the rest
// (lib/move-data.ts).

import { FIRST_PROFILE_KEY } from "./profiles";

/** "Bike only" or "Bike + train": "bike" or "any". */
export const RIDE_MODE_KEY = "bike-project:ride-mode";

/** The map in 3D, and the S/U network shown: "1" or "0". Flat with the network unless changed. */
export const MAP_3D_KEY = "bike.map.3d";
export const MAP_NETWORK_KEY = "bike.map.network";

export const DEVICE_PREFS = { firstProfile: FIRST_PROFILE_KEY, rideMode: RIDE_MODE_KEY, map3d: MAP_3D_KEY, mapNetwork: MAP_NETWORK_KEY } as const;

/** Each one's value until changed. The map stores its two on its first load, so a stored default isn't a choice. */
export const PREF_DEFAULTS: Record<string, string> = { [FIRST_PROFILE_KEY]: "fastest", [RIDE_MODE_KEY]: "any", [MAP_3D_KEY]: "0", [MAP_NETWORK_KEY]: "1" };
