// Calls a day per kind, counted on our server: once a kind reaches its limit, it waits for the
// next day (UTC). Kept apart from lib/server so it can be tested without the server.

export function dailyLimit<K extends string>(limits: Record<K, number>, today = () => new Date().toISOString().slice(0, 10)) {
  const counts = new Map<K, { day: string; count: number }>();
  return {
    /** Counts one call of `kind` and returns its number today, or null when the limit is reached. */
    take(kind: K): number | null {
      const day = today();
      const counter = counts.get(kind);
      const count = counter?.day === day ? counter.count : 0;
      if (count >= limits[kind]) return null;
      counts.set(kind, { day, count: count + 1 });
      return count + 1;
    },
  };
}
