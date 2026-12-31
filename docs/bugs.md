# Bugs the owner reported, and what keeps each fixed

Every bug the owner reported gets an id here, and stays here once fixed. A fix counts only with a
test that fails without it: the test goes in `tests/regressions/`, one file per id
(`BUG-075-cobbles-way-round.test.ts`). Its name starts with the id. It replays the situation from a
recording between **public places only** (stations, squares, parks), never a home, a workplace or
an address the owner searched. Before the merge, the fix is reverted on a copy and the test must
fail (the "revert check"). Those tests are never deleted, skipped or weakened: only the roadmap
retires one, here, with the reason (AGENTS.md).

Started with v0.6.2 (2026-12-29), from an audit of every report since v0.1: the owner's notes, the
roadmap, CHANGELOG and every `fix:` commit. The audit reverted each fix commit on a copy of v0.6.1
and ran the tests ("revert" below).

## How to read the table

- **Test**: the test file (`tests/<name>.test.ts`) that fails when the bug comes back. "Revert"
  says how that was checked.
  - "caught": reverting the fix commit made the tests fail.
  - "caught (part)": the fix commit only reverts in part on today's code. The tests named failed,
    and only they.
  - "not proven": the part revert broke many unrelated tests, so it shows nothing about this bug.
  - "targeted": a small hand-made break of the fixed logic was caught.
  - "not caught": the fix can come back without any test failing.
- **Live**: whether it depends on live data that tests can't hold still: Transitous (routes),
  BRouter (ways round, elevator pieces), OSM (map data), BVG or FaSta. Those cases also run in the
  daily canary (`scripts/canary.mjs`).
- **Device**: whether only a real phone shows it (iOS Safari, GPS, screen lock). Those cases are on
  the iPhone check list below.

## Since v0.6.2: one test each, reverted and failing

| Id | Bug | Fixed | Test (`tests/regressions/`) | Live | Device |
|---|---|---|---|---|---|
| BUG-062 | A tram for one stop after the S-Bahn offered as Least cycling (04/12). It came back: Transitous lists no stop on a one-stop ride, and our server turned that empty list into "stops unknown". | v0.6.2 | BUG-062-tram-hop-one-stop | Transitous (canary) | — |
| BUG-075 | Bike only, 1.1 km of cobblestones, no "Fewer cobblestones" (29/12). brouter.de slowed past our 4 s, then refused every request while overloaded. | v0.6.2 | BUG-075-cobbles-way-round; tests/brouter-backoff.test.ts (BUG-075 cases) | BRouter (canary) | — |
| BUG-076 | Bike + train with only a tram hop and the ride all the way, no S-Bahn option (29/12). | v0.6.2 | BUG-077-sbahn-option | Transitous | — |
| BUG-077 | Riding a little further to an S-Bahn station and taking the S-Bahn from there was never offered, only the U-Bahn from the nearest station (29/12). Transitous keeps the earliest arrivals; a third search, S-Bahn and regional only, brings that route back. | v0.6.2 | BUG-077-sbahn-option | Transitous (canary) | — |
| BUG-078 | S-Bahn, a 2-minute push and a tram for 2 stops, as Least cycling (29/12; first as BUG-070). A tram or bus of 3 stops or fewer now stays only when it arrives 5 min before riding there. | v0.6.2 | BUG-078-tram-hop-two-stops | Transitous (canary) | — |
| BUG-079 | A trip's ride to the station went round by a parallel street to one end of the platform (29/12): BRouter's piece to the elevator was taken however long it was. | v0.6.2 | BUG-079-elevator-detour | BRouter, OSM | trip |
| BUG-080 | The leg went to an elevator in a building near the station, with a straight line across buildings (29/12). Only elevators on the platform are joined now. Recorded with OpenStreetMap's data at S Schöneweide. | v0.6.2 | BUG-080-elevator-off-platform | OSM | — |
| BUG-081 | Card order: a card without a label first, Fastest third; "Fastest · Most cycling" while another route could carry Most cycling (29/12). Now Fastest, Least, Most, each on its own route. | v0.6.2 | BUG-081-card-order | Transitous (canary) | — |
| BUG-082 | The trip found the rider on another S-Bahn line than planned; the map kept drawing the planned one (29/12). | v0.6.2 | BUG-082-map-train-taken | BVG | trip |
| BUG-083 | Ticket date fields at 15px: an iPhone zooms the page into them (BUG-013 again, found by the audit). | v0.6.2 | BUG-083-field-font-size | — | iOS |
| BUG-084 | Waiting for a cancelled train with no other train instead, the red banner still said "Train in 4 min" and "Board at the front"; with a train offered instead, that train got the planned one's boarding advice (found by the design review of v0.9.1, 31/12). Boarding advice now comes only from our own running train. | v0.9.1 | BUG-084-cancelled-train-instruction | BVG | trip |
| BUG-085 | Report and count bodies were fully buffered before their size was checked, allowing oversized streams to consume memory. The reader now cancels as soon as the existing character limit is exceeded. | v0.9.2 | BUG-085-bounded-request-body | — | — |
| BUG-086 | The report/count IP map grew without bound and equivalent IPv6 spellings received separate quotas. Canonical addresses now share a counter, and every IPv6 address in one /64 network shares one, as a household behind one IPv4 router does; at capacity new addresses are refused until the UTC day resets, without evicting existing counters. | v0.9.2 | BUG-086-bounded-ip-counters | — | — |
| BUG-087 | Report attachment names and usage station names accepted rounded coordinates with fewer than three decimal places. Both now reject decimal coordinates with a shared predicate. | v0.9.2 | BUG-087-rounded-coordinate-names | — | — |
| BUG-088 | An asynchronous BVG notice called speech directly even while a cancellation or get-off instruction had priority. Notice speech now follows the current trip state and waits while train alerts have the floor. | v0.9.2 | BUG-088-notice-speech-priority | BVG | trip |

## Before v0.6.2: what guards each one

| Id | Bug (version fixed, commit) | Test | Revert | Live | Device |
|---|---|---|---|---|---|
| BUG-001–003 | Address field and search (v0.1, cdd698c) | none | not caught | — | — |
| BUG-004 | Detour round a station (upstream osr#164; hint 037bac3) | none aimed at it | not proven: the part revert breaks the trip tests | Transitous | — |
| BUG-005 | iOS "Undo Typing" (device workaround) | none | — | — | iOS |
| BUG-006–010 | Trip fixes of v0.2.1 (01d055d) | trip-get-off, trip, trip-ride, stayed-on, other-train | targeted | — | trip |
| BUG-011 | Banner under the status bar (595315a) | none | — | — | iOS |
| BUG-012 | Stretched map (cef8299) | none | not caught | — | iOS |
| BUG-013 | iOS zoom into a field (cef8299) | regressions/BUG-083-field-font-size | came back as BUG-083 | — | iOS |
| BUG-014 | Line width and colour (79ec4db) | none aimed at it | not proven | — | — |
| BUG-015 | S and U signs (94ff0b2, f4a9479) | none aimed at it | not proven | — | — |
| BUG-016–019 | Saved places screens (59c0813, 32ae65e, 0734f86, aa75727) | none | not caught | — | — |
| BUG-020 | Trip doesn't end on arrival (a5bf19a) | trip-arrive-end | not checked (no revert) | — | trip |
| BUG-021 | Find route button (506ec98) | none | not caught | — | — |
| BUG-022 | Screen turns off (438b3e3) | none | not caught | — | iOS |
| BUG-024 | Minutes on the train (e84824f) | trip, trip-ride | caught (part) | — | — |
| BUG-025, 034 | Wording (14f6f0f, 031cb38) | none | not caught | — | — |
| BUG-026 | Map after the trip (cada2c6) | none | not caught | — | — |
| BUG-028 | A cancelled train (90e478b) | plan-server | caught (part) | BVG | — |
| BUG-029 | Trip lost in the background (d507f22) | reroute-saved, planner-pause | caught (part) | — | iOS |
| BUG-030 | Line drawn twice (c91f24b) | none aimed at it | not proven | — | — |
| BUG-031 | New route while on the train (ff27a42) | trip, trip-ride | not proven | — | trip |
| BUG-032 | Weather chip (1790cad) | none | not caught | — | — |
| BUG-033 | A loop round a station (upstream) | none | — | Transitous | — |
| BUG-035 | Import from Share text (81b6e20) | import-route, google-list | caught (part) | — | — |
| BUG-036, 037, 039 | S/U centred, gym chip, empty block (a6ce58b, 539dead, 740d46d) | none | not caught | — | — |
| BUG-040 | Two Fastest (71be759) | fewer-cobbles | caught | — | — |
| BUG-041, 042, 044 | Late train, off the route, 30 m from the end (ce872d6) | trip | caught (part) | — | trip |
| BUG-043 | Freeze (1e4b1e9) | none | not checked (no revert) | — | iOS |
| BUG-045, 046 | A tram option missing; the tie (a6cd55e, 98dee1d) | profiles | caught (part) | Transitous | — |
| BUG-047–049 | Off an earlier train, new routes, "0 m Arrive" (20f2cad) | trip-get-off, trip, trip-ride | targeted | — | trip |
| BUG-050 | A tram hop (7ff45ad) | regressions/BUG-062, BUG-078 | came back (BUG-062) | Transitous | — |
| BUG-051 | Rain % (85068af) | weather-departures | caught | Open-Meteo | — |
| BUG-052 | Roll on (31784c0) | trip-roll-on | not proven | — | trip |
| BUG-053 | Cancelled warning (214b97e) | trip-boarded | caught (part) | BVG | — |
| BUG-055, 056 | Missed in the station, arrival while paused (b560b61) | trip-missed, trip-pause | not proven | — | trip |
| BUG-057–060 | Elevator marker, U-turn, zigzag, arrow (539db94, 0fdfa28) | turns | caught (part) | OSM | — |
| BUG-063 | A loop round a station (47ccf63) | elevators | caught | Transitous | — |
| BUG-064 | Off a U-Bahn too early (6de141d, 4e1387f) | trip-get-off, spoken-alerts | targeted | — | trip |
| BUG-065 | Dirt track (d6543fa, bf1e6cf) | rough-ways, fewer-cobbles | caught | OSM | — |
| BUG-066 | The station before taken for the right one (d5a804b, ff9e554) | later-stop | caught (part) | — | trip |
| BUG-067 | Stayed on the train (bf2bda4) | stayed-on, trip-get-off | targeted | — | trip |
| BUG-068 | Popups on desktop | none | not reproduced, closed | — | — |
| BUG-069 | Card order, Bike only (1018a0e, 57fbfc2) | regressions/BUG-081-card-order | replaced by BUG-081 | — | — |
| BUG-070 | Tram of 2–3 stops (57fbfc2) | regressions/BUG-078-tram-hop-two-stops | came back (BUG-078) | Transitous | — |
| BUG-071 | Waiting for a later train (1018a0e) | profiles | caught (part) | — | — |
| BUG-072 | Another train taken (fcebbda) | other-train | targeted | BVG | trip |
| BUG-073 | Off the train by GPS only (6de141d) | trip-get-off, trip | targeted | — | trip |
| BUG-074 | History lost (backup v0.5.14, sync v0.6.0) | backup, sync-* | not checked | — | iOS |

Ids 023, 027, 038, 054 and 061 were merged into their neighbours during the audit.

Fixes outside the owner's reports whose revert no test caught (v0.6.1 audit): 6f169ad (the daily
ticket push claim), 32c2437 (sync key fits 430 px), e7cfd2f (design colours), 734a56c (elevator
checks on the final train approach). Each needs a test when it is next touched.

## Feature cases: recorded behaviour that must hold

Not bugs: what a feature must keep doing on real answers, under the same rules as the bugs above.
One test each in `tests/regressions/` (the name starts with the id), from a recording between
public stations, checked by breaking the feature on a copy, never deleted, skipped or weakened.

| Id | Case | Since | Test (`tests/regressions/`) | Recording |
|---|---|---|---|---|
| FEAT-001 | The BVG's warning for our train at our stop is one notice: summary "No Stop: S Westend", "Updated 1 Dec", the text as written, German in it included. The trip asks the board with `remarks=true`. | v0.7.0 | FEAT-001-bvg-warning-notice | BVG board, S Westend buses, for 9 Jan 2027 10:00 |
| FEAT-002 | Hints are never notices: S-Bahn departures with only "Bicycle conveyance" (FK) give none. | v0.7.0 | FEAT-002-bvg-hints-no-notice | BVG board, S+U Gesundbrunnen S-Bahn, 30 Dec 2026 11:00 |
| FEAT-003 | "Train replacement bus" (EV) is never a notice: the S42 bus at S Westend gives none. Since v0.7.1 it is read apart, as FEAT-004. | v0.7.0 | FEAT-003-replacement-bus-no-notice | BVG board, S Westend buses, for 9 Jan 2027 10:00 |
| FEAT-004 | A bus replacing our S-Bahn is said so: the S42 at 10:02, with only S42 buses carrying the EV hint around its minute, gives "replacement bus", status unknown, no platform. The board is asked once, S-Bahn and buses together. A bus at our very minute and our way is never taken for our train. The S41 train on the same board still runs from platform 2; no train and no bus is "not found"; a U-Bahn's board is asked without buses. | v0.7.1 | FEAT-004-replacement-bus | BVG board, S Westend S-Bahn and buses, for 9 Jan 2027 10:00 |

No S-Bahn, U-Bahn or tram warning was on the BVG's boards on 30 Dec 2026. The first one that shows
(the north–south tunnel closes 11–25 Jan 2027) is recorded and added as a case.

## The live canary

`scripts/canary.mjs` asks Transitous and brouter.de for real, between public places, for the bugs
marked "canary": about 15 calls a run. It exits 0 when every case holds, 1 and names the bug that
came back, or 2 when a case couldn't be checked because Transitous or brouter.de was unreachable
(a network error, a timeout, a 5xx, a 429 or "busy"). A bug that came back wins over an outage.

`.github/workflows/canary.yml` runs it every day at 05:00 UTC, and by hand from the Actions tab
(Run workflow). Exit 1 opens one issue labelled `canary`, "Live canary failed", with the output
and the run's link; while that issue is open, later failures add a comment to it instead. Exit 2
is a warning on the run, never an issue. Close the issue when the bug is fixed again, with its
regression test. The output names only the public places in the script, and the lines and
stations of the routes found between them.

## Before each release, on the iPhone

At the owner's width (iPhone 18 Pro Max, 430 px), the app from the Home Screen:

1. Type into From, To, the time and both ticket dates: the page never zooms (BUG-013, BUG-083).
2. Bike + train from U Krumme Lanke to TU Berlin: Fastest first, then Least cycling; a ride to
   S Nikolassee with the S-Bahn is among the cards (BUG-077, BUG-081).
3. S Westend to the Bürgerpark Pankow: no tram of 1–3 stops (BUG-062, BUG-078).
4. Bike only from Arkonaplatz to Helmholtzplatz: "Fewer cobblestones" comes within half a minute
   (BUG-075).
5. Open a card ending at S Schöneweide (BUG-080's recording): the leg ends at the platform's
   elevator, with no straight line across buildings.
6. A trip: the banner stays below the status bar, the screen stays on, the map draws the train
   actually taken (BUG-011, BUG-022, BUG-082). Lock the phone for a minute: the trip is still there
   (BUG-029).
