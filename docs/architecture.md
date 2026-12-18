# Architecture

How Velobahn is put together: the parts, how a trip moves from state to state, where the data comes from, how each outside service is cached and limited, what happens when one fails, the optional account and sync, the installable app and its notifications, and how it is tested. The reasons behind each choice are in [decisions.md](decisions.md).

## Components

```mermaid
flowchart LR
  subgraph Phone["Browser (phone)"]
    UI["Next.js + React<br/>Planner, TripPanel, sheets"]
    Map["MapLibre GL<br/>OpenFreeMap tiles"]
    Store[("localStorage<br/>settings, saved places,<br/>history, the trip in progress")]
    Speech["Web Speech API<br/>spoken get-off alerts"]
  end

  subgraph Server["Our server (Next.js API routes on Vercel, fra1)"]
    API["app/api/*<br/>validation, typed errors"]
    Lib["lib/server/*<br/>cache + daily limit per service"]
    Data[("Prebuilt JSON<br/>elevators, cobblestones,<br/>fare zones, BRouter profile")]
  end

  subgraph Outside["Outside services"]
    T["Transitous (MOTIS)<br/>routes, geocoding, departures"]
    B["BRouter<br/>bike routes"]
    BVG["BVG REST<br/>live departures, platforms"]
    F["DB FaSta<br/>elevator status"]
    W["Open-Meteo<br/>weather"]
    G["Google Maps<br/>shared lists (import)"]
    S["Supabase (Frankfurt)<br/>sign-in, locked copies,<br/>push rows (optional)"]
    P["Push services<br/>Apple, Google, Mozilla"]
  end

  Build["scripts/build-*.mjs<br/>(run by hand)"] -- Overpass / open datasets --> Data
  UI --> API
  Map --> UI
  UI <--> Store
  UI --> Speech
  API --> Lib
  Lib --> Data
  Lib --> T & B & BVG & F & W & G & S & P
  UI -- sign-in code --> S
```

- **Browser** (`app/`, `components/`): the planner, the route cards and the trip screen. All personal data stays here, in `localStorage`: settings, saved places, trip history and the trip in progress, so a trip survives the phone closing the page in the background. No account is needed; an optional one (v0.6.0) keeps a locked copy in step across phones (below), and the phone's storage stays the app's data. Storage belongs to one address, so moving from the first address to velobahn.app goes by a code copied and pasted on the phone (below).
- **API routes** (`app/api/*/route.ts`): thin handlers that validate the query and call `lib/server/`. They return typed JSON (`lib/contract.ts`) or `{ error: { code, message } }` with an HTTP status.
- **Server libraries** (`lib/server/`): one module per outside service, each with its own timeout, in-memory cache and daily limit. The phone never calls an outside service directly, apart from the map tiles. Open-Meteo, for example, never sees the phone's address.
- **Shared logic** (`lib/`): pure TypeScript used by both sides and by the tests, such as the trip logic (`trip.ts`, `trip-trains.ts`), elevator modes, boarding position, turn instructions, fare zones and CSV export.
- **Prebuilt data** (`lib/server/data/`, `public/`): OpenStreetMap and VBB data turned into small JSON files by scripts, so the app never queries Overpass at run time.

| Route | Service | What for |
|---|---|---|
| `/api/plan` | Transitous `/plan` (+ elevators, fare zones, cobblestones, dirt tracks, boarding) | Route search |
| `/api/geocode`, `/api/reverse-geocode` | Transitous geocoder | Address search; street addresses for the CSV export |
| `/api/departures` | Transitous `/stoptimes` | A station's next trains; a leg's later departures |
| `/api/compare` | Transitous `/plan` without a bike | "Time saved" in the history |
| `/api/bike-route`, `/api/elevator-route` | BRouter | A way round cobblestones or dirt tracks; the last piece of a bike leg to the station's elevator |
| `/api/train-status`, `/api/other-trains` | BVG | Is our train cancelled or moved; other trains to the same stop |
| `/api/elevator-status` | DB FaSta | Elevators out of service on the stations ahead |
| `/api/weather` | Open-Meteo | The weather chip |
| `/api/import-list` | Google Maps | Import a shared list into saved places |
| `/api/sync`, `/api/sync/account` | Supabase | The locked copy: fetch and put; delete the account |
| `/api/push` | Supabase | The bike ticket push: the public key, save or delete this phone's row |
| `/api/cron/ticket-push` | Supabase, push services | Vercel Cron, daily at 07:00 UTC: send the ticket reminders |

## A route search

```mermaid
sequenceDiagram
  participant P as Phone
  participant A as /api/plan
  participant T as Transitous
  participant F as DB FaSta
  P->>A: from, to, time, speed, trains to avoid
  par
    A->>T: /plan (bike on board, bike legs up to 30 min)
    A->>T: /plan for Least cycling (bike legs up to 5 min)
  and
    A->>F: elevator states (cached 5 min)
  end
  Note over A: no train found? one more /plan without the bike flag
  A->>A: cobbled metres, fare zone, the elevator for each bike leg,<br/>stairs-only stations, where to board
  A-->>P: itineraries + Least cycling
  P->>P: rank into Fastest / Least / Most cycling,<br/>filter by the elevator setting
```

## Trip mode

The trip screen (`components/TripPanel.tsx`) turns each GPS fix and the clock into one *moment* (`tripMoment` in `lib/trip.ts`), which drives the banner, the countdown and the spoken alerts. GPS is often missing or coarse in stations and on trains, so a train leg follows the timetable and the BVG's live times, and a fix only moves the rider on when it is precise enough.

```mermaid
stateDiagram-v2
  [*] --> Riding: Start
  Riding --> Waiting: at the boarding station<br/>(150 m of the stop, or 40 m of its elevator)
  Waiting --> OnTrain: moved off along the line,<br/>or the timetable says it left
  Waiting --> Missed: still in the station 3 min<br/>after the train really left
  Missed --> Waiting: the next train to the same stop
  OnTrain --> GetOff: a precise fix past the stop before yours<br/>("Get off at the next station")
  OnTrain --> Riding: 500 m past your station, or 300 m off the line<br/>→ new route from the next station
  GetOff --> Riding: off the train, next bike leg
  GetOff --> Waiting: change of trains
  Riding --> Riding: 60 m off the route for 15 s<br/>→ new route (30 s apart)
  Riding --> Arrived: within 30 m of the destination for 5 s
  Riding --> Paused: Pause, or "Taking a break?"
  Waiting --> Paused
  OnTrain --> Paused
  Paused --> Riding: Resume
  Paused --> Arrived: paused at the destination for 10 s
  Arrived --> [*]: saved to History
```

- **Missed train** (`lib/trip-trains.ts`, `missedInStation`): a usable fix (200 m or better), taken at least 2 min after the train left by the BVG's live time, still in the boarding station 3 min after it left. The trip then rolls on to the next train to the same stop. An earlier train to the same stop, once boarded, replaces the planned one.
- **Pause** (`lib/trip-pause.ts`): nothing counts while paused, neither distance nor time nor trains. The trip asks "Taking a break?" when the rider stands still for a while; it never ends a trip by itself, except on arrival.
- **On the way**: the BVG board is checked on Start and near each station for a cancelled train. In the Required and Preferred elevator modes, the stations ahead are checked against FaSta at boarding and every 5 minutes. A problem shows a banner and "New route"; the app never re-routes by itself.
- **Getting off** (`lib/trip.ts`, `gpsOf`): only a *firm* fix, under 20 s old and within 100 m, says get off or counts the stops left; the timetable alone never does, since a later train than planned would be told the wrong stop. Without one, the banner shows the station and the arrival time and nothing is said. A firm fix at train speed 500 m past the station to get off at (`stayedOn`), or 300 m off the train's line (`onAnotherTrain`), asks once per train for a new route from the next S-Bahn or U-Bahn station ahead (`lib/stayed-on.ts`, from the stations the map draws), for when the train gets there.
- **Spoken alerts** (`lib/spoken-alerts.ts`): "Get off at the next station, X." and "Get off now, X.", once per ride. Nothing is said while paused or hidden, and a phrase more than 60 s late is dropped.
- **Screen readers** (`lib/trip-announce.ts`): the banner changes with every fix, so it is not a live region. A hidden one says a sentence when the instruction changes ("Turn right onto X.", "Take the S7 towards Y. Platform 3. Board at the back.", "Trip paused."), keyed by the route, leg, step and phase or by the ride and its moment, never by the distance. A cancelled train has its own alert. It works with Spoken alerts off.
- **The position arrow** (`lib/rider-position.ts`): it snaps to the route with hysteresis and ignores moves smaller than the fix's accuracy while slow. A light smoothing and a steadier heading keep it from trembling.

## Data builds

The app reads these files and never calls Overpass or the source datasets itself. Each script says how to run it in its header; all of them can reuse a saved response.

| File | Script | Source | Refresh |
|---|---|---|---|
| `lib/server/data/elevators.json` | `scripts/build-elevators.mjs` | OpenStreetMap via Overpass: station elevators, their levels and the platforms they serve, with platform outlines | When stations change; one Overpass request |
| `lib/server/data/cobblestones.json` | `scripts/build-cobblestones.mjs` | OpenStreetMap via Overpass: ids of cobbled ways a bike may use | Now and then |
| `lib/server/data/rough-ways.json` | `scripts/build-rough-ways.mjs` | OpenStreetMap via Overpass: ids of unpaved tracks and paths bikes aren't meant to use (`lib/rough-ways.ts`) | Now and then |
| `lib/server/data/fare-zones.json` | `scripts/build-fare-zones.mjs` | `vbb-stations` and `vbb-fare-zones` (ISC, from the VBB's GTFS) | When the VBB adds stations |
| `lib/server/data/no-cobbles-profile.ts` | `scripts/build-brouter-profile.mjs` | BRouter's trekking profile (MIT, kept as `scripts/trekking.brf`) with cobblestones made costly and unpaved tracks costlier | When the profile changes |
| `public/transit-berlin.json` | `scripts/build-transit-network.mjs` | OpenStreetMap via Overpass: S-Bahn and U-Bahn lines and stations | When the network changes |
| `public/emoji.json` | `scripts/build-emoji.mjs` | Unicode `emoji-test.txt` | On a new emoji version |

```sh
node scripts/build-elevators.mjs              # one Overpass request
node scripts/build-elevators.mjs saved.json   # or reuse a saved response
```

## Caches and daily limits

All free services, all used politely: every call goes through our server with a User-Agent and contact details, a cache and a daily limit counted per UTC day (`lib/daily-limit.ts`). Counters and caches live in memory per server instance, so the limits are a safety net, not an exact global cap.

| Service | Cache | Daily limit | Timeout |
|---|---|---|---|
| Transitous `/plan` | 5 min | 300 main + 200 Least cycling + 40 without the bike flag + 30 for "time saved" | 30 s |
| Transitous `/stoptimes` | 60 s | 150 (only when a person taps) | 30 s |
| Transitous geocoding | 24 h | 1,000 | 30 s |
| BRouter | 1 h per route, 24 h per elevator piece, 6 h per uploaded profile | 150 + 100 for elevator pieces | 4 s |
| BVG | 24 h per stop id, 60 s per board, 2 min per platform or train list | 300 checks + 200 platforms + 200 train lists | 1.8 s (9 s for train lists) |
| DB FaSta | 5 min for the whole area, one minute of rest after a failure | 400 | 4 s |
| Open-Meteo | 30 min per rounded cell | 1,000 | 10 s |
| Google Maps list import | none, always started by a tap | 50 | 10 s |
| Sync (`/api/sync`) | none | 1,000 fetches + 300 puts per account, counted in Postgres (a hard limit) | 20 s on the phone |
| Push rows (`/api/push`) | none | 30 writes per IP, in memory, so no IP is stored | — |

Transitous counts more than 720 `/plan` calls a day as heavy use. Our route and timetable limits add up to exactly 720 (`lib/server/transitous-limits.ts`).

## Errors and fallbacks

The rule is that a missing extra never blocks a route. Only the main route search can fail visibly.

- **Main search**: if it fails or hits its limit, the API returns a typed error (`rate_limited` 429, `upstream_error` 502, `upstream_timeout` 504) and the planner says so.
- **Optional data**: each piece fails on its own and leaves the route as it would be without it.
  - Least cycling: that profile is left out.
  - FaSta: OpenStreetMap's elevator data alone.
  - BVG: the timetable and Transitous's platforms.
  - BRouter: no option round cobblestones or dirt tracks, and the bike leg ends where Transitous ends it.
  - Weather: no chip.
- **Client side**: every optional request has its own deadline (4–12 s, `lib/api-client.ts`) and an `AbortSignal` tied to the view. Pause, End and closing a card cancel what is in flight, and a late answer is ignored.
- **Secrets**: the FaSta keys, Supabase's service key, the VAPID private key and the cron secret are server-only environment variables and are never logged. Without Supabase's variables, `/api/sync` and `/api/push` answer 503 and Settings hides the sync group and the notification toggle: the app is the phone-only app it was before v0.6.0. `GET /api/elevator-status` shows whether FaSta answers and why the last call failed, using fixed labels only.
- **Storage**: stored shapes are versioned (`bike-project:saved-places:v3`, `…:history:v1`) and parsed defensively. Blocked storage never breaks the app: it uses the defaults, or keeps a choice in memory until the page closes.
- **Moving address** (`lib/move-data.ts`, `components/MoveData.tsx`): each address has its own `localStorage`, and an iPhone's home-screen app has its own again. On the first address, Settings copies one code: the stored keys (settings, saved places, history, the small map and planner choices) as compact JSON with a version field, deflated and in base64. On velobahn.app, Settings reads it back with the same parsers as the app's own storage, shows what it holds, and adds it: trips by id, saved places by id or by name within 30 m, and settings only where the new address still has the defaults. A key of the wrong type makes the whole code invalid, and nothing is written. The code goes by the clipboard only, never in a URL or to a server; the trip in progress and the weather cache stay behind.

## Account and sync

Optional, since v0.6.0 (`lib/sync*.ts`, `lib/server/sync.ts`, `components/SyncSettings.tsx`). The phone's own storage stays the app's data; sync keeps one locked copy per account in step with it.

```mermaid
sequenceDiagram
  participant Phone
  participant API as /api/sync
  participant DB as Supabase (Frankfurt)
  Phone->>DB: email → 6-digit code → session (Supabase Auth)
  Phone->>API: GET (bearer token)
  API->>DB: the account's row (version, IV, locked bytes)
  API-->>Phone: the locked copy
  Note over Phone: unlock, merge with this phone, write here what changed
  Phone->>API: PUT locked copy, ifVersion
  API->>DB: store if the version still matches
  API-->>Phone: new version, or 409 → fetch, merge, put again
```

- **The lock** (`lib/sync-crypto.ts`): the first phone makes a random sync key, 28 characters of Crockford base32 (140 bits), shown once to keep. The data is locked with AES-256-GCM under a key from HKDF-SHA-256 over the sync key and the account's id, with a fresh 12-byte IV each time, all through WebCrypto. The server stores only the IV and the locked bytes, so it can't read them. Another phone types the key once; a wrong key is caught by the lock and changes nothing.
- **The account** is the one the sign-in service says the token belongs to, never one named in the request. Rows are behind row-level security with no policies; only the server's service role reaches them, through SQL functions that also count the daily limits.
- **When a round runs** (`lib/sync-client.ts`): on opening the app, back in the foreground after 5 min, 10 s after a change, right after a trip and on "Sync now"; never during a trip, and one at a time. Sign out tries one last round when online, for at most 5 s. Any trouble pauses sync and says why; the phone goes on with its own data.
- **What syncs** (`lib/sync-merge.ts`): the backup's own format (`lib/move-data.ts`) without the backup dates and without the planner's and the map's choices, which stay each phone's own.
- **Merge rules:**
  - trips by id, a trip on both phones kept once, with anything found on either (addresses) kept;
  - saved places, lists and fixed places by id, the last change winning;
  - on a tie, and for order, the synced copy wins, so two phones agree after one round;
  - a deletion is a tombstone (`place:<id>`, `list:<id>`, `trip:<id>` and when). It beats any record changed before it and is kept 90 days, so a phone away longer may bring a deleted item back.
- **Tombstones** live under their own key, `bike-project:sync-tombstones:v1`, with the account they belong to. They outlive sign out, so a deletion made just before is still sent at the next sign-in to the same account. Sync's own state is `bike-project:sync:v1`.
- **Limitation: the settings sync as one object.** The settings changed last on either phone win as a whole (`settingsUpdatedAt`). Changing the bike speed on one phone and the ticket on another, between two rounds, keeps only the later phone's settings. Field-by-field merging would need a time per field; it is not worth it for settings that change rarely.

## Installable app

Since v0.6.0. `app/manifest.ts` serves `/manifest.webmanifest`: Velobahn, `id`, `start_url` and `scope` "/", standalone, the dark background as theme and background colour. The iPhone's Home Screen name comes from `apple-mobile-web-app-title`, unchanged, so an existing Home Screen icon keeps its storage. The icons (192, 512 and a maskable 512 in `public/icons/`, `app/apple-icon.png` at 180, `app/icon.svg` and `app/favicon.ico`) are rendered, opaque, from the SVG sources in `.impeccable/design-decisions/2026-12-18-app-icon/` by `scripts/build-icons.mjs`.

The service worker (`public/sw.js`) is registered in production builds only (`lib/pwa.ts`). Its routing rules (`routeOf`):

| Request | Rule |
|---|---|
| A page (navigation) | Network first; the cached copy, or the cached "/", only when the network fails |
| `/_next/static/*` (hashed build files) | Cache first, at most 200 files, the oldest out first |
| Other same-origin files (map worker, train lines, emoji list) | Network first, the cache when offline |
| `/api/*`, `/sw.js`, other `/_next/*`, anything cross-origin (map tiles, routing, weather), anything not GET, Range requests | Never touched: straight to the network |

- **Install:** caches "/" and the build files that page names, so the app opens offline after one visit. Offline, the app shows its own offline behaviour; requests to `/api/*` fail as they would without a worker.
- **Updates:** cache names carry a version; activate deletes the old ones. There is no `skipWaiting` and the worker never reloads a page: a new version waits until every window has closed, and pages are network first anyway, so it arrives on the next load. A running trip is never interrupted.
- `/sw.js` is served with `no-store` and its own Content-Security-Policy (`next.config.ts`).
- **Install hint:** on an iPhone or iPad in Safari, and not opened from the Home Screen, Settings says how to add Velobahn there, and that the Home Screen app keeps its own data.

## Bike ticket push

Since v0.6.0 (`lib/ticket-push.ts`, `components/TicketPush.tsx`, `lib/server/push.ts`). No account is needed.

1. In Settings → My bike ticket, with an end date set, the rider turns on "Notify me the day before and on the last day". Permission is asked only on that tap. On an iPhone, only the Home Screen app can get notifications, so in Safari the toggle stays off and says so.
2. The phone subscribes through its service worker with our VAPID public key (`GET /api/push`) and sends `PUT /api/push`: the endpoint, its two keys and the end date. It keeps the same under `bike-project:ticket-push:v1`.
3. The phone follows the ticket: a renewed or edited end date (here or by sync) sends a new `PUT`; the toggle off, the ticket set to None or its dates cleared send `DELETE`. It reads the ticket from storage, because the planner's state starts without one.
4. Vercel Cron calls `/api/cron/ticket-push` daily at 07:00 UTC with `Authorization: Bearer $CRON_SECRET`. With Berlin dates, it deletes rows more than a day past their end, then claims the rows ending today or tomorrow in one `UPDATE` that sets `last_sent_on`, so a second run that day finds none. It sends each one through `web-push`; a 404 or 410 deletes the row.
5. A tap on the notification opens `/?settings=ticket`. With the app already open, the worker focuses it and sends it a message, and Settings opens at My bike ticket without a reload.

- **What the server keeps** (`push_subscriptions`): endpoint, p256dh, auth, ticket end, when last sent, created and updated. No user, no IP.
- **Checks:** endpoints must be https on a known push service (Apple, Google, Mozilla, Microsoft), so the server can't be made to call any other address; key lengths and the date (yesterday to 400 days ahead) are checked; 30 writes per IP a day.

## Testing

- **Runner**: Node's own `node:test` with `--experimental-strip-types`, so TypeScript runs with no build step and no test framework dependency (`npm test`).
- **What is covered**:
  - routing profiles and ranking;
  - elevator modes, FaSta matching and boarding position;
  - turn instructions;
  - every trip-mode path: missed trains, pauses, arrival and spoken alerts;
  - server limits and caches;
  - the CSV export and history;
  - saved places and the Google list import;
  - the transfer code: encoding, reading, merging, duplicates, broken and empty codes;
  - sync: the lock, the merge rules, tombstones, rounds and conflicts, sign out, and the routes and their limits;
  - the manifest, the service worker's routing (the real `sw.js` in a sandbox), and the ticket push: Berlin dates across clock changes and month ends, the once-a-day guard, cleanup and the toggle's states.
- **Component tests** (`tests/component-harness.ts`): React components run with explicit renders and stubbed browser APIs, so the trip screen can be driven fix by fix with mocked timers. `tests/trip-screen.ts` is the trip screen's harness.
- **Fixtures**: real answers from Transitous, the BVG and Open-Meteo at public stations, trimmed to what the tests read (`tests/data/`). Elsewhere the geometry is made up.
- **Time zones**: the suite runs twice, in the machine's zone and with `TZ=UTC`, because the app shows Berlin time while servers run in UTC.
- **In a real browser**: changes to the trip screen are also checked in WebKit (Safari's engine) at an iPhone's 440 px width before merging. That is how WebKit's microsecond `position.timestamp` was found.
- **CI** (`.github/workflows/ci.yml`): on every pull request and every push to `main`, it runs `npm ci`, `tsc --noEmit`, `npm test` and `TZ=UTC npm test`.
