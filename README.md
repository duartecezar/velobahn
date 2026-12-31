# Velobahn

**Door-to-door routes in Berlin for people who take their own bike on the train: ride → train → ride, with elevators, bike tickets and missed trains handled for you.**

[![CI](https://github.com/duartecezar/velobahn/actions/workflows/ci.yml/badge.svg)](https://github.com/duartecezar/velobahn/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/duartecezar/velobahn)](https://github.com/duartecezar/velobahn/releases)
[![Licence: all rights reserved](https://img.shields.io/badge/licence-all%20rights%20reserved-lightgrey)](LICENSE)

**Live:** [velobahn.app](https://velobahn.app) (made for a phone; trip mode needs location access). The first address, bike-project-lovat.vercel.app, still works, and its Settings can move a rider's data to the new one.

<p align="center">
  <a href="docs/media/demo.mp4"><img src="docs/media/demo.webp" width="320" alt="Demo: search Brandenburger Tor to Schloss Charlottenburg, open the fastest route, ride to the elevator at Friedrichstraße, wait for the S7 with 'Board at the back', and hear 'Get off at the next station, Charlottenburg' and 'Get off now'"></a>
  <br>
  <sub>A 20-second loop. The full 40-second demo, from search to arrival: <a href="docs/media/demo.mp4">docs/media/demo.mp4</a>.</sub>
</p>

<p align="center">
  <img src="docs/images/hero.webp" width="820" alt="Three phones: the planner with the Fastest, Least cycling and Most cycling cards; an opened route with the elevator to platform 5/6 and 'Board at the back'; trip mode with a turn banner, 60 m to Schadowstraße">
</p>
<p align="center">
  <img src="docs/images/waiting.webp" width="150" alt="Waiting at Friedrichstraße: Train in 2 min, S7 towards Potsdam Hauptbahnhof, Board at the back">
  <img src="docs/images/get-off.webp" width="150" alt="On the train: Get off at the next stop, S Charlottenburg">
  <img src="docs/images/elevator-out.webp" width="150" alt="An elevator out of service at S Charlottenburg, platform 8, with a New route button">
  <img src="docs/images/settings.webp" width="150" alt="Settings: the bike and its speed, the elevator mode, the trains to use and the bike ticket">
  <img src="docs/images/history.webp" width="150" alt="History: this week's and month's km by bike and by train, and the trip with a drawing of its way">
</p>

<sub>A real Transitous answer for Brandenburger Tor → Schloss Charlottenburg on a weekday morning, replayed in the production build in WebKit at an iPhone's 440 px width, in dark mode, with the GPS moved along the route's own geometry. The map keeps OpenFreeMap's light style in both modes. The elevator outage is a mocked DB FaSta answer; everything else is what the app shows.</sub>

## Why

In Berlin you may take a bike on the S-Bahn, U-Bahn, trams and regional trains, with a bike ticket and when there is room. Going by bike and train is often the fastest way across the city. But the S-Bahn forbids bikes on escalators, so every station needs a working elevator. The bike needs its own ticket for the right fare zones; the Deutschlandticket doesn't cover it. And a train missed at the platform has to be noticed without GPS. Mainstream apps such as Google Maps offer a bike route or a transit route, not one trip with your own bike on every leg.

## Features

**Planning**
- Bike → train → bike routes on S-Bahn, U-Bahn, regional trains and trams that carry bikes, plus Bike only.
- Leave now, leave at or arrive by.
- Three profiles: **Fastest**, **Least cycling** and **Most cycling**. Cards go by cycling, least first, among the options arriving within 15 minutes of the earliest; each says only what differs from Fastest ("−4 min cycling · arrives 2 min later").
- Cobblestones and dirt tracks measured per route, with an option round them.
- A warning when a bike leg goes a long way round a station.
- The bike ticket each route needs (zone AB, a zone C extension, or beyond).
- Platforms ("Platform 2"), amber when the train was moved.
- Tap a station on the map for its next departures. Tap a train leg for its stops and the other trains to the same station.
- Saved places: Home, Work and your own, with emoji icons and lists, and import of a shared Google Maps list.
- The weather now and for the next hours.

**Trip mode**
- A turn banner in the style of Apple Maps: a drawn junction, the distance, the street, and "Then" for the turn right after.
- The banner changes with each moment: riding, waiting (with the platform and where to board), on the train (stops left), and get off.
- Spoken alerts on the train: "Get off at the next station, Ostkreuz." and "Get off now, Ostkreuz."
- Missed trains and earlier trains noticed; the trip rolls on to the next train.
- Cancelled trains flagged, with New route.
- Off the route: a new route by itself.
- Pause, and "Taking a break?". The trip survives the phone closing the page, and the screen stays on.

**Elevators and accessibility**
- Each bike leg ends at the street elevator to the train's platform and starts at the one from the platform you get off at.
- Elevator mode: **Required**, **Preferred** or **Doesn't matter**. Stations with stairs only are left out or moved down, with "⚠️ Stairs at …" on the card and a chip on the map.
- Live status from DB FaSta. An elevator out of service counts as stairs, is checked again on the way, and is crossed out on the map.
- **Where to board** each S-Bahn and U-Bahn train ("Board at the front / in the middle / at the back"), so you get off next to the elevator.

**Settings**
- Your bike (normal or e-bike) and its average speed, used for every time shown.
- The types of train to leave out, the elevator mode, your bike ticket, and spoken alerts.
- A notification the day before your bike ticket ends and on its last day, with no account needed.

**Account & sync (optional)**
- No account is needed: everything works on the phone alone.
- An optional account, with a 6-digit code by email and no password, keeps trips, saved places and settings in step across phones.
- Encrypted end to end: the data is locked on the phone with a sync key only you have, so the server stores a copy it can't read (in Frankfurt, EU).
- Deletions sync too, and a backup file still works without an account.

**Report a problem and usage counts (optional)**
- "Report a problem" sends what went wrong, the app version and, only if you tick the box, the search on the screen (the names and routes shown, never coordinates). Kept in Frankfurt (EU) for 180 days, without your IP address.
- "Send anonymous usage counts" (off unless you turn it on), in the app's words: With this on, tapping Start sends the route profile, bike type, elevator setting and stations where the route says to get on and off. Even with this off, Velobahn counts searches, including failed searches and those with no results. We store daily totals in Frankfurt (EU) without identifiers, IP addresses, street addresses or coordinates. We use no cookies. We delete station totals below five the next night.
- The server always counts searches, searches with no result and failed searches, as daily totals only. Both need the app's database: without it, neither is offered.

**Installable**
- Add Velobahn to the Home Screen and it opens as an app, also offline after the first visit.
- New versions arrive on the next opening, never in the middle of a trip.

**History and CSV**
- Every trip with a drawing of the way taken.
- This week's and month's km by bike and by train, and the time saved against going without the bike.
- CSV export of a period (all trips or work trips only), with street addresses: the bike as a work expense.
- Everything stays on the device, unless you turn on the optional encrypted sync.

## How it works

```mermaid
flowchart LR
  subgraph Phone["Browser"]
    UI["Next.js + React"]
    Map["MapLibre GL"]
    LS[("localStorage")]
  end
  subgraph Server["Next.js API routes (Vercel, Frankfurt)"]
    API["app/api/*"]
    Data[("Prebuilt OSM / VBB JSON")]
  end
  UI --> API
  UI <--> LS
  Map -. tiles .-> OFM["OpenFreeMap"]
  API --> T["Transitous (MOTIS)<br/>routes, geocoding, departures"]
  API --> BR["BRouter<br/>bike routes"]
  API --> BVG["BVG<br/>live departures"]
  API --> FaSta["DB FaSta<br/>elevator status"]
  API --> OM["Open-Meteo<br/>weather"]
  API --> Data
  Scripts["scripts/build-*.mjs"] -. Overpass, open data .-> Data
```

**A route search:**
1. The phone calls `/api/plan`.
2. Our server asks Transitous for bike-carrying routes and, in parallel, a second search for Least cycling and DB FaSta's elevator states. Both are cached.
3. The server adds what MOTIS doesn't know: cobbled metres, the farthest fare zone, the elevator for each bike leg, stations with stairs only, and where to board.
4. The phone ranks the options into the three profiles and applies the elevator setting.

The phone never talks to an outside service directly, apart from the map tiles. Components, the trip state machine, caches and fallbacks are in **[docs/architecture.md](docs/architecture.md)**.

## Tech choices and why

| Choice | Why | Not taken |
|---|---|---|
| **Next.js (App Router), TypeScript everywhere** | One codebase and one language for the UI and the API routes; types shared through `lib/contract.ts`; deploys on Vercel's free plan | React app plus a Python/FastAPI backend; an all-Python UI (Streamlit), which can't become a mobile app |
| **MOTIS via Transitous** | Real multimodal routing with bike legs and "bike carriage allowed" flags, free, open source, with VBB data | Writing a router (RAPTOR) first: months before a usable route. Google Maps doesn't combine your own bike with transit |
| **BRouter with our own profile** | Routes round cobblestones and dirt tracks with a custom cost profile, uploaded once and reused | Changing MOTIS's profile, which a public instance doesn't allow |
| **MapLibre GL + OpenFreeMap tiles** | Vector maps with no API key or bill, styled per layer (our own S-Bahn and U-Bahn network) | Google Maps or Mapbox: keys, quotas, cost |
| **OpenStreetMap data prebuilt to JSON** | Elevators, platforms, cobblestones, dirt tracks and the transit network: fast, deterministic, testable, no Overpass call while you wait | Live Overpass queries per search |
| **Server-side caches and daily limits** | Stays inside each free service's fair use, keeps keys on the server and hides the phone's location | Calling the services from the browser |
| **localStorage first, an optional encrypted account** | Settings, saved places and history live on the phone: privacy by default. Sync (Supabase, free plan) only keeps a copy locked on the phone with AES-GCM, which the server can't read | Required accounts; a server that can read the data |
| **A mobile web app, installable (PWA), no native app** | One codebase for every phone, shipped many times a day; a manifest, a small service worker that never interrupts a trip, and web push for the bike ticket | React Native or Swift (later, if ever) |
| **Node's built-in test runner** | `node:test` with type stripping: TypeScript tests with no build step and no test-framework dependency | Jest or Vitest |

## Engineering highlights

- **Missed trains with no GPS in the station.** Fixes inside stations are coarse or missing, so the trip reads the timetable and the BVG's live times. Still in the boarding station 3 min after the train really left, with a fix taken after it left: missed, and the trip rolls on to the next train to the same stop. [`lib/trip-trains.ts`](lib/trip-trains.ts) · [`tests/trip-missed.test.ts`](tests/trip-missed.test.ts) · [`tests/trip-roll-on.test.ts`](tests/trip-roll-on.test.ts)
- **WebKit's microsecond `position.timestamp`.** Safari's engine reports a fix's capture time in microseconds, not the milliseconds of the spec. Used as is, every fix looked taken far in the future: always fresh, and always "after the train left", so the missed-train check lost its guard. Capture times are now normalised (µs, ms or s) and trusted only within 10 min of the page's clock. It was found by testing in WebKit before merging. [`lib/trip.ts` (`fixTimeMs`)](lib/trip.ts) · [`tests/trip-missed.test.ts`](tests/trip-missed.test.ts)
- **A steady position arrow.** Snapping to the route at a fixed 25 m made the arrow jump between the route and the GPS point for fixes around 25 m off. Now it snaps with hysteresis, ignores moves smaller than the fix's accuracy while slow, and smooths position and heading. [`lib/rider-position.ts`](lib/rider-position.ts) · [`tests/maneuver.test.ts`](tests/maneuver.test.ts)
- **Matching DB elevators to OpenStreetMap, one to one.** FaSta's elevators and ours are matched nearest first, within 30 m, with distance ties broken by equipment number. Each is used once, and conflicting duplicates are left unknown. A platform counts only the elevators on it, because in big stations every street elevator links to every platform through the hall. [`lib/elevator-status.ts`](lib/elevator-status.ts) · [`tests/fasta.test.ts`](tests/fasta.test.ts)
- **Turn instructions without false turns.** "Turn right" where the route only steps onto the cycle track is merged away. Two turns across a dual carriageway become one U-turn. A street keeping its name round a corner still says the turn. [`lib/turns.ts`](lib/turns.ts) · [`lib/server/steps.ts`](lib/server/steps.ts) · [`tests/turns.test.ts`](tests/turns.test.ts)
- **Where to board, from platform geometry.**
  - The method: take the platform's long axis from its OpenStreetMap outline, place the exit elevator along it from 0 to 1, and orient the axis by the train's last 120 m of line. The thirds give back, middle and front.
  - It says nothing when unclear: a short or square platform, a train not running along it, or elevators that disagree. Regional trains are left out, because they stop at different places.
  - Code: [`lib/boarding.ts`](lib/boarding.ts) · [`tests/boarding.test.ts`](tests/boarding.test.ts)
- **Free APIs on a budget.** Every service has a cache, a timeout and a daily limit. Transitous's route calls add up to exactly its 720-a-day fair-use line. Any optional source can fail and the route still comes back, just without that extra. [`lib/server/transitous-limits.ts`](lib/server/transitous-limits.ts) · [`lib/daily-limit.ts`](lib/daily-limit.ts) · [`tests/server-limits.test.ts`](tests/server-limits.test.ts)

## Quality and process

- **824 tests in 114 files**, run in the local time zone and again with `TZ=UTC`.
  - They cover route ranking, elevator modes, FaSta matching, boarding position, turn instructions, every trip-mode path (missed and earlier trains, pause, arrival, spoken alerts), server limits and caches, the CSV export, and the transfer code that moves a rider's data to the new address.
  - The trip screen is driven fix by fix with mocked timers.
- **CI** on every pull request and push to `main`: `tsc --noEmit`, `npm test`, `TZ=UTC npm test` ([workflow](.github/workflows/ci.yml)).
- **One pull request per version**, each with a [release page](https://github.com/duartecezar/velobahn/releases) and an entry in the [changelog](CHANGELOG.md).
- **Real-world checks:**
  - Trip-mode changes are checked in WebKit at 440 px and then on a real iPhone.
  - Feedback from real rides becomes the next version.
- **Batch code reviews** after each larger batch of versions, by a fresh reviewer reading everything since the last review, with a regression test for each fix (v0.3.16, v0.4.2, v0.5.1, v0.5.5).
- **A decision log**, [docs/decisions.md](docs/decisions.md): every product and technical decision with its reason, the alternatives, sources marked as checked or assumed, and a row per version.

## Data sources and licences

| Source | Used for | Licence / terms |
|---|---|---|
| [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors | Map data, station elevators and platforms, cobblestones, dirt tracks, the S-Bahn and U-Bahn network | ODbL |
| [OpenFreeMap](https://openfreemap.org) / [OpenMapTiles](https://www.openmaptiles.org/) | Map tiles | Free; attribution shown on the map |
| [Transitous](https://transitous.org) ([data sources](https://transitous.org/sources/)), running [MOTIS](https://github.com/motis-project/motis) | Routes, geocoding, departures | Free public service; attribution in the app |
| [BRouter](https://brouter.de/brouter/) | Bike routes round cobblestones and dirt tracks; our profile is based on its trekking profile | MIT (profile) |
| BVG, via the community API [v6.bvg.transport.rest](https://v6.bvg.transport.rest) | Live departures and platforms | Community service, no guarantee |
| [DB InfraGO, FaSta](https://developers.deutschebahn.com/db-api-marketplace/apis/product/fasta) | Live elevator status | CC BY 4.0 |
| [Open-Meteo](https://open-meteo.com/) | Weather | CC BY 4.0 |
| [vbb-stations](https://github.com/derhuerst/vbb-stations), [vbb-fare-zones](https://github.com/derhuerst/vbb-fare-zones) (from the VBB's timetable data) | Fare zones for the bike ticket | ISC |
| Unicode `emoji-test.txt` | The emoji picker | Unicode License |

The app's footer credits Transitous, BRouter, OpenStreetMap, OpenFreeMap/OpenMapTiles, Open-Meteo and DB InfraGO.

## Run locally

Requires Node 22 (see `.nvmrc`; the tests use Node's built-in TypeScript type stripping).

```sh
npm ci              # also copies the MapLibre worker into public/
npm run dev         # http://localhost:3000
npm test            # all tests
TZ=UTC npm test     # the same in UTC, as CI does
npx tsc --noEmit    # type check
```

Environment variables, all optional:

| Variable | Effect |
|---|---|
| `DB_CLIENT_ID`, `DB_API_KEY` | DB API Marketplace keys for FaSta's live elevator status. Without them, elevators come from OpenStreetMap alone. |
| `NEXT_PUBLIC_MOCK_API=1` | Fake data for UI work, with no calls to Transitous. |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (or `…_PUBLISHABLE_KEY`), `SUPABASE_SERVICE_ROLE_KEY` (or `SUPABASE_SECRET_KEY`) | The optional account and sync, the rows for the ticket push, "Report a problem" and the usage counts. Run the migrations in `supabase/migrations/` in order. Without them, the sync group, the notification toggle, the report link and the usage switch stay hidden. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `CRON_SECRET` | The bike ticket push and its daily job (`vercel.json` crons). |
| `NEXT_PUBLIC_SYNC_MOCK=1`, `SYNC_MOCK=1` | In `next dev` only: stand-ins for sign-in, sync, push, reports and counts (the code is 123456), with no Supabase. |

GPS (trip mode) needs HTTPS, so test it on a deployment rather than on `localhost` from a phone. `vercel.json` runs the API routes in Frankfurt (`fra1`), close to Transitous and to Berlin.

## Project structure

```
app/                 Next.js pages and API routes (app/api/*/route.ts)
components/          Planner, route cards, trip screen, map, sheets
lib/                 Shared logic: trip, elevators, boarding, turns, profiles, fare zones, history, CSV
lib/server/          One module per outside service: cache, timeout, daily limit; sync and push
lib/server/data/     Prebuilt OpenStreetMap and VBB data
scripts/             Data builds (run by hand)
public/              The S-Bahn and U-Bahn network, emoji list, MapLibre worker, the service worker (sw.js)
supabase/migrations/ The tables and SQL functions for sync, the ticket push, reports and counts
tests/               node:test suites, harnesses and trimmed real fixtures
docs/                decisions.md, architecture.md, images/
```

## Roadmap

Next versions (from [docs/decisions.md §10](docs/decisions.md#10-roadmap)):

- **v0.6 → v1.0:** polish. Installable on the phone (PWA), an optional encrypted account and the bike ticket push came in v0.6.0; BVG notices in v0.7.0 and the replacement bus in v0.7.1; "Report a problem" and the usage counts in v0.8.0; the first part of the polish (the replacement bus before boarding, a trip banner that stays within reach, clearer words on what is shared and kept) in v0.9.0; the second (readable line badges, full tap areas and arrow keys, search results said once, the bike ticket and sign-in steps that keep focus) in v0.9.1.
- **v1.0 acceptance test:** on three real commutes, predicted and actual times stay within ±5 minutes.
- **After v1.0:**
  - live elevator status for the U-Bahn (data pending);
  - multi-stop trips;
  - how full each train carriage is;
  - elevation profiles;
  - "learn my speed";
  - reports from riders;
  - e-scooters and other vehicles;
  - other regions and languages.

The full history is in [CHANGELOG.md](CHANGELOG.md).

## Licence

Copyright (c) 2026 Duarte Cezar. All rights reserved. The source is published for viewing only; no permission is granted to use, copy, modify or distribute it. See [LICENSE](LICENSE). Third-party data keeps its own licence, as listed above.
