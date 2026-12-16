# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

A mobile web app, made for a phone (checked in WebKit at an iPhone's 440 px width and then on a real iPhone). Saved to the home screen by name; an installable PWA is planned before v1.0. Native apps come only after v1.0, if ever.

## Users

**Primary:** people in Berlin–Brandenburg who take their own bike on the train, starting with the owner, who commutes by e-bike (Pedelec) and S-Bahn. They want one door-to-door trip, ride → train → ride, with the bike on every leg.

Two situations carry equal weight:

- **Planning:** at home or standing still, choosing between Fastest, Least cycling and Most cycling, a departure time, saved places and settings.
- **On the move (trip mode):** the phone in a hand or on the handlebar, outdoors, often in a hurry, in sun or rain, with gloves; at a platform waiting for a train; on a train counting stops.

**Secondary:** recruiters and interviewers who open velobahn.app or the public repository (github.com/duartecezar/velobahn, the owner's job portfolio). They see the app as riders use it; there is no separate showcase layer for them.

## Product Purpose

Velobahn plans door-to-door routes for a rider who keeps their own bike the whole way: only transit that carries bikes (S-Bahn, U-Bahn, regional trains, trams), a working elevator at each station, the bike ticket each route needs, and a trip mode that follows the rider through riding, waiting, the train and getting off.

It exists because mainstream apps offer a bike route or a transit route, not one trip with your own bike on every leg; S-Bahn Berlin forbids bikes on escalators; the bike needs its own ticket (the Deutschlandticket doesn't cover it); and a missed train has to be noticed without GPS in the station.

**Success:** the owner and other riders use it for real commutes. The v1.0 acceptance test: on three real commutes, predicted and actual times stay within ±5 minutes.

## Positioning

The only planner that treats your own bike as part of every leg, ride → train → ride, with:

- elevators as a first-class filter (Required, Preferred, Doesn't matter), live status from DB FaSta, and each bike leg ending at the street elevator to the train's platform;
- where to board each S-Bahn and U-Bahn train so you get off next to the elevator, from platform geometry;
- the bike ticket per route (zone AB, a zone C extension, or beyond);
- missed and earlier trains noticed from the timetable and live times, with the trip rolling on to the next train.

## Operating Context

- Berlin streets, cycle tracks and cobblestones; S-Bahn and U-Bahn stations with elevators, platforms and no GPS underground; trains with limited bike space.
- Daily commutes between saved places (Home, Work, School, Gym and the rider's own), and occasional one-off trips.
- Data from Transitous (MOTIS), BRouter, BVG live departures, DB FaSta, Open-Meteo and prebuilt OpenStreetMap and VBB data, all behind the app's own API routes.
- History and a CSV export of trips, used to claim the bike as a work expense.
- Real rides feed the next version: the owner rides, reports, and each report becomes a fix (docs/decisions.md §14, §15).

## Capabilities and Constraints

- **Planning:** bike → train → bike routes and Bike only; leave now, leave at, arrive by; three profiles side by side, each card saying only what differs from Fastest; cobblestones per route with a "Fewer cobblestones" option; platforms (amber when moved); station departures; train-leg stops; saved places with emoji and lists, Google Maps list import; weather.
- **Trip mode:** a turn banner (junction drawing, distance, street, "Then"); a banner per moment (riding, waiting with platform and where to board, on the train with stops left, get off); spoken get-off alerts; missed, earlier and cancelled trains; automatic re-route off the route; pause; survives the page being closed; screen kept on.
- **Settings:** bike or e-bike and average speed, trains to leave out, elevator mode, bike ticket, spoken alerts, moving data from the old address.
- **History:** trips with a drawing of the way, weekly and monthly km by bike and train, time saved, CSV export.
- **No accounts:** everything stays on the device in localStorage. No cookies; analytics, when added, are cookieless and aggregated and never include addresses or coordinates.
- **Cost:** €0/month in Phase 1 (Vercel free plan, free public services within their fair-use limits). Any optional data source may fail and the route still comes back without that extra.
- **Area:** the VBB area (Berlin and Brandenburg) only.
- **Language:** English only for now; German, Spanish and Portuguese later, if the app goes public more widely.
- **Vehicles:** normal bike and e-bike (Pedelec). No S-Pedelec, cargo bike or e-scooter yet.
- **Terms in the UI:** Fastest, Least cycling, Most cycling; Bike only; trip mode; Required, Preferred, Doesn't matter; "Board at the front / in the middle / at the back"; "Get off at the next station, …" and "Get off now, …"; New route.
- **Open:** U-Bahn live elevator status (no public BVG data yet); disruption notices, PWA install, analytics and "Report a problem" are planned for v0.6 to v1.0.

## Brand Commitments

- **Name:** Velobahn (chosen by the owner on 2026-11-30). Live at velobahn.app; the first address, bike-project-lovat.vercel.app, stays up. Storage keys keep `bike-project`.
- **Voice:** plain, short English that says what to do and where ("Board at the back", "Train in 2 min", "⚠️ Stairs at …"). Say only what differs or what matters now; no marketing tone, no filler.
- **Credits:** the footer credits Transitous, BRouter, OpenStreetMap, OpenFreeMap/OpenMapTiles, Open-Meteo and DB InfraGO, as their terms require.

## Evidence on Hand

- Screenshots and demo: `docs/images/` (hero, waiting, get-off, elevator out of service, settings, history) and `docs/media/` (demo.mp4, demo.webp, social-preview.png).
- Real-ride feedback and the changes made for it: docs/decisions.md §10, §14, §15; per-version notes in CHANGELOG.md.
- The decision log with reasons and checked sources: docs/decisions.md. Architecture: docs/architecture.md.
- Absent, never to invent: user counts, testimonials, ratings, press, measured accuracy figures (the ±5 minute test has not been run yet), or prices for tickets.

## Product Principles

1. **Your own bike on every leg.** Never suggest a step that makes no sense with a bike: no escalators, no buses that refuse bikes, no taxis.
2. **Glanceable when it matters.** On the move, the next action reads at a glance and is reachable with one hand; detail waits for planning.
3. **Honest about uncertainty.** Say nothing rather than guess (where to board, elevator status); show the best route with a warning rather than no route.
4. **Private by default.** No account, nothing leaves the phone that does not have to, no personal data in the repository.
5. **Shaped by real rides.** Each change answers something that happened on a real trip.

## Accessibility & Inclusion

- **Target:** WCAG 2.2 AA (owner, 2026-12-16): contrast, touch target size and screen-reader support.
- **Outdoor use:** readable in bright sun and usable with gloves or one hand while riding or standing on a platform.
- Light and dark mode follow the phone's setting.
- Step-free routes are central: elevator modes, live elevator status and "⚠️ Stairs at …" warnings. Spoken alerts on the train, with a setting to turn them off.
