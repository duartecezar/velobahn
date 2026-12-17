/** JSON with every object's keys in order: equal for equal data, whatever order it was built in. */
export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v,
  );
}

/** A time stamp the app wrote: milliseconds since 1970, after it. */
export const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
