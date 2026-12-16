// The three route profiles: which option each one picks, how it differs from Fastest, the
// order the cards are shown in, and the daily call limits. One recorded answer is real
// (Mauerpark to Schloss Charlottenburg, both public places, 2026-11-20 08:00, trimmed to
// what the profiles read); the other places and trips here are made up.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Itinerary, Leg } from "../lib/contract";
import {
  cyclingSec,
  FIRST_PROFILE_KEY,
  isShortHop,
  loadFirstProfile,
  profileLabel,
  rankProfiles,
  reorder,
  rerouteOption,
  sameOption,
  storeFirstProfile,
  vsFastestText,
  wantsBikesUnknown,
  withBikesUnknown,
} from "../lib/profiles";
import { dailyCounter, DAILY_LIMITS, ROUTE_CALLS_A_DAY } from "../lib/server/transitous-limits";

const T0 = Date.parse("2026-11-19T08:00:00Z");
const iso = (min: number) => new Date(T0 + min * 60_000).toISOString();
const place = (name: string) => ({ name, lat: 52.5, lon: 13 });

function leg(mode: Leg["mode"], startMin: number, endMin: number, lineName?: string, from = "A", to = "B"): Leg {
  return {
    mode,
    ...(lineName ? { lineName } : {}),
    from: place(from),
    to: place(to),
    startTime: iso(startMin),
    endTime: iso(endMin),
    durationSec: (endMin - startMin) * 60,
    geometry: [],
    realTime: false,
  };
}

/** Ride `before` minutes, the train `line` for `train`, ride `after`; or only ride when `line` is null. */
function option(startMin: number, before: number, line: string | null, train = 0, after = 0, transfers = 0): Itinerary {
  const legs = line
    ? [
        leg("BIKE", startMin, startMin + before),
        leg("TRANSIT", startMin + before, startMin + before + train, line, `${line} on`, `${line} off`),
        leg("BIKE", startMin + before + train, startMin + before + train + after),
      ]
    : [leg("BIKE", startMin, startMin + before)];
  const end = startMin + before + train + after;
  return { startTime: iso(startMin), endTime: iso(end), durationSec: (end - startMin) * 60, transfers, legs };
}

const labelsOf = (its: Itinerary[], profiled: number) => its.slice(0, profiled).map((it) => profileLabel(it.profiles!));

test("the recorded answer: Fastest, then Least and Most cycling, each as its own card", () => {
  const recorded = JSON.parse(readFileSync(new URL("./data/plan-mauerpark-charlottenburg.json", import.meta.url), "utf8")) as {
    itineraries: Itinerary[];
    leastCycling: Itinerary[];
  };
  const { itineraries, profiled } = rankProfiles(recorded.itineraries, recorded.leastCycling, false);
  assert.deepEqual(labelsOf(itineraries, profiled), ["Fastest", "Least cycling", "Most cycling"]);
  const [fastest, least, most] = itineraries;
  assert.equal(fastest.endTime, "2026-11-20T07:29:00Z");
  assert.equal(fastest.vsFastest, undefined);
  // From the second call: U8, S42 and U7, 13 minutes later, 7 minutes less on the bike.
  assert.equal(vsFastestText(least.vsFastest!), "−7 min cycling · arrives 13 min later · 3 transfers more");
  // The RE8 from further away: 11 minutes more on the bike, 9 minutes later.
  assert.equal(vsFastestText(most.vsFastest!), "+11 min cycling · arrives 9 min later");
  // The 41-minute ride all the way is neither close enough nor short enough to show.
  assert.ok(itineraries.every((it) => it.legs.some((l) => l.mode === "TRANSIT")));
  // The other S42 trains follow, by arrival; no card twice.
  assert.equal(itineraries.length, profiled + 3);
});

test("a tie in arrival: the one riding less is Fastest, then the one with fewer transfers", () => {
  const long = option(0, 10, "S1", 20, 5);
  const short = option(5, 5, "S2", 20, 5);
  const fewer = option(5, 5, "U1", 20, 5, 0);
  const more = { ...option(5, 5, "U2", 20, 5), transfers: 1 };
  assert.equal(rankProfiles([long, more, short], null, false).itineraries[0].legs[1].lineName, "S2");
  assert.equal(rankProfiles([more, fewer], null, false).itineraries[0].legs[1].lineName, "U1");
  // Two options riding equally little: the one arriving first is Least cycling.
  const fastest = option(0, 15, "S1", 10, 5);
  const late = option(0, 4, "U1", 25, 4);
  const later = option(0, 4, "U2", 28, 4);
  const ranked = rankProfiles([fastest, late, later], null, false);
  assert.equal(ranked.itineraries[1].legs[1].lineName, "U1");
  assert.deepEqual(ranked.itineraries[1].profiles, ["least"]);
});

/** The same option on another kind of train. */
const on = (it: Itinerary, transitMode: string): Itinerary => ({
  ...it,
  legs: it.legs.map((l) => (l.mode === "TRANSIT" ? { ...l, transitMode } : l)),
});

test("arrivals within 2 minutes tie for Fastest: fewer transfers, then less cycling, then S-Bahn before U-Bahn", () => {
  // As the owner saw it: a U5 arriving at 19 with 15 min on the bike, an S7 a minute later with 11.
  const u5 = on(option(0, 4, "U5", 4, 11), "SUBWAY");
  const s7 = on(option(1, 4, "S7", 8, 7), "SUBURBAN");
  const ranked = rankProfiles([u5, s7], null, false);
  assert.equal(ranked.itineraries[0].legs[1].lineName, "S7");
  assert.deepEqual(ranked.itineraries[0].profiles, ["fastest", "least"]);
  // The U5 compares with the new Fastest: more cycling, a minute earlier.
  assert.equal(ranked.itineraries[1].legs[1].lineName, "U5");
  assert.equal(vsFastestText(ranked.itineraries[1].vsFastest!), "+4 min cycling · arrives 1 min earlier");
  // Three minutes later is no tie.
  const s7late = on(option(3, 4, "S7", 8, 7), "SUBURBAN");
  assert.equal(rankProfiles([u5, s7late], null, false).itineraries[0].legs[1].lineName, "U5");
  // Fewer transfers before less cycling.
  const changing = { ...s7, transfers: 1 };
  assert.equal(rankProfiles([u5, changing], null, false).itineraries[0].legs[1].lineName, "U5");
  // The same cycling and transfers: the S-Bahn, and a regional train too, before the U-Bahn.
  const u2 = on(option(0, 5, "U2", 10, 5), "SUBWAY");
  const s5 = on(option(1, 5, "S5", 10, 5), "SUBURBAN");
  const re1 = on(option(1, 5, "RE1", 10, 5), "REGIONAL_RAIL");
  assert.equal(rankProfiles([u2, s5], null, false).itineraries[0].legs[1].lineName, "S5");
  assert.equal(rankProfiles([u2, re1], null, false).itineraries[0].legs[1].lineName, "RE1");
});

test("the ride all the way is Fastest: up to three train options under it, by arrival, at most 20 minutes later", () => {
  const ride = option(0, 17, null);
  // A tram dropping the rider near the destination, found only by the Least cycling call.
  const tram = on(option(0, 2, "M17", 20, 3), "TRAM");
  const trains = [option(0, 5, "S1", 12, 5), option(0, 5, "S1", 17, 5), option(0, 5, "S1", 22, 5), option(0, 5, "S1", 40, 5)];
  const ranked = rankProfiles([ride, ...trains], [tram], false);
  assert.deepEqual(ranked.itineraries[0].profiles, ["fastest", "most"]);
  // Least cycling is the tram (5 min on the bike, arriving 8 min later); then the trains by arrival,
  // three at most, none arriving more than 20 minutes after the ride.
  assert.equal(ranked.itineraries[1].legs[1].lineName, "M17");
  const others = ranked.itineraries.slice(ranked.profiled);
  assert.deepEqual(
    others.map((it) => Math.round((Date.parse(it.endTime) - T0) / 60_000)),
    [22, 27, 32],
  );
  // With no train found at all, the ride stays alone.
  assert.equal(rankProfiles([ride], null, false).itineraries.length, 1);
});

test("a profile on the same option as another shows once, with both labels", () => {
  // Fastest also rides the most: one card, "Fastest · Most cycling", and Least cycling apart.
  const fastest = option(0, 15, "S1", 10, 5);
  // Three minutes later: no tie for Fastest (lib/profiles.ts FASTEST_TIE_SEC).
  const least = option(0, 3, "U1", 27, 3);
  const ranked = rankProfiles([fastest, least], null, false);
  assert.deepEqual(labelsOf(ranked.itineraries, ranked.profiled), ["Fastest · Most cycling", "Least cycling"]);
  assert.equal(ranked.itineraries.length, 2);
  // Found by both calls: counted once, as the main search's.
  const again = structuredClone(least);
  assert.ok(sameOption(least, again));
  const both = rankProfiles([fastest, least], [again], false);
  assert.equal(both.itineraries.length, 2);
  assert.equal(
    both.itineraries[1],
    both.itineraries.find((it) => it.profiles?.includes("least")),
  );
  // Only one option near its time: riding both the least and the most, it is just Fastest.
  const alone = rankProfiles([option(0, 6, "U5", 20, 2)], null, false);
  assert.deepEqual(labelsOf(alone.itineraries, alone.profiled), ["Fastest"]);
});

test("no Least cycling: the second call failed or found nothing that rides 3 minutes less within 15", () => {
  const fastest = option(0, 8, "U6", 14, 8);
  const others = [option(5, 8, "U6", 14, 8), option(10, 8, "U6", 14, 8)];
  for (const least of [null, [], [option(0, 7, "U6", 16, 7)], [option(0, 2, "M10", 45, 2)]]) {
    const ranked = rankProfiles([fastest, ...others], least, false);
    assert.ok(!ranked.itineraries.some((it) => it.profiles?.includes("least")), JSON.stringify(least?.length));
  }
  // A cancelled train is never a profile: Least cycling from it would not start.
  const cancelled = option(0, 2, "U2", 28, 2);
  cancelled.legs[1].cancelled = true;
  const ranked = rankProfiles([fastest, cancelled], null, false);
  assert.equal(ranked.profiled, 1);
  assert.ok(ranked.itineraries.includes(cancelled));
});

test("Most cycling may be the ride all the way; a long one shows only then", () => {
  const fastest = option(0, 6, "S1", 18, 4);
  const ride = option(0, 34, null);
  const ranked = rankProfiles([fastest, ride], null, false);
  // Fastest rides the least of what is near its time, so it is Least cycling too.
  assert.deepEqual(labelsOf(ranked.itineraries, ranked.profiled), ["Fastest · Least cycling", "Most cycling"]);
  assert.equal(vsFastestText(ranked.itineraries[1].vsFastest!), "+24 min cycling · arrives 6 min later");
  // 12 minutes later is too late for Most cycling, and over 30 minutes it isn't listed at all.
  const tooLong = option(0, 40, null);
  const without = rankProfiles([fastest, tooLong], null, false);
  assert.equal(without.itineraries.length, 1);
  // Riding all the way is the fastest: Fastest and Most cycling at once.
  const quick = option(0, 22, null);
  const only = rankProfiles([quick, option(0, 8, "U1", 20, 4)], null, false);
  assert.deepEqual(only.itineraries[0].profiles, ["fastest", "most"]);
  assert.equal(cyclingSec(only.itineraries[0]), 22 * 60);
});

test("the difference from Fastest, in words: only what differs, and leaving earlier when arriving by a time", () => {
  assert.equal(
    vsFastestText({ cyclingSec: 480, laterSec: 180, transfers: -1, arriveBy: false }),
    "+8 min cycling · arrives 3 min later · 1 transfer fewer",
  );
  assert.equal(vsFastestText({ cyclingSec: -300, laterSec: 0, transfers: 2, arriveBy: false }), "−5 min cycling · 2 transfers more");
  assert.equal(vsFastestText({ cyclingSec: 20, laterSec: -120, transfers: 0, arriveBy: false }), "arrives 2 min earlier");
  assert.equal(vsFastestText({ cyclingSec: 240, laterSec: 600, transfers: 0, arriveBy: true }), "+4 min cycling · leaves 10 min earlier");
  // Arriving by 09:00: Fastest leaves last; Most cycling leaves 7 minutes before it.
  const fastest = option(20, 6, "S1", 20, 6);
  const more = option(13, 25, "U2", 8, 6);
  const ranked = rankProfiles([more, fastest], null, true);
  assert.equal(
    ranked.itineraries[0],
    ranked.itineraries.find((it) => it.profiles?.[0] === "fastest"),
  );
  assert.equal(vsFastestText(ranked.itineraries[1].vsFastest!), "+19 min cycling · leaves 7 min earlier");
});

test("Show first: the chosen profile's card on top, Fewer cobblestones still after its own, the rest unchanged", () => {
  const fastest = option(0, 8, "S42", 12, 9);
  const least = option(4, 5, "U8", 29, 5, 3);
  const most = option(6, 19, "RE8", 4, 9);
  const other = option(5, 8, "S42", 12, 9);
  const first = rankProfiles([fastest, most, other], [least], false, "most");
  assert.deepEqual(labelsOf(first.itineraries, first.profiled), ["Most cycling", "Fastest", "Least cycling"]);
  const variant = { ...first.itineraries[1], fewerCobbles: { extraSec: 60 } };
  delete variant.profiles;
  const shown = [first.itineraries[0], first.itineraries[1], variant, ...first.itineraries.slice(2)];
  const again = reorder(shown, "least");
  assert.deepEqual(
    again.map((it) => (it.fewerCobbles ? "cobbles" : it.profiles ? profileLabel(it.profiles) : "other")),
    ["Least cycling", "Fastest", "cobbles", "Most cycling", "other"],
  );
  assert.deepEqual(
    reorder(again, "fastest").map((it) => (it.fewerCobbles ? "cobbles" : it.profiles ? profileLabel(it.profiles) : "other")),
    ["Fastest", "cobbles", "Least cycling", "Most cycling", "other"],
  );
});

test("the profile shown first is remembered on the device; Fastest when nothing or nonsense is stored", () => {
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  assert.equal(loadFirstProfile(storage), "fastest");
  storeFirstProfile("least", storage);
  assert.equal(store.get(FIRST_PROFILE_KEY), "least");
  assert.equal(loadFirstProfile(storage), "least");
  store.set(FIRST_PROFILE_KEY, "slowest");
  assert.equal(loadFirstProfile(storage), "fastest");
  const blocked = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  };
  assert.equal(loadFirstProfile(blocked), "fastest");
  assert.doesNotThrow(() => storeFirstProfile("most", blocked));
});

test("calls to Transitous a day: route and timetable calls stay within the 720 of light use", () => {
  assert.equal(
    ROUTE_CALLS_A_DAY,
    DAILY_LIMITS.plan + DAILY_LIMITS.least + DAILY_LIMITS.compare + DAILY_LIMITS.unflagged + DAILY_LIMITS.departures,
  );
  assert.ok(ROUTE_CALLS_A_DAY <= 720, String(ROUTE_CALLS_A_DAY));
  assert.equal(DAILY_LIMITS.unflagged, 40);
  // Every search with trains can make its second call.
  assert.ok(DAILY_LIMITS.least >= DAILY_LIMITS.plan / 2);
});

test("duplicates in either search do not take train slots or repeat a profile", () => {
  const ride = option(0, 17, null);
  const a = option(0, 8, "S1", 8, 8);
  const b = option(0, 8, "S2", 9, 8);
  const c = option(0, 8, "S3", 10, 8);
  const ranked = rankProfiles([ride, a, structuredClone(a)], [structuredClone(a), b, structuredClone(b), c], false);
  assert.deepEqual(ranked.itineraries.slice(ranked.profiled).map((it) => it.legs[1].lineName), ["S1", "S2", "S3"]);
  assert.equal(rankProfiles([a, structuredClone(a)], null, false).itineraries.length, 1);
});

test("exact ranking ties give the same winner and train order regardless of search order", () => {
  const a = option(0, 8, "S1", 8, 8);
  const b = option(0, 8, "S2", 8, 8);
  const winner = (found: Itinerary[]) => rankProfiles(found, null, false).itineraries[0].legs[1].lineName;
  assert.equal(winner([a, b]), winner([b, a]));
  const ride = option(0, 17, null);
  const others = (least: Itinerary[]) => {
    const ranked = rankProfiles([ride], least, false);
    return ranked.itineraries.slice(ranked.profiled).map((it) => it.legs[1].lineName);
  };
  assert.deepEqual(others([a, b]), others([b, a]));
});

test("the two-minute tie is anchored to the earliest arrival, not chained through other options", () => {
  const earliest = option(0, 8, "S1", 4, 8);
  const boundary = option(0, 7, "S2", 8, 7);
  const outside = option(0, 6, "S3", 11, 6);
  for (const found of [[earliest, boundary, outside], [outside, boundary, earliest]]) {
    assert.equal(rankProfiles(found, null, false).itineraries[0].legs[1].lineName, "S2");
  }
});

test("the twenty-minute train cutoff includes its boundary and only applies under a faster bike ride", () => {
  const ride = option(0, 17, null);
  const boundary = option(0, 8, "S1", 21, 8);
  const outside = option(0, 8, "S2", 22, 8);
  const ranked = rankProfiles([ride, outside], [boundary], false);
  assert.deepEqual(ranked.itineraries.slice(ranked.profiled), [boundary]);
  const fastest = option(0, 8, "S3", 4, 8);
  const late = option(0, 8, "S4", 40, 8);
  assert.ok(rankProfiles([fastest, late], null, false).itineraries.includes(late));
});

test("arrive-by near ties compare departure times and keep the vs Fastest signs", () => {
  const latest = option(20, 8, "S1", 4, 8);
  const winner = option(18, 6, "S2", 10, 6);
  const ranked = rankProfiles([latest, winner], null, true);
  assert.equal(ranked.itineraries[0].legs[1].lineName, "S2");
  assert.equal(vsFastestText(ranked.itineraries[1].vsFastest!), "+4 min cycling · leaves 2 min later");
});

// ---- Trains the timetable doesn't say carry bikes (a third search, only when nothing else came back)

test("the search without the bike condition: only when both searches found nothing but the ride all the way", () => {
  const ride = option(0, 17, null);
  const train = option(0, 5, "S1", 12, 5);
  assert.equal(wantsBikesUnknown([ride], []), true);
  // The Least cycling search failed: still only the ride.
  assert.equal(wantsBikesUnknown([ride], null), true);
  // A train from either search: no third search.
  assert.equal(wantsBikesUnknown([ride, train], []), false);
  assert.equal(wantsBikesUnknown([ride], [train]), false);
  // Nothing at all came back: nothing to put trains under.
  assert.equal(wantsBikesUnknown([], null), false);
});

test("its own daily limit of 40, the next day from zero; over it, or failing, nothing is added", async () => {
  const count = dailyCounter();
  const day = Date.parse("2026-11-23T10:00:00Z");
  for (let i = 1; i <= 40; i++) assert.equal(count("unflagged", day), i);
  assert.equal(count("unflagged", day), null);
  // The other kinds keep their own count.
  assert.equal(count("plan", day), 1);
  assert.equal(count("unflagged", day + 24 * 3600_000), 1);

  const response = { itineraries: [option(0, 17, null)] };
  const tram = { ...option(0, 2, "M17", 20, 3), legs: option(0, 2, "M17", 20, 3).legs.map((l) => ({ ...l, transitMode: "TRAM" })) };
  assert.deepEqual(await withBikesUnknown(response, async () => [tram]), { ...response, bikesUnknown: [tram] });
  // Over the limit (the server throws) or a failed call: the answer as it was.
  assert.equal(
    await withBikesUnknown(response, async () => {
      throw new Error("Daily upstream request limit reached");
    }),
    response,
  );
  // Only another ride all the way: nothing either.
  assert.equal(await withBikesUnknown(response, async () => [option(0, 18, null)]), response);
});

test("trains that may not take bikes: under the ride, three at most by arrival, marked, never a profile", () => {
  const ride = option(0, 17, null);
  // Arriving at 25, 30, 35, 26 and 55: the last more than 20 minutes after the ride.
  const found = [0, 5, 10, 1, 30].map((start, i) => option(start, 2, i === 2 ? "27" : "M17", 20, 3));
  const ranked = rankProfiles([ride], [], false, "fastest", found);
  assert.equal(ranked.profiled, 1);
  assert.deepEqual(ranked.itineraries[0].profiles, ["fastest"]);
  const under = ranked.itineraries.slice(1);
  assert.deepEqual(
    under.map((it) => Math.round((Date.parse(it.endTime) - T0) / 60_000)),
    [25, 26, 30],
  );
  assert.ok(under.every((it) => it.bikesUnknown === true && it.profiles === undefined));
  // The ride itself is never marked; nor is a train found with the bike condition.
  assert.equal(ranked.itineraries[0].bikesUnknown, undefined);
  const withBikes = rankProfiles([ride, option(0, 5, "S1", 12, 5)], [], false, "fastest", found);
  assert.ok(withBikes.itineraries.every((it) => it.bikesUnknown === undefined));
});

test("unflagged duplicates do not consume the three train slots", () => {
  const ride = option(0, 17, null);
  const trains = [0, 1, 2].map((start) => option(start, 2, "M17", 20, 3));
  const ranked = rankProfiles([ride], [], false, "fastest", [trains[0], structuredClone(trains[0]), ...trains.slice(1)]);
  assert.deepEqual(ranked.itineraries.slice(1).map((it) => it.startTime), trains.map((it) => it.startTime));
});

test("the display uses the same fallback trigger as the server, including cancelled allowed trains", () => {
  const ride = option(0, 17, null);
  const train = option(0, 5, "S1", 12, 5);
  train.legs[1].cancelled = true;
  const fallback = [option(0, 2, "M17", 20, 3)];
  for (const [found, least] of [[[ride, train], []], [[ride], [train]]]) {
    assert.equal(wantsBikesUnknown(found, least), false);
    assert.ok(rankProfiles(found, least, false, "fastest", fallback).itineraries.every((it) => !it.bikesUnknown));
  }
});

test("every daily counter retains its limit and resets independently at UTC midnight", () => {
  const count = dailyCounter();
  const day = Date.parse("2026-11-23T23:59:59Z");
  for (const kind of Object.keys(DAILY_LIMITS) as (keyof typeof DAILY_LIMITS)[]) {
    for (let i = 1; i <= DAILY_LIMITS[kind]; i++) assert.equal(count(kind, day), i);
    assert.equal(count(kind, day), null);
    assert.equal(count(kind, day + 1000), 1);
  }
  assert.equal(ROUTE_CALLS_A_DAY, 720);
});

test("blocked access to localStorage keeps the default profile without throwing", (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get() { throw new DOMException("Storage blocked", "SecurityError"); },
  });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  assert.equal(loadFirstProfile(), "fastest");
  assert.doesNotThrow(() => storeFirstProfile("least"));
  assert.equal(loadFirstProfile({ getItem: () => "most" }), "most");
});

// ---- Short train hops (owner, 2026-11-28)

/** An option whose train covers `km` and passes `passed` stops on the way (null: the feed doesn't say). */
function hop(it: Itinerary, km: number | null, passed: number | null): Itinerary {
  const stop = { name: "Stop", lat: 52.5, lon: 13 };
  return {
    ...it,
    legs: it.legs.map((l) =>
      l.mode === "TRANSIT"
        ? { ...l, ...(km === null ? {} : { distanceM: km * 1000 }), ...(passed === null ? {} : { stops: Array(passed).fill(stop) }) }
        : l,
    ),
  };
}
const endsAt = (it: Itinerary) => Math.round((Date.parse(it.endTime) - T0) / 60_000);

test("short-hop filtering keeps the usable replacement from the Least cycling search", () => {
  const short = hop(option(0, 2, "S1", 4, 4), 1.5, 2);
  for (const arriveBy of [false, true]) {
    for (const delay of [3, 8]) {
      const replacement = hop(option(arriveBy ? -delay : delay, 2, "S2", 6, 2), 5, 4);
      const ranked = rankProfiles([short], [replacement], arriveBy);
      assert.ok(ranked.profiled > 0);
      assert.equal(ranked.itineraries[0].legs[1].lineName, "S2");
      assert.ok(ranked.itineraries.slice(0, ranked.profiled).every((it) => !isShortHop(it)));
      assert.equal(ranked.itineraries.some(isShortHop), delay > 5);
    }
  }
});

/** A leg between two made-up points (`[lat, lon]`), `km` long when given, passing `passed` stops. */
function placed(
  mode: Leg["mode"],
  startMin: number,
  endMin: number,
  from: [number, number],
  to: [number, number],
  extra: Partial<Leg> = {},
): Leg {
  return {
    ...leg(mode, startMin, endMin),
    from: { name: `${from}`, lat: from[0], lon: from[1] },
    to: { name: `${to}`, lat: to[0], lon: to[1] },
    ...extra,
  };
}
const trip = (legs: Leg[], transfers = 0): Itinerary => {
  const start = legs[0].startTime;
  const end = legs.at(-1)!.endTime;
  return { startTime: start, endTime: end, durationSec: (Date.parse(end) - Date.parse(start)) / 1000, transfers, legs };
};
// Made-up points: a tram stop, the S-Bahn platform 160 m from it, a tram stop 450 m on.
const TRAM_STOP: [number, number] = [52.4, 13.3];
const PLATFORM: [number, number] = [52.4012, 13.3015];
const NEXT_TRAM_STOP: [number, number] = [52.4035, 13.305];
const HOME: [number, number] = [52.39, 13.29];
const FAR: [number, number] = [52.5, 13.45];

test("a tram for one stop to a train the rider could ride to in time is a short hop (owner, 2026-12-04)", () => {
  // Ride 4 min (1 km) to the tram stop, the tram one stop, push back 2 min to the platform, then 20 min of S-Bahn.
  const tramHop = trip(
    [
      placed("BIKE", 0, 4, HOME, TRAM_STOP, { distanceM: 1000 }),
      placed("TRANSIT", 6, 8, TRAM_STOP, NEXT_TRAM_STOP, { lineName: "67", transitMode: "TRAM", stops: [], distanceM: 450 }),
      placed("WALK", 8, 10, NEXT_TRAM_STOP, PLATFORM),
      placed("TRANSIT", 12, 32, PLATFORM, FAR, { lineName: "S46", transitMode: "SUBURBAN", stops: Array(9).fill(place("Stop")), distanceM: 14_000 }),
      placed("BIKE", 32, 35, FAR, FAR, { distanceM: 700 }),
    ],
    1,
  );
  assert.equal(isShortHop(tramHop), true);
  // The same S46 reached by bike, arriving at the same time: only that one is offered.
  const ridden = trip([
    placed("BIKE", 0, 10, HOME, PLATFORM, { distanceM: 2400 }),
    placed("TRANSIT", 12, 32, PLATFORM, FAR, { lineName: "S46", transitMode: "SUBURBAN", stops: Array(9).fill(place("Stop")), distanceM: 14_000 }),
    placed("BIKE", 32, 35, FAR, FAR, { distanceM: 700 }),
  ]);
  const ranked = rankProfiles([ridden], [tramHop], false);
  assert.deepEqual(
    ranked.itineraries.map((it) => it.legs.filter((l) => l.mode === "TRANSIT").map((l) => l.lineName).join(">")),
    ["S46"],
  );
});

test("a tram or bus of 1–3 stops stays when riding there would take longer (owner, 2026-12-16)", () => {
  // Three stops of tram, 3 km in 5 min, to the S-Bahn: riding 3 km takes about 15 min.
  const far: [number, number] = [52.427, 13.3];
  const tram = trip(
    [
      placed("BIKE", 0, 2, HOME, far, { distanceM: 400 }),
      placed("TRANSIT", 3, 8, far, NEXT_TRAM_STOP, { lineName: "M17", transitMode: "TRAM", stops: Array(2).fill(place("Stop")), distanceM: 3000 }),
      placed("WALK", 8, 10, NEXT_TRAM_STOP, PLATFORM),
      placed("TRANSIT", 12, 32, PLATFORM, FAR, { lineName: "S46", transitMode: "SUBURBAN", stops: Array(9).fill(place("Stop")), distanceM: 14_000 }),
    ],
    1,
  );
  assert.equal(isShortHop(tram), false);
  // The last train two stops of bus, 600 m in 4 min after a 3 min wait: riding 600 m takes about 3 min.
  const bus = trip([
    placed("BIKE", 0, 10, HOME, PLATFORM, { distanceM: 2400 }),
    placed("TRANSIT", 12, 30, PLATFORM, TRAM_STOP, { lineName: "S9", transitMode: "SUBURBAN", stops: Array(6).fill(place("Stop")), distanceM: 12_000 }),
    placed("TRANSIT", 33, 37, TRAM_STOP, NEXT_TRAM_STOP, { lineName: "165", transitMode: "BUS", stops: [place("Stop")], distanceM: 600 }),
    placed("BIKE", 37, 39, NEXT_TRAM_STOP, FAR, { distanceM: 500 }),
  ]);
  assert.equal(isShortHop(bus), true);
});

test("three stops of S-Bahn over 5.6 km are no short hop: they stay under a ride all the way 3 min later (owner, 2026-12-16)", () => {
  // As the owner saw it: ride 5 min, the S85 three stops (5.6 km) in 9 min, ride 6 min; the ride all the way 3 min later.
  const s85 = hop(on(option(0, 5, "S85", 9, 6), "SUBURBAN"), 5.6, 2);
  const ride = option(0, 23, null);
  assert.equal(isShortHop(s85), false);
  const ranked = rankProfiles([s85, ride], null, false);
  assert.equal(ranked.itineraries[0].legs[1].lineName, "S85");
  assert.equal(ranked.itineraries.length, 2);
});

test("a short hop is under 2 km of train, or a train of 3 stops or fewer riding beats; what the feed doesn't say isn't short", () => {
  assert.equal(isShortHop(hop(option(0, 2, "67", 3, 2), 1.3, 5)), true);
  // 4 km over three stops in 3 min: riding takes far longer, so not a hop.
  assert.equal(isShortHop(hop(option(0, 2, "67", 3, 2), 4, 2)), false);
  assert.equal(isShortHop(hop(option(0, 2, "S9", 6, 2), 5, 3)), false);
  assert.equal(isShortHop(hop(option(0, 2, "S9", 6, 2), 2, null)), false);
  assert.equal(isShortHop(hop(option(0, 2, "S9", 6, 2), null, null)), false);
  assert.equal(isShortHop(option(0, 10, null)), false);
});

test("a new route 1.3 km from the end: the ride, not a push to a station and two stops of a tram", () => {
  // Push 1 min, a tram for 3 min (two stops, 1.1 km), ride 2 min.
  const tram = hop(on(option(0, 1, "M10", 3, 2), "TRAM"), 1.1, 1);
  // Riding all the way arrives a minute later, or even at the same time.
  assert.equal(rerouteOption([tram, option(0, 7, null)])?.legs.length, 1);
  assert.equal(rerouteOption([tram, option(0, 6, null)])?.legs.length, 1);
  // Even a real train ride: the ride when it arrives at most 2 min after it.
  const s9 = hop(option(0, 5, "S9", 10, 5), 8, 5);
  assert.equal(rerouteOption([s9, option(0, 22, null)])?.legs.length, 1);
  assert.equal(rerouteOption([s9, option(0, 23, null)])?.legs[1].lineName, "S9");
  // A short hop that saves more than 5 min stays, as the last choice of the trains.
  const fastHop = hop(on(option(0, 1, "M10", 3, 2), "TRAM"), 1.1, 1);
  assert.equal(rerouteOption([fastHop, option(0, 14, null)])?.legs[1].lineName, "M10");
  assert.equal(rerouteOption([fastHop, s9, option(0, 30, null)])?.legs[1].lineName, "S9");
  // Nothing usable: no new route.
  assert.equal(rerouteOption([{ ...s9, legs: s9.legs.map((l) => ({ ...l, cancelled: true })) }]), null);
});

test("a train arriving after the ride all the way is never Fastest, even in the two-minute tie", () => {
  // "12 stations" by S-Bahn arriving a minute after the ride: before, the tie went to less cycling.
  const ride = option(0, 30, null);
  const s5 = hop(option(0, 5, "S5", 22, 4), 14, 11);
  const ranked = rankProfiles([s5, ride], null, false);
  assert.equal(ranked.itineraries[0].legs.length, 1);
  assert.deepEqual(ranked.itineraries[0].profiles, ["fastest", "most"]);
  // It is still there, as Least cycling.
  assert.equal(ranked.itineraries[1].legs[1].lineName, "S5");
  assert.deepEqual(ranked.itineraries[1].profiles, ["least"]);
  // Arriving earlier, it may win the tie as before.
  const earlier = hop(option(0, 5, "S5", 20, 4), 14, 11);
  assert.equal(rankProfiles([earlier, ride], null, false).itineraries[0].legs[1].lineName, "S5");
});

test("planner: a short hop goes when another option arrives within 5 min, else it comes last and is never a profile", () => {
  const ride = option(0, 12, null);
  const tram = hop(on(option(0, 2, "67", 4, 4), "TRAM"), 1.5, 2);
  // The ride arrives 2 min after the hop: the hop is gone.
  assert.deepEqual(
    rankProfiles([tram, ride], null, false).itineraries.map((it) => it.legs.length),
    [1],
  );
  // The ride 8 min later: the hop stays, though it arrives first, never a profile and last.
  const slowRide = option(0, 18, null);
  const s9 = hop(option(0, 4, "S9", 8, 4), 8, 5);
  const ranked = rankProfiles([tram, s9, slowRide], null, false);
  assert.equal(ranked.itineraries[0].legs[1].lineName, "S9");
  assert.equal(endsAt(ranked.itineraries.at(-1)!), 10);
  assert.ok(ranked.itineraries.slice(0, ranked.profiled).every((it) => !isShortHop(it)));
  assert.equal(ranked.itineraries.at(-1)!.legs[1].lineName, "67");
  // Under a Fastest ride all the way, it comes after the other train options.
  const s3 = hop(option(0, 4, "S3", 14, 2), 9, 6);
  const s3later = hop(option(0, 4, "S3", 24, 2), 15, 9);
  const underRide = rankProfiles([tram, s3, s3later, slowRide], null, false);
  assert.equal(underRide.itineraries[0].legs.length, 1);
  assert.deepEqual(
    underRide.itineraries.slice(underRide.profiled).map((it) => endsAt(it)),
    [30, 10],
  );
  // Only short hops found (no ride): one of them is Fastest all the same.
  const only = rankProfiles([tram], null, false);
  assert.deepEqual(only.itineraries[0].profiles, ["fastest"]);
});
