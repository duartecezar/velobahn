import assert from "node:assert/strict";
import { test } from "node:test";
import { readReportSearch } from "../../lib/report";
import { startNames } from "../../lib/usage-counts";

test("BUG-087: rounded coordinates and IPv4 text never become attachment or count names", () => {
  for (const name of ["52.52, 13.28", "52,5 13,3", "S Westend 52.52", "203.0.113.7"]) {
    assert.equal(readReportSearch({ from: name, to: "S Westend", routes: [] }), null, name);
    assert.equal(startNames({ profile: "fastest", bike: "normal", elevators: "any", stations: [name] }), null, name);
  }
  for (const name of ["S Westend", "S+U Gesundbrunnen", "Straße des 17. Juni"]) {
    assert.ok(readReportSearch({ from: name, to: "S Westend", routes: [] }), name);
  }
});
