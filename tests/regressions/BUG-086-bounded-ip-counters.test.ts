import assert from "node:assert/strict";
import { test } from "node:test";
import { ipLimit, MAX_IP_COUNTERS } from "../../lib/server/ip-limit";
const request = (ip: string) => new Request("https://example.com/api/report", { headers: { "x-forwarded-for": ip } });

test("BUG-086: address aliases and invalid headers cannot create fresh quotas", () => {
  const limit = ipLimit(1);
  assert.equal(limit.take(request("2001:db8::a")), true);
  assert.equal(limit.take(request("2001:0DB8:0:0:0:0:0:000A")), false);
  assert.equal(limit.take(request("203.0.113.7")), true);
  assert.equal(limit.take(request("::ffff:203.0.113.7")), false);
  assert.equal(limit.take(request("invalid-one")), true);
  assert.equal(limit.take(request("invalid-two")), false);
});

test("BUG-086: a full map refuses new addresses without evicting used quotas, then resets next day", () => {
  let now = Date.parse("2027-01-12T10:00:00Z");
  const limit = ipLimit(2, () => now);
  for (let i = 0; i < MAX_IP_COUNTERS; i++) assert.equal(limit.take(request(`2001:db8:${i.toString(16)}::1`)), true);
  assert.equal(limit.take(request("203.0.113.7")), false);
  assert.equal(limit.take(request("2001:db8:0::1")), true);
  assert.equal(limit.take(request("2001:db8:0::1")), false);
  now += 86400000;
  assert.equal(limit.take(request("203.0.113.7")), true);
});

test("BUG-086: two addresses in one /64 share one quota; a phone's new private address gets no fresh one", () => {
  const limit = ipLimit(2);
  assert.equal(limit.take(request("2001:db8:1:2:a1b2:c3d4:e5f6:1")), true);
  assert.equal(limit.take(request("2001:db8:1:2::99")), true);
  assert.equal(limit.take(request("2001:0db8:0001:0002:ffff:ffff:ffff:ffff")), false, "the same /64, spelled in full");
});

test("BUG-086: two different /64 networks keep their own quotas", () => {
  const limit = ipLimit(1);
  assert.equal(limit.take(request("2001:db8:1:2::1")), true);
  assert.equal(limit.take(request("2001:db8:1:3::1")), true);
  assert.equal(limit.take(request("2001:db8:1:2::2")), false);
  assert.equal(limit.take(request("2001:db8:1:3::2")), false);
});

test("BUG-086: 20,000 addresses in one /64 use one counter, so other riders still get theirs", () => {
  const limit = ipLimit(20_000);
  for (let i = 0; i < 20_000; i++) assert.equal(limit.take(request(`2001:db8:5:6::${i.toString(16)}`)), true);
  assert.equal(limit.take(request("2001:db8:5:6::1")), false, "the one shared quota is used up");
  for (let i = 0; i < MAX_IP_COUNTERS - 1; i++) assert.equal(limit.take(request(`2001:db8:${(i + 7).toString(16)}::1`)), true);
  assert.equal(limit.take(request("2001:db9::1")), false, "the map held 1 counter for the /64, then filled to its ceiling");
});

test("BUG-086: IPv4 and IPv4-mapped addresses keep their own per-address counters", () => {
  const limit = ipLimit(1);
  assert.equal(limit.take(request("203.0.113.7")), true);
  assert.equal(limit.take(request("203.0.113.8")), true);
  assert.equal(limit.take(request("::ffff:203.0.113.8")), false);
  assert.equal(limit.take(request("::ffff:203.0.113.9")), true);
});
