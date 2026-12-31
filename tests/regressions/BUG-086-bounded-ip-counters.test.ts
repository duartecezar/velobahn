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
  for (let i = 0; i < MAX_IP_COUNTERS; i++) assert.equal(limit.take(request(`2001:db8::${i.toString(16)}`)), true);
  assert.equal(limit.take(request("203.0.113.7")), false);
  assert.equal(limit.take(request("2001:db8::0")), true);
  assert.equal(limit.take(request("2001:db8::0")), false);
  now += 86400000;
  assert.equal(limit.take(request("203.0.113.7")), true);
});
