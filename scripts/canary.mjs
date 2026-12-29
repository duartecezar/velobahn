// The live canary (docs/bugs.md): the owner's bugs that depend on Transitous' and brouter.de's
// live data, asked again for real, between public places, next Wednesday. Exits 1 and says which
// came back. About 15 calls: 4 searches of 3 Transitous calls, 1 Bike only, 2 to brouter.de.
// The recorded copies of the same cases are tests/regressions; this checks today's answers.
//
//   node --experimental-strip-types --no-warnings --import ./tests/resolve-ts.mjs scripts/canary.mjs
import "../tests/server-loader.mjs";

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

const RUDOW = at(52.4158, 13.4963);
const cases = [
  {
    id: "BUG-062",
    what: "no tram for one stop from S Schöneweide (S Treptower Park to the Kaisersteg, 08:30)",
    run: async () => {
      const { cards } = await search(at(52.4935, 13.4617), at(52.4603, 13.5158), "08:30");
      return cards.flatMap((c) => shortStreetLegs(c).map((l) => `${cardName(c)}: ${legName(l)}`));
    },
  },
  {
    id: "BUG-078",
    what: "no tram for 2–3 stops after the S-Bahn (S Ostkreuz to Königsheide park, 08:30)",
    run: async () => {
      const { cards } = await search(at(52.5031, 13.4693), at(52.4485, 13.5), "08:30");
      return cards.flatMap((c) => shortStreetLegs(c).map((l) => `${cardName(c)}: ${legName(l)}`));
    },
  },
  {
    id: "BUG-077",
    what: "riding to S Schöneweide and the S-Bahn west is offered (U Rudow to S Tempelhof, 12:09)",
    run: async () => {
      const { cards } = await search(RUDOW, at(52.4702, 13.3855), "12:09");
      const found = cards.some((it) => {
        const trains = it.legs.filter((l) => l.mode === "TRANSIT");
        return trains.length === 1 && trains[0].transitMode === "SUBURBAN" && trains[0].from.name.startsWith("S Schöneweide");
      });
      return found ? [] : [`not among: ${cards.map(cardName).join(" | ")}`];
    },
  },
  {
    id: "BUG-081",
    what: "Fastest first, then Least, then Most, each on its own route (U Rudow to S Treptower Park, 12:10)",
    run: async () => {
      const { cards } = await search(RUDOW, at(52.4935, 13.4617), "12:10");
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

let failed = 0;
for (const c of cases) {
  let problems;
  try {
    problems = await c.run();
  } catch (error) {
    problems = [`error: ${error instanceof Error ? error.message : String(error)}`];
  }
  if (problems.length > 0) failed++;
  console.log(`${problems.length === 0 ? "ok  " : "FAIL"} ${c.id} ${c.what}`);
  for (const p of problems) console.log(`     ${p}`);
}
process.exit(failed > 0 ? 1 : 0);
