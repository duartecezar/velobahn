// The live canary (docs/bugs.md): the owner's bugs that depend on Transitous' and brouter.de's
// live data, asked again for real, between public places, next Wednesday. About 15 calls: 4 searches
// of 3 Transitous calls, 1 Bike only, 2 to brouter.de. The recorded copies of the same cases are
// tests/regressions; this checks today's answers. Daily on GitHub Actions (.github/workflows/canary.yml).
//
// Exits 0 when every case holds, 1 when a fixed bug came back, and 2 when a case could not be
// checked because Transitous or brouter.de was unreachable (a network error, a timeout, a 5xx,
// a 429 or "busy"): an outage isn't a regression. A bug that came back wins over an outage.
//
//   node --experimental-strip-types --no-warnings --import ./tests/resolve-ts.mjs scripts/canary.mjs
import "../tests/server-loader.mjs";

/** The checked services; trouble elsewhere (the elevator states) doesn't decide a case. */
const UPSTREAMS = { "api.transitous.org": "Transitous", "brouter.de": "brouter.de" };
/** brouter.de's overloaded answer, as lib/server/brouter.ts reads it. */
const BUSY = /thread-priority-watchdog/;
/** The current case's upstream trouble, written by the fetch below. */
let trouble = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const service = UPSTREAMS[new URL(input instanceof Request ? input.url : String(input)).hostname];
  if (!service) return realFetch(input, init);
  let res;
  try {
    res = await realFetch(input, init);
  } catch (error) {
    trouble.push(`${service}: ${error?.name === "TimeoutError" || error?.name === "AbortError" ? "timeout" : "unreachable"}`);
    throw error;
  }
  if (res.status >= 500 || res.status === 429) trouble.push(`${service}: HTTP ${res.status}`);
  else if (res.status === 400 && service === "brouter.de" && BUSY.test(await res.clone().text().catch(() => ""))) {
    trouble.push(`${service}: busy`);
  }
  return res;
};

const { plan } = await import("../lib/server/transitous.ts");
const { bikeRoute } = await import("../lib/server/brouter.ts");
const { rankInMode } = await import("../lib/elevator-mode.ts");
const { ASK_FROM_M, legToAvoid, withFewerCobbles } = await import("../lib/fewer-cobbles.ts");
const { sameRoute } = await import("../lib/profiles.ts");
const { cardName, legName, shortStreetLegs } = await import("../tests/regressions/replay.ts");

/** Next Wednesday at `hh:mm` in Berlin, as an ISO time. */
function nextWednesday(hhmm) {
  const day = new Date();
  do day.setUTCDate(day.getUTCDate() + 1);
  while (day.getUTCDay() !== 3);
  const date = day.toISOString().slice(0, 10);
  const offset = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Berlin", timeZoneName: "shortOffset" })
    .formatToParts(new Date(`${date}T12:00:00Z`))
    .find((p) => p.type === "timeZoneName").value.replace("GMT", "") || "+0";
  const [sign, hours] = [offset[0], offset.slice(1).padStart(2, "0")];
  return new Date(`${date}T${hhmm}:00${sign}${hours}:00`).toISOString();
}

const at = (lat, lon) => ({ lat, lon });
const search = async (from, to, hhmm, extra = {}) => {
  const res = await plan({ from, to, time: nextWednesday(hhmm), speedKmh: 13.3, ...(extra.bikeOnly ? { bikeOnly: true } : { profiles: true }) });
  return { res, cards: extra.bikeOnly ? res.itineraries : rankInMode(res, false, "any") };
};

const WESTEND = at(52.5182, 13.284);
const KRUMME_LANKE = at(52.4433, 13.2413);
/** Rides to an S-Bahn station and takes the S-Bahn from there, with no U-Bahn. */
const ridesToSbahn = (it) => {
  const trains = it.legs.filter((l) => l.mode === "TRANSIT");
  return it.legs[0].mode === "BIKE" && trains[0]?.transitMode === "SUBURBAN" && !trains.some((l) => l.transitMode === "SUBWAY");
};
const cases = [
  {
    id: "BUG-062",
    what: "no tram for one stop after the S-Bahn (S Westend to 1.3 km north of S Prenzlauer Allee, 08:30)",
    run: async () => {
      const { cards } = await search(WESTEND, at(52.556, 13.433), "08:30");
      return cards.flatMap((c) => shortStreetLegs(c).map((l) => `${cardName(c)}: ${legName(l)}`));
    },
  },
  {
    id: "BUG-078",
    what: "no tram for 2–3 stops after the S-Bahn (S Westend to the Bürgerpark Pankow, 08:30)",
    run: async () => {
      const { cards } = await search(WESTEND, at(52.5745, 13.3935), "08:30");
      return cards.flatMap((c) => shortStreetLegs(c).map((l) => `${cardName(c)}: ${legName(l)}`));
    },
  },
  {
    id: "BUG-077",
    what: "riding to an S-Bahn station further away is offered (U Krumme Lanke to TU Berlin, 08:10)",
    run: async () => {
      const { cards } = await search(KRUMME_LANKE, at(52.5125, 13.3269), "08:10");
      return cards.some(ridesToSbahn) ? [] : [`not among: ${cards.map(cardName).join(" | ")}`];
    },
  },
  {
    id: "BUG-081",
    what: "Fastest first, then Least, then Most, each on its own route (U Krumme Lanke to the Humboldt University, 08:10)",
    run: async () => {
      const { cards } = await search(KRUMME_LANKE, at(52.518, 13.3934), "08:10");
      const tops = cards.filter((it) => it.profiles?.length);
      const problems = [];
      if (!cards[0]?.profiles?.includes("fastest")) problems.push(`first card: ${cards[0] ? cardName(cards[0]) : "none"}`);
      const rank = tops.map((it) => ["fastest", "least", "most"].indexOf(it.profiles[0]));
      if (rank.some((r, i) => i > 0 && r < rank[i - 1])) problems.push(`order: ${tops.map((it) => it.profiles.join("+")).join(", ")}`);
      for (const [i, a] of tops.entries()) for (const b of tops.slice(i + 1)) if (sameRoute(a, b)) problems.push(`same route: ${cardName(a)}`);
      return problems;
    },
  },
  {
    id: "BUG-075",
    what: "a way round the cobblestones on Bike only (Arkonaplatz to Helmholtzplatz, 10:55); brouter.de answers",
    run: async () => {
      const { cards } = await search(at(52.5356, 13.3979), at(52.5446, 13.42), "10:55", { bikeOnly: true });
      const avoid = legToAvoid(cards, { bikeOnly: true });
      if (!avoid) {
        const most = Math.max(0, ...cards.flatMap((c) => c.legs.map((l) => l.cobblestonesM ?? 0)));
        return most >= ASK_FROM_M ? [`${most} m of cobblestones and no leg asked about`] : [];
      }
      const leg = cards[avoid.index].legs[avoid.legIndex];
      const route = await bikeRoute(leg.from, leg.to);
      if (!route) return ["brouter.de gave no way round (down, overloaded or no route)"];
      const option = withFewerCobbles(cards[avoid.index], avoid.legIndex, route, Date.parse(cards[avoid.index].startTime));
      return option ? [] : [`way round not worth it: ${route.cobblestonesM} m of ${leg.cobblestonesM} m left, ${route.lengthM} m`];
    },
  },
];

const count = { ok: 0, failed: 0, unreachable: 0 };
for (const c of cases) {
  trouble = [];
  let problems;
  try {
    problems = await c.run();
  } catch (error) {
    problems = [`error: ${error instanceof Error ? error.message : String(error)}`];
  }
  // A case that failed while a service was in trouble wasn't checked; one that held was.
  const outcome = problems.length === 0 ? "ok" : trouble.length > 0 ? "unreachable" : "failed";
  count[outcome]++;
  console.log(`${{ ok: "ok  ", failed: "FAIL", unreachable: "DOWN" }[outcome]} ${c.id} ${c.what}`);
  if (outcome === "unreachable") console.log(`     upstream unreachable, not checked: ${[...new Set(trouble)].join(", ")}`);
  for (const p of problems) console.log(`     ${p}`);
}
console.log(
  `\n${count.ok} ok, ${count.failed} came back, ${count.unreachable} not checked (upstream unreachable)` +
    (count.failed > 0 ? ": a fixed bug came back" : count.unreachable > 0 ? ": an outage, not a regression" : ""),
);
process.exit(count.failed > 0 ? 1 : count.unreachable > 0 ? 2 : 0);
