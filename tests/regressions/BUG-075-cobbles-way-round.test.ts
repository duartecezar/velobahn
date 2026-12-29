// BUG-075 (owner, 2026-12-29): Bike only, 2.8 km with 1.1 km of cobblestones, and no "Fewer
// cobblestones". The app asked for the way round as it should; brouter.de didn't answer within our
// 4 s, then refused every request at once while overloaded ("operation killed by
// thread-priority-watchdog"), which our server took for "no route". Now it waits 12 s, asks once
// more when overloaded, and that is a failure (the 2-minute pause), never a day's "no piece"
// (tests/brouter-backoff.test.ts). This file: with 300 m of cobblestones or more and a way round that
// halves them, the option is offered in Bike only (Bike + train: tests/fewer-cobbles.test.ts, where
// a listed option already riding round them is enough, v0.5.15). Recorded with brouter.de's own
// answer: Arkonaplatz to Helmholtzplatz, Bike only, a weekday at 10:55 (2027-01-06).
import assert from "node:assert/strict";
import { test } from "node:test";
import { ASK_FROM_M, legToAvoid, readBrouter, withFewerCobbles } from "../../lib/fewer-cobbles";
import { fixture, replay } from "./replay";

test("BUG-075: Bike only with 300 m of cobblestones or more asks for the way round, and offers BRouter's", async () => {
  const { res } = await replay("bike-only-arkonaplatz-helmholtzplatz");
  const options = res.itineraries;
  const leg = options[0].legs[0];
  assert.ok((leg.cobblestonesM ?? 0) >= ASK_FROM_M, `${leg.cobblestonesM} m of cobblestones`);
  assert.deepEqual(legToAvoid(options, { bikeOnly: true }), { index: 0, legIndex: 0 });
  const route = readBrouter(fixture("bike-only-arkonaplatz-helmholtzplatz").answers.brouter);
  assert.ok(route, "brouter.de's recorded answer reads");
  assert.ok(route.cobblestonesM <= (leg.cobblestonesM ?? 0) / 2);
  const offered = withFewerCobbles(options[0], 0, route, Date.parse(options[0].startTime));
  assert.ok(offered, "the way round is offered");
  assert.equal(offered.fewerCobbles?.rough, undefined);
});
