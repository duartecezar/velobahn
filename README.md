# Velobahn

> Velobahn (named on 2026-11-30; the repository keeps `bike-project`). A route planner for Berlin–Brandenburg that takes your own bike with you the whole way (ride → train → ride). Scope, stack and goals were defined in a structured design interview: see [`docs/decisions.md`](docs/decisions.md).

## Status

v0.1 (2026-10-29): address search, Home/Work, leave now / leave at / arrive by, and bike → train → bike routes from Transitous drawn on a map.
v0.2 (2026-10-31): "Start trip" follows you on the map with GPS, with turn-by-turn prompts on bike legs and boarding/get-off prompts on trains.
v0.2.1 (2026-11-02): fixes from the first rides: live arrival time, a smooth heading arrow, train detection at the platform, automatic re-routing, "Your location" as the start, Maps-style colours, 13.3 km/h.
v0.2.2 (2026-11-02): design pass after comparing with Google Maps and Apple Maps (exact line colours, map-on-top phone layout, Start in the route card).
v0.2.3 (2026-11-02): flat 2D map by default with a 3D button, every S-Bahn and U-Bahn line and station on the map, thinner route lines when zoomed out, the trip banner clear of the iPhone status bar, and a fix attempt for "Undo Typing".
v0.2.4 (2026-11-03): fixes the trip screen on iPhone (stretched map, banner and bar running off the screen).
v0.2.5 (2026-11-04): the train to take stands out from the other lines; the bike route is indigo, so it no longer looks like the S3.
v0.2.6 (2026-11-04): S-Bahn and U-Bahn lines and signs stay on the map until the towns around Berlin appear, with bigger signs and no road numbers.
v0.2.7 (2026-11-04): the S-Bahn and U-Bahn network follows Google Maps: thin lines first, small signs only when zoomed in.
v0.2.8 (2026-11-04): saved places. Home, Work and your own places are one tap away under the address fields, each with a name and an emoji icon that also shows on the map, grouped in simple lists and stored only in your browser.
v0.2.9 (2026-11-05): fixes after using saved places on a real iPhone: edit the address of any saved place, every emoji one tap away, lists that fold, map icons centred in their circle, and no more Home → Work buttons.
v0.2.10 (2026-11-05): swipe left to delete a saved place, a clear smiley button for the full emoji list, and a list's icon now applies to every place in it.
v0.2.11 (2026-11-07): the trip ends by itself on arrival, a countdown to the next step in the trip banner, and the screen stays on while riding and while planning.
v0.2.12 (2026-11-07): Find route always answers, one tap on a saved place sets the destination, and the map shows only your own line while riding.
v0.2.13 (2026-11-07): swipe right to copy the address of a saved place, and a question before a list's new icon replaces the icons of its places.
v0.2.14 (2026-11-08): the trip banner changes with each moment of the trip: green while riding, blue while waiting for the train, dark on the train with the stops left, and orange when it is time to get off.
v0.2.15 (2026-11-08): on the train, stops and minutes come from where the train really is, swipe right on a saved place shows a Copy button, a blue dot shows where you are on the planner map, and a station as destination keeps its short name.
v0.2.16 (2026-11-08): legs in a route card open with a tap: a bike leg shows itself on the map, a train leg lists its stops and the next departures of the same line, cancelled ones struck through. A small weather chip on the map shows the temperature and the chance of rain or snow.
v0.2.17 (2026-11-08): the weather now goes through our own server, so Open-Meteo never sees the phone, and after a trip the map opens around where the rider is.
v0.2.18 (2026-11-18): a trip survives the phone closing the app in the background, train lines are drawn once instead of two or three times side by side, no new route is fetched while you are on the train, and a train that has already left is called missed.
v0.2.19 (2026-11-18): swipe right copies a saved place's address again, the weather shows from the moment the app opens, station names show on hover or tap, and during a trip the train's stops are drawn with their names.
v0.2.20 (2026-11-18): School and Gym can be switched on as fixed places next to Home and Work.
v0.2.21 (2026-11-18): import a shared Google Maps list by pasting its link, into a new list or an existing one, with a preview before saving.
v0.2.22 (2026-11-18): a history of the trips ridden, with this week's and this month's km by bike and by train and the time saved, kept only on the device; Next.js 16.4.6.
v0.2.23 (2026-11-18): cancelled trains are struck through and can't be started, and the BVG's own boards are checked on Start and near each station, with a red warning and New route if the train is cancelled.
v0.2.24 (2026-11-18): route cards say how much of a route is on cobblestones and mark an option about as fast with fewer of them, and warn when a bike leg rides a long way round a station.
v0.2.25 (2026-11-19): a list link pasted with Google's Share text imports, Work can be switched off like School and Gym, the S and U signs are centred, and a station's card has Route here.
v0.2.26 (2026-11-19): Bike only, for the whole way by bike without trains, and one more option round the cobblestones, by BRouter, when a bike leg has a lot of them.
v0.3.11 (2026-11-23): History exports a CSV of a period's trips, all or work trips only, made on the phone; each trip can be marked as a work trip.
v0.3.12 (2026-11-23): code cleanup: shared request handling, daily counters and sheets; fixes for cancelled requests, malformed list links and blocked preference storage, with stored data and service limits unchanged.
v0.3.13 (2026-11-28): trip mode spots an earlier train boarded, finds a new route sooner and as often as needed, says how far off the route you are instead of a false arrival, and rides instead of a pointless short train hop.
v0.3.14 (2026-11-28): the weather chip shows what it feels like, with its emoji centred, and the next hours show it for each hour; a rain emoji always has its chance under it.
v0.3.15 (2026-11-28): waiting at the station, trip mode moves on to the next train to the same stop each time one leaves without you, and follows the one you take.
v0.3.16 (2026-11-28): review fixes for long platform waits, early boarding, cancelled-train matching, stable train detection, the boarded train’s get-off warning and arrival, and short-hop replacements found by Least cycling.
v0.3.17 (2026-11-28): once you are on a train, the red warning about a cancelled train and its New route button go away.
v0.3.18 (2026-11-29): a trip can be paused, with nothing counting until you resume, and the app asks "Taking a break?" when you stand still for a while or the trip runs long, instead of ever ending it by itself.
v0.3.19 (2026-11-29): the CSV export gives street addresses for From and To, with saved names in a new Notes column, and lets you mark a whole period's trips as work trips at once.
v0.3.20 (2026-11-29): a bike leg to an S-Bahn, U-Bahn or regional station ends at the street elevator to your train's platform, and one leaving a station starts at it, with 🛗 on the map, in the route card and in the trip banner.
v0.4.0 (2026-11-29): Settings: your bike (normal or e-bike) and its average speed, used for every route and time, and the types of train to leave out.
v0.4.1 (2026-11-29): your bike ticket in Settings (AB, ABC or none), and each route says once what it needs: a zone C extension, a fare check beyond ABC, or that a bike ticket is required.
v0.4.2 (2026-11-29): review fixes for pause/resume requests, restored paused trips, in-memory settings, stale or repeated Start taps, elevator turn instructions, and the CSV export’s shared address-lookup budget.
v0.4.3 (2026-11-29): a route card's other trains and next departures leave out the types of train you switched off, and trains taken while a trip is paused never count in History or the CSV.
v0.4.4 (2026-11-30): still in the station 3 min after your train left, the trip knows you missed it and rolls on to the next one; a paused trip ends when you walk to the destination; End away from the destination asks first; and the arrival shows "−2 min" in green or "+3 min" in red against the plan at Start.
v0.4.5 (2026-11-30): a turn banner like Apple Maps' (a drawn junction, the distance, the street to take, "Then" for the turn right after), no "turn left/right" where the route only moves onto the cycle track, U-turns across a street's two carriageways said, train lines without zigzags at the stops, a small elevator chip that gives way to station signs, and a steadier position arrow.
v0.5.0 (2026-11-30): Elevators in Settings (Required, Preferred, Doesn't matter; Required for an e-bike): routes through a station with stairs only are left out or moved down, with "⚠️ No elevator at …" or "⚠️ Stairs at …" on the card, a stairs chip on the map and a line at Start; from OpenStreetMap, live status to come.
v0.5.1 (2026-11-30): review fixes for delayed GPS observations, short turns and U-turn crossings, nearby corners and fork hints, train bends at stops, heading without speed, and elevator ranking across short hops and fallback trains; existing profile rules and limits preserved.
v0.5.2 (2026-11-30): live elevator status from DB FaSta at S-Bahn and regional stations: an elevator out of service counts as stairs in Required and Preferred, says "⚠️ Elevator out of service at …" on the card and at Start, shows crossed out on the map, and is checked again on the way (at boarding and every 5 min), with New route offered.
v0.5.3 (2026-11-30): the app is now called Velobahn; on a train it says "Get off at the next station, …" and "Get off now, …" (Settings: Spoken alerts, with a Test button).
v0.5.4 (2026-11-30): each S-Bahn and U-Bahn train says where to board it ("Platform 2 · Board at the front") so you get off next to the elevator, on the route card and while waiting.
v0.5.5 (2026-11-30): review of v0.5.2–v0.5.4: safe FaSta diagnostics, deterministic equipment matching, outage-aware transfers and boarding advice, accurate final-approach direction, speech cancellation on hide and End (a phrase cut off half said is said again on return within its minute), and cancellable elevator checks that continue through the get-off banner and refresh the map. Shared request timeout handling; regression tests pass in the default timezone and UTC. Speech history remains in memory, so a reload can repeat an alert; storage stays unchanged.

## Running locally

```sh
npm install        # also copies the MapLibre worker into public/
npm run dev        # http://localhost:3000
```

- `NEXT_PUBLIC_MOCK_API=1 npm run dev` serves fake data, so UI work makes no Transitous calls.
- Only the server talks to Transitous (`lib/server/transitous.ts`). It caches responses and stops at 200 `/plan` calls per day per server process, far below Transitous' 720/day "heavy use" line.

## Deploying (Vercel)

- Import the GitHub repository in Vercel; the Next.js defaults work as they are. Optional: `DB_CLIENT_ID` and `DB_API_KEY` (DB API Marketplace, FaSta) for live elevator status; without them the app uses OpenStreetMap's elevators alone. `GET /api/elevator-status` shows whether FaSta answers, never the keys.
- `vercel.json` sets the framework to Next.js (the project was first imported when `main` had no app, so Vercel did not detect it) and runs the API routes in Frankfurt (`fra1`), close to Transitous and to Berlin users.
- GPS (Start trip) only works over HTTPS, so test trip mode on the Vercel URL, not on `localhost` from a phone.
- The daily Transitous limits (`lib/server/transitous-limits.ts`) are counted per server instance, so they are a safety net, not an exact global cap.

## Repository layout

- `app/` - Next.js pages and the API routes `app/api/geocode` and `app/api/plan`.
- `components/` - the planner UI and the MapLibre map.
- `lib/contract.ts` - request/response types shared by the UI and the API routes.
- `lib/server/` - server-only Transitous client.
- `lib/server/data/no-cobbles-profile.ts` - BRouter's trekking profile (MIT License) with a cost for cobblestones, rebuilt with `scripts/build-brouter-profile.mjs`. Our server uploads it to brouter.de and asks BRouter for ways round cobbled streets.
- `lib/platform.ts` - the platform a train leaves from or arrives at, from Transitous or the BVG, and how it is written.
- `lib/profiles.ts` - the three route profiles (Fastest, Least cycling, Most cycling) and how each differs from Fastest.
- `tests/data/stoptimes-alexanderplatz.json` - one real Transitous departure board at a public station, trimmed to what the station card reads (data sources: https://transitous.org/sources/).
- `tests/data/plan-mauerpark-charlottenburg.json` - one real Transitous answer between two public places, trimmed to what the profile tests read (data sources: https://transitous.org/sources/).
- `lib/server/data/cobblestones.json` - the OpenStreetMap ids of Berlin's cobbled streets (© OpenStreetMap contributors, ODbL), rebuilt by hand with `scripts/build-cobblestones.mjs`.
- `.claude/skills/grilling/` - the `grilling` skill used to stress-test decisions before building.
- `docs/` - design decisions and project documentation (English).
  - `docs/decisions.md` - every design decision, its reasoning, sources and open risks.
  - `docs/outreach/` - local drafts of messages to data providers. Git-ignored, so not in the repository.
