// BUG-078 (owner, 2026-12-29; first as BUG-070 on 2026-12-16): an S-Bahn, a push of 2 min and a
// tram for 2 stops, offered as Least cycling, arriving later than riding that piece. The rule
// compared only the tram's own length with its own time, and started the clock after the push.
// Now a tram or bus of 3 stops or fewer stays only when it arrives at least 5 minutes before
// riding there from where the rider reached its stop. Recorded: S Ostkreuz to Königsheide park
// (Sterndamm), a weekday at 08:30 (2027-01-06).
import assert from "node:assert/strict";
import { test } from "node:test";
import { cardName, legName, replay, shortStreetLegs } from "./replay";

test("BUG-078: no tram of 2 stops after the S-Bahn; the S85 and a ride from Schöneweide is Fastest", async () => {
  const { cards } = await replay("tram-hop-two-stops-sterndamm");
  for (const card of cards) assert.deepEqual(shortStreetLegs(card).map(legName), [], cardName(card));
  assert.deepEqual(cards[0].profiles, ["fastest"]);
  assert.equal(cardName(cards[0]), "S85");
});
