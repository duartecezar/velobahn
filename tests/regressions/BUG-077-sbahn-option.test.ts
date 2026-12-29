// BUG-077 (owner, 2026-12-29, with BUG-076): from Rudow the owner rides to S Schöneweide and takes
// the S46 or S47 west; the app offered only the U7 with the S-Bahn, or a tram. Transitous keeps the
// earliest arrivals with the fewest transfers, so that ride lost to a U7 arriving sooner and never
// came back. A third search, S-Bahn and regional trains only, adds the earliest of each such route.
// Recorded: U Rudow to S Tempelhof, a weekday at 12:09 (2027-01-06).
import assert from "node:assert/strict";
import { test } from "node:test";
import { cardName, replay } from "./replay";

test("BUG-077: riding to S Schöneweide and taking the S-Bahn west is among the cards", async () => {
  const { cards } = await replay("rudow-to-tempelhof");
  const viaSchoeneweide = cards.filter((it) => {
    const trains = it.legs.filter((l) => l.mode === "TRANSIT");
    return trains.length === 1 && trains[0].transitMode === "SUBURBAN" && trains[0].from.name.startsWith("S Schöneweide") && it.legs[0].mode === "BIKE";
  });
  assert.ok(viaSchoeneweide.length > 0, cards.map(cardName).join(" | "));
  // Once per line, not every train of the hour.
  const lines = viaSchoeneweide.map((it) => it.legs.find((l) => l.mode === "TRANSIT")!.lineName);
  assert.equal(new Set(lines).size, lines.length, lines.join(","));
});

test("BUG-076: Bike + train with a train to be found lists a train option (U Rudow to HTW)", async () => {
  const { cards } = await replay("rudow-to-htw");
  const sbahn = cards.filter((it) => it.legs.some((l) => l.transitMode === "SUBURBAN") && !it.legs.some((l) => l.transitMode === "TRAM"));
  assert.ok(sbahn.length > 0, cards.map(cardName).join(" | "));
});
