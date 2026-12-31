# Design decisions

> **Project:** Velobahn (named by the owner on 2026-11-30; until then "Bike Project", a working title). The repository is `velobahn` since 2026-12-01, and the app lives at velobahn.app since 2026-12-03 (v0.5.8); the Vercel project, the first address (bike-project-lovat.vercel.app, still served) and the storage keys keep `bike-project`.
> **Status:** Design interview finished and confirmed by the owner on 2026-10-28. v0.1 built on 2026-10-29. Updated on 2026-10-30 after the owner's first real use (§14) on 2026-11-02 after the first rides with trip mode (§15), on 2026-11-04 with the updated roadmap (§10), and on 2026-11-07 with the feedback from real rides (§10).
> **Owner:** Duarte Cezar
> **Language:** English, as the repository convention says. The interview itself was held in Portuguese.

## At a glance

Velobahn plans door-to-door trips in Berlin–Brandenburg for people who take their own bike on the train: ride → train → ride. This log records why it is built the way it is:

- **Product** (§4): bike-friendly transit only, three profiles side by side (Fastest, Least cycling, Most cycling), elevators as a first-class filter, bike-ticket warnings, no account needed (an optional, end-to-end encrypted one since v0.6.0).
- **Technology** (§5): TypeScript and Next.js on Vercel's free plan; routes from Transitous (a public MOTIS instance); OpenStreetMap data built offline into JSON; live elevator status from DB FaSta; every outside service behind our own API routes with caches and daily limits.
- **Roadmap** (§10): one row per version from v0.1 (2026-10-29) to today, each with what changed and why; next steps in §10 ("After v1.0") and §11.
- **Evidence** (§14, §15): what real rides showed, and what was changed because of them.

## Contents

- [How to read this document](#how-to-read-this-document)
- [1. Summary](#1-summary) · [2. The problem](#2-the-problem) · [3. Goals and non-goals](#3-goals-and-non-goals)
- [4. Product decisions](#4-product-decisions) · [5. Technical decisions](#5-technical-decisions) · [6. Code, licence and phases](#6-code-licence-and-phases)
- [7. Transit rules reference](#7-transit-rules-reference-as-of-2026-10-28) · [8. Risks and open questions](#8-risks-and-open-questions) · [9. Elevator data outreach (U-Bahn)](#9-elevator-data-outreach-u-bahn)
- [10. Roadmap](#10-roadmap) · [11. Next actions](#11-next-actions) · [12. Decision history](#12-decision-history) · [13. Interview trace](#13-interview-trace)
- [14. First real use](#14-first-real-use-2026-10-30) · [15. First rides with trip mode](#15-first-rides-with-trip-mode-2026-11-01)
- [Interpretation notes](#interpretation-notes) · [Sources](#sources)

## How to read this document

This file records every decision from the design interview ("grilling" session) of 2026-10-28. For each one it gives the reason, what changed along the way, and what is still open. It also keeps checked facts apart from unchecked ones:

| Mark | Meaning |
|---|---|
| ✅ | Checked against a primary source (operator, vendor or project page) on 2026-10-28. |
| 🔎 | From background research: secondary sources. Not re-checked against the primary source. |
| ⚠️ | Assumption, estimate or general knowledge. Check it before relying on it. |

Inputs to the interview:

1. The owner's own description of the problem. It was dictated, and a few words were speech-to-text errors that had to be interpreted (see [Interpretation notes](#interpretation-notes)).
2. A summary of the owner's earlier brainstorm (the "BikeTime" summary). Its proposals were treated as input, not as decisions, and several were changed (see [Decision history](#12-decision-history)).
3. Two background research passes plus direct source checks made during the interview.

**Nothing in this document is legal advice.** Points that touch law (ticket rules, scraping, cookies, Impressum, licences) are marked as such. The owner or a professional should check them before any public launch.

---

## 1. Summary

The project is a web app, with native apps later, that plans door-to-door routes in Berlin and Brandenburg **where you take your own bike with you the whole way**: ride → train → ride.

What it does:

- Uses only transit that allows bikes, and respects each operator's rules.
- Avoids stations whose elevators are out of service.
- Warns about the bike ticket.
- Shows three alternatives side by side: Fastest, Least cycling and Most cycling.

**Phase 1** is a private personal prototype that costs €0/month:

- **App:** TypeScript + Next.js + MapLibre on Vercel's free plan.
- **Routes:** Transitous, a free public instance of the open-source routing engine MOTIS.
- **Elevator status:** DB FaSta.

**Phase 2** happens only if the project is opened to the public or becomes a SaaS. It moves to a self-hosted MOTIS and paid hosting.

## 2. The problem

The owner rides an e-bike (Pedelec) in Berlin. Depending on the workplace, combining it with the S-Bahn, U-Bahn or regional trains is faster than taking the bus. Taking a bike on Berlin transit is allowed, with a bike ticket and when there is space ✅.

Problems with current tools:

- **Google Maps** (the owner's experience) offers either a bike route or a transit route. It does not plan "ride to a station, take the train with the bike, ride again". Its mixed suggestions can include legs that make no sense when you have a bike with you, such as a taxi.
- **No combined app** 🔎: no app was found that puts together your own bike on every leg, live elevator status, operator-specific vehicle rules and the escalator ban.
- **Existing apps** 🔎:
  - DB Navigator has a "bike carriage possible" option but is train-focused.
  - VBB Fahrinfo has a bike setting. Separately, it has barrier-free routing that avoids broken elevators (since 2020, and for regional stations since 2026-08-19). No evidence was found that the two can be combined.
  - BVG Fahrinfo has barrier-free levels. A bike filter is unverified.
  - Citymapper: no evidence that it supports taking your own bike on transit.
  - Komoot only plans bike routes ⚠️.
  - The Transitous web UI was not checked.
- **Elevators** matter because a heavy e-bike cannot reasonably be carried up stairs. S-Bahn Berlin forbids bikes on escalators ✅. BVG does not mention escalators ⚠️.

The owner's original idea, translated and paraphrased:

- Choose the vehicle (bike, e-bike, e-scooter), and merge choices that follow the same rules into one option.
- Choose the kind of route:
  - "cycle as little as possible, even if it takes longer";
  - "no preference / a balance";
  - "I don't mind cycling; use transit only where it is really worth it";
  - "get there as fast as possible".
- Prefer stations with elevators, using the official live status, so routes change when an elevator or a line is out of service.

## 3. Goals and non-goals

**Goals (Phase 1)**

- A tool the owner actually uses for commuting, and that works properly from the first version.
- A learning project for a developer with basic experience.
- Something to show in job interviews (internship / Werkstudent) by demoing the running app and explaining the architecture, **without publishing the code**.
- The option of a SaaS later. It is not a focus now; the owner thinks the market may be small.

**Non-goals (Phase 1)**

- Any kind of revenue (affiliate links, ads, subscriptions).
- A public launch.
- User accounts.
- Native apps.
- Areas outside the VBB.

**Constraints:** no deadline ("the sooner the better"), a budget of €0/month in Phase 1, and no required technology. No time estimate was agreed. The BikeTime summary suggested 6–12 months for a roadmap that built everything from scratch, and that roadmap was replaced (see §10).

## 4. Product decisions

### P1: The vehicle travels with you the whole trip

Every leg of every route must work with the vehicle. There are no taxi, car or "leave the bike behind" legs. Transfers on foot are fine: you push the bike.

- Later: Bike+Ride, where you park the bike at a station and continue without it.

### P2: Vehicle categories are defined by rules, not by names

Rules are stored as **data per vehicle × operator** (BVG, S-Bahn Berlin, regional trains), not written into the code. That way, adding a category, an operator or a city is a data change. Each category shows a short line about what it includes, such as "same rules as…".

**v1** has one category, **Bicycle**, with two sub-types: normal bike and e-bike (Pedelec, assistance up to 25 km/h). Both follow the same transit rules ✅:

- the BVG FAQ allows Pedelecs at any time of day;
- the S-Bahn allows bikes with electric assistance.

The sub-types differ only in default speed (P5) and default elevator mode (P6).

**Later:**

- E-scooter: banned in all BVG vehicles and stations since 2024-05-01, allowed on the S-Bahn under conditions (see §7).
- Folding bike: free when fully folded on BVG ✅.
- Cargo bike: excluded on the S-Bahn ✅.
- S-Pedelec: legally a moped, and probably excluded 🔎.

The owner said folding vs. non-folding does not matter for v1.

### P3: Three route profiles, shown side by side

One search returns up to three alternatives, each with a label:

| Profile | Intent |
|---|---|
| **Fastest** | Shortest door-to-door time. Shown first by default. |
| **Least cycling** | Use as much transit as possible; arriving later is acceptable. |
| **Most cycling** | Use transit only where it saves a lot of time. This can be a bike-only route. |

Each card shows the total time, the distance and time cycled, the number of transfers, and the trade-off against the others (for example "+8 min cycling, arrives 3 min earlier, 1 transfer fewer"). A "default profile" setting decides which card comes first.

- "Balanced" was dropped as a separate profile because it overlaps with Fastest.
- "Fewer transfers" is not a profile. The transfer count is on every card instead.
- Either can be added later if it is missed.
- **Finding (2026-10-30, live test ✅):** one standard search does not always contain a "least cycling" route. On the owner's commute home, the owner's usual route (a short ride to a nearby S-Bahn station, then the Ring) never came back, even with `maxPreTransitTime=360`. So "Least cycling" will probably need its own request with lower `maxPreTransitTime`/`maxPostTransitTime`: about 2 `/plan` calls per search instead of 1.
- **Decided (v0.3.0, 2026-11-19).** First values, to be tuned after the owner's rides (code: `lib/profiles.ts`):
  - **Fastest:** the normal search, the option that arrives first (when arriving by a time, the one that leaves last). A tie goes to the shorter trip, then to fewer transfers.
  - **Least cycling:** a second `/plan` call in parallel, with `maxPreTransitTime` and `maxPostTransitTime` of 300 s and no ride all the way (`maxDirectTime=0`). Among the options of both calls that arrive at most **15 min** after Fastest, the one that rides the least. It shows when it rides at least **3 min** less than Fastest. If the second call fails, it is left out without a message.
  - **Most cycling:** no extra call. The normal search now asks for the ride all the way up to 2 h (`maxDirectTime=7200`; Transitous allows 21,600 s). Among the options that arrive at most **10 min** after Fastest, the one that rides the most, which can be the ride all the way. It shows when it rides at least **3 min** more than Fastest. A ride all the way over 30 min shows only as Most cycling, as before.
  - **The same option twice:** when Fastest itself rides the least or the most of the options near its time, it carries both labels ("Fastest · Most cycling") and there is no second card. When it rides both the least and the most, it is the only option near its time, and it is just "Fastest". An option found by both calls counts once. A cancelled train is never a profile.
  - **Riding time** is the bike legs only, without pushing the bike at transfers.
  - **On screen:** the profile's name small above the time; under the summary, only what differs from Fastest ("+8 min cycling · arrives 3 min later · 1 transfer fewer", or "leaves … earlier" when arriving by a time); the cycling minutes and transfers on every card; then Transitous's other options under "Other options", not folded (the list is no longer than before). "Show first: Fastest | Least cycling | Most cycling", above the cards, is remembered on the device. Bike only has no profiles and makes one call. Fewer cobblestones stays right after the option it comes from. Re-routing during a trip makes one call and takes the option that arrives first.
  - **Live check** (2026-11-19, Mauerpark → Schloss Charlottenburg, 08:00 on a weekday, 2 calls): Fastest bike 8 min + S42 + bike 9 min (29 min); Least cycling U8, S42 and U7, "−7 min cycling · arrives 13 min later · 3 transfers more"; Most cycling bike 19 min to the RE8, "+11 min cycling · arrives 9 min later". On two other public trips (Tierpark → Brandenburger Tor, Tempelhofer Feld → Gesundbrunnen) only Fastest showed: every option rode the same, or no station was within 5 min.

### P4: Time options

"Leave now" (the default), "Leave at …" and "Arrive by …". The engine supports this with `arriveBy` ✅. This is in v0.1.

### P5: Riding speed

- **Defaults:** **17 km/h for an e-bike** and **13 km/h for a normal bike**. Both can be changed in settings.
- **Why these numbers:**
  - Pedelec assistance stops at 25 km/h 🔎 (§1 Abs. 3 StVG).
  - Real city averages, including traffic lights, are much lower. Berlin cyclists average about 13.3 km/h 🔎, and Pedelecs ride about 2 km/h faster than bikes 🔎.
  - The owner first proposed 20 km/h. That was lowered so the app does not promise times the rider cannot make, and miss the train as a result.
- The app tells users that times are estimates based on an average speed.
- **Later, off by default:** "Learn my speed". ⚠️ A web app can only measure speed using the device's location (GPS). A "speedometer without location" does not exist, so the app must not claim it. The agreed wording:

  > "We use GPS only while you ride with the app open, and only on your device, to work out your average speed. No position is sent or stored, only the final number (for example 18 km/h)."

  Known limits:
  - A web app cannot measure in the background ⚠️.
  - Stops lower the average, which is realistic.

### P6: Elevators

| Mode | Behaviour | Default for |
|---|---|---|
| **Required** | Never route through a station without a working elevator. | e-bike (later also e-scooter and other heavy vehicles) |
| **Preferred** | Avoid such stations, but accept one if it saves a lot of time, with a warning ("⚠️ stairs at X"). | — |
| **Doesn't matter** | Ignore elevators. The app shows a visible notice that no elevator preference is set. | normal bike |

- **When status is checked:** at search time. While the map is open, every station with an out-of-service elevator gets an icon (🛗❌), not only the stations on the route. The icons refresh about every 5 minutes, wherever data exists.
- **No clean route:** if every alternative passes a broken elevator, the app shows the best one with a red warning instead of showing nothing.
- **Data:**
  - S-Bahn and regional stations come from DB FaSta (live, automatic) ✅.
  - U-Bahn has no public BVG API. Until access is solved, v1 shows "has elevator, live status unavailable" (§8 R1, §9).
- **Where the elevators are (v0.3.20):** OpenStreetMap, built offline into `lib/server/data/elevators.json` (`scripts/build-elevators.mjs`); bike legs to and from a train end and start at the street elevator of the train's platform. Live working/broken status stays with FaSta in v0.5.2.
- **The modes (v0.5.0):** from the same OpenStreetMap data, each platform is reached by elevator, step-free, by stairs only, or unknown; unknown never drops a route (§10, v0.5.0).
- **Later:** alert and re-route during the trip if an elevator breaks.

### P7: Bike ticket

A setting, "My bike ticket", with three options: **AB**, **ABC** or **none**. The setting is about the *bike* ticket: the Deutschlandticket does not include a bike ✅.

- **AB:** the app warns only when the route enters zone C ("you need an extension ticket").
- **ABC:** no warning inside the VBB area.
- **None:** every transit leg shows "🎫 Bike ticket required (zone AB). Travelling without one can lead to a fine", with a link to buy on the VBB site.

The warning appears when the user selects or starts a route. v1 has no push notification at boarding: the basic trip mode (v0.2) shows boarding prompts on screen only. v1 also shows no exact prices, because fares change (usually in January ⚠️).

**Zone detection** needs a stop → zone mapping. No official dataset exists 🔎. The options are:

- the open-source `derhuerst/vbb-fare-zones` (Berlin A/B/C only, age unknown) 🔎;
- a geometric approximation: A is inside the Ringbahn, B runs to the city boundary, and C is the surrounding area including Potsdam 🔎.

**Chosen (v0.4.1):** `derhuerst/vbb-fare-zones` 1.4.2 (ISC; zone lists built in 2020 from `vbb-stations` 6) joined with the current `vbb-stations` 9.6.0 (ISC, every station with its DHID and position), by `scripts/build-fare-zones.mjs` into `lib/server/data/fare-zones.json`. Berlin's stations (DHID `de:11000`) are AB; a station known in 2020 and in no list is beyond ABC; one opened since takes the zone of the nearest station known then, within 3 km (BER: zone C). The geometric approximation wasn't needed.

Some passes include a bike: the Schülerticket, the Azubi monthly pass, and the Berlin and Potsdam semester tickets. The Deutschland Semester Ticket and the Berlin-Ticket S do not ✅. v1 does not model these passes.

### P8: Area

Berlin + Brandenburg (the VBB area), including regional trains (RE/RB). Other regions can be added later as data.

Regular buses drop out automatically, because BVG allows bikes only on night buses N1–N9 ✅. ⚠️ **This must be tested:** it relies on the timetable data marking day buses as not allowing bikes.

### P9: Language

English only in v1. German, Spanish and Portuguese come later, if the app goes public.

### P10: No login in v1

The app works fully without an account. "Home", "Work" and all settings are stored on the device, in browser storage. They are lost if the user changes phone or clears the browser's data.

- The owner's first idea was to require an account to save addresses. That changed for two reasons:
  - requiring a sign-up for this is exactly the kind of friction that drives people away;
  - storing home addresses on a server is sensitive personal data under the GDPR, and needs a database, password reset and more.
- **Phase 2:** an optional account to sync places across devices. It would use a managed sign-in service (Supabase Auth is one example ⚠️), never a home-made login.

**Phase 2 has started (v0.6.0, 2026-12-18): an optional account, encrypted end to end.** No login is still required; everything works on the phone alone, as before.

- **Sign-in:** Supabase Auth with a 6-digit code sent by email. There is no password, and the sign-in is never home-made.
- **Local-first:** the phone's own storage stays the app's data. Sync is a copy of it that rounds keep in step: on opening the app, 10 s after a change, after a trip and on "Sync now", never during a trip. Any trouble pauses sync and nothing else.
- **End-to-end encryption:** the first phone makes a random sync key (28 characters, 140 bits). The data is locked on the phone with AES-256-GCM under a key from HKDF over the sync key and the account's id, through the browser's WebCrypto. The server can't read it. A second phone needs the sync key typed once; a lost key can't be recovered, by anyone.
- **What syncs:** trips, saved places and lists, and the settings. The planner's and the map's choices stay each phone's own.
- **What is stored, and where:** the email (for sign-in) and one locked copy of the data per account, in Supabase's Frankfurt region (EU), with daily request limits per account. "Delete my account" removes both.
- **Notifications** (v0.6.0) need no account: for the bike ticket push, the server stores only the phone's push address, its keys and the ticket's end date (§5, T5).

### P11: Analytics are cookieless and aggregated

There are no cookies, so no consent banner is needed ⚠️ (general understanding of German/EU rules, not legal advice). The tool will be a cookieless analytics service with a free tier, such as Plausible, Umami or Vercel Analytics, chosen during implementation.

- **Collect** (aggregated, never linked to a person):
  - number of searches and of routes selected;
  - chosen profile;
  - normal bike vs. e-bike;
  - elevator mode;
  - how often the elevator filter changed the route;
  - stations that appear most often in routes;
  - errors and searches with no result.
- **Never collect:**
  - exact origin or destination addresses or coordinates;
  - anything that links a search to a person.

**Decided (v0.8.0, 2026-12-31):** our own daily totals in Supabase (Frankfurt), one row per day and name, with no event rows, no IP and no identifier. No third-party script. Vercel Web Analytics on Hobby counts page views only (custom events need Pro), and Velobahn is one page. Umami Cloud joins events into sessions by a hash of IP, user agent and a monthly salt, and hosts in the US and Germany. Plausible has no free tier.
- **Always**, from what the server already receives in /api/plan, counted after the answer: searches, searches with no result, failed searches by code.
- **With the switch "Send anonymous usage counts"**, off by default and kept in the settings: at Start, the profile, the bike, the elevator mode and the stations where the route's trains are boarded and left. At most 6 names, 60 characters each, 20 Starts per IP a day (counted in memory) and 300 names a day. A day's station counted under 5 times is deleted the next night. The switch is opt-in because reading settings on the phone for counting may need consent under §25 TDDDG ⚠️ (not legal advice).
- **Not counted:** how often the elevator filter changed the route. The ranking doesn't expose it, and it wasn't changed to.

### P12: Feedback

v1 has a "Report a problem" link, which opens a form or a GitHub issue. Reports from users come later: first "elevator broken", later crowding. Delays and weather come from APIs, so they don't need user reports.

**Decided (v0.8.0, 2026-12-31):** a form, never a public GitHub issue, because it could show riders' places.
- **Content:** the free text (1–1000 characters), the app version and, only with "Attach this search" ticked (off each time), the names and routes shown, never coordinates.
- **Storage:** the table `reports` in Supabase (Frankfurt), with RLS on and no policies, reached only by the server with the service role. Deleted by pg_cron after 180 days. No IP is stored.
- **Limits:** 5 per IP a day, counted in memory; 100 a day for the whole app (`report_claim`).
- **Reading:** the owner reads the reports in Supabase's table view. Hidden without the database, like sync.

### P13: Platform

Web first, installable on the phone as a PWA by v1.0. Native iOS, Android and Mac apps come only after the web version works and the design is settled.

### P14: Name and visual identity

Deferred. The owner wants a name that is easy to remember and interesting, and plans to ask for name ideas later. Candidates from the BikeTime brainstorm, none chosen: BikeTime ("The fastest way isn't always one way"), RideLink, BikeHop, VeloLink, CycleSync, BikeTransit and RideFlow. For the logo idea, see the [Interpretation notes](#interpretation-notes).

## 5. Technical decisions

### T1: Routing engine. Transitous now, self-hosted MOTIS later, own algorithm only as a study

**What the two are.** MOTIS is an open-source multimodal routing engine under the MIT licence ✅. Transitous is a free public server, run by volunteers, that runs MOTIS with European data, including the VBB timetables and real-time feed 🔎. Both expose the same API. Moving from Transitous to a self-hosted MOTIS is therefore mostly a change of base URL ⚠️; it is the same software, but versions and configuration can differ.

**Why this order.** The owner's criterion was "free, good, and no maintenance". No option is maintenance-free, because timetables change every week. The order is:

1. Public free engine (Transitous).
2. Self-hosted MOTIS with automated data updates.
3. Our own algorithm (RAPTOR), later, as a learning and portfolio exercise compared against MOTIS. It is not the app's foundation.

**API features we will use** ✅:

- `/api/v6/plan` with:
  - `requireBikeTransport`: every transit trip used must allow bikes;
  - `arriveBy`;
  - `maxPreTransitTime` / `maxPostTransitTime`: the default is 900 s, and Transitous allows up to 7200 s;
  - `cyclingSpeed`, in m/s 🔎.
- `/api/v1/geocode` for address autocomplete, which is enabled on Transitous.

There is no elevator parameter in the API ✅, and Transitous runs with `elevators: false` ✅.

**Live test** 🔎, during background research, with one query from Mitte to Potsdam: the result was bike → S7/RE1 → bike, with `bikesAllowed=true`, real-time data, and the VBB timetables as source. Transfers came back as walking legs, i.e. pushing the bike.

**Transitous usage policy** ✅:

- The project must be open source. "Light prototype testing" before publishing is fine.
- No commercial use.
- A visible link to their Sources page, plus OpenStreetMap attribution.
- More than 720 `/plan` requests per 24 h counts as heavy use, which you must coordinate with them first.
- Send a User-Agent (or Referer in browsers) and contact details.
- The service is best-effort, and they may cut off any user at any time.

⚠️ **What this means for us.** Phase 1 keeps the code private and relies on the "light prototype testing" allowance. That is only acceptable for a small personal prototype. We must switch to a self-hosted MOTIS before anyone besides the owner uses the app, or as soon as the prototype is no longer "light". Recommended: ask the Transitous team (on their Matrix channel) to confirm that private personal prototype use is fine.

⚠️ **Request budget.** Each search with trains makes two `/plan` calls (Fastest and Most cycling share one; Least cycling has its own, P3). Our server counts calls, not searches, with a daily limit per kind: 270 main searches, 170 Least cycling calls, 60 S-Bahn-only searches (from v0.6.2), 30 time-saved comparisons, 40 searches without the bike condition and 150 departure lists (train legs and station sheets, from v0.3.1), exactly the 720 of light use (`lib/server/transitous-limits.ts`). Address search, another endpoint, has its own 1,000. The counters live in the server's memory, so they restart with it.

**Rejected: Google Maps** (Directions/Routes API) ⚠️ (from general knowledge, not re-checked):

- It does not combine own-bike legs with transit legs, which is the very gap this project fills.
- It has no per-trip bike-carriage data and no elevator data.
- It is paid beyond a free quota, and its terms restrict how results are displayed and cached.

The owner had suggested it only as a source of timetables, and it isn't needed for that either: Transitous already uses the official VBB timetables.

**Rejected for now: writing our own engine.** For a beginner it would take months to become reliable, and the app would not be usable in the meantime.

### T2: Stack. TypeScript everywhere

TypeScript + Next.js (React) + MapLibre GL, deployed on Vercel.

**Why:**

- One language for the interface and the server code, so a beginner has half as much to learn and set up.
- A map interface needs JavaScript anyway.
- It is very widely used, with plenty of documentation and examples.
- Next.js server routes keep API keys (for example FaSta's) off the user's device.
- The same code can later become mobile apps through Capacitor or Expo ⚠️.

**How it changed.** The BikeTime summary proposed:

- frontend: React + TypeScript;
- backend: Python + FastAPI;
- database: PostgreSQL + PostGIS;
- bike routing: GraphHopper, Valhalla or OpenRouteService;
- GTFS / GTFS-RT;
- our own Dijkstra / A* / RAPTOR.

The owner first wanted everything in Python, then left the choice open. Python-only interface frameworks (Streamlit, NiceGUI, Reflex) were rejected because they cannot become mobile apps.

**Other technical defaults:**

- **No database in v1**, because nothing needs to be stored on a server. PostgreSQL/PostGIS comes only with data of our own: Phase 2 accounts or user reports.
- **Map tiles: OpenFreeMap.** It is free for commercial and non-commercial use, needs no key and sets no cookies. OpenMapTiles and OpenStreetMap attribution is required ✅. The official OpenStreetMap tile servers are not meant for app traffic ⚠️.
- **Secrets** (API keys) live only in environment variables on Vercel, never in the repository. `.env*` is already in `.gitignore`.

### T3: Elevator filtering happens in our app

Transitous ignores elevators, so the app does it:

1. Request alternatives from Transitous.
2. Find the stations where the rider boards, gets off or transfers.
3. Check the elevator status there: FaSta now, U-Bahn later.
4. Drop the route, move it down the list, or show a warning, depending on the elevator mode (P6).

⚠️ **Open design details.** These were not discussed in the interview and will be decided in v0.5:

- How to know whether a station needs an elevator at all. Tram stops are at street level and some stations have ramps. Candidate sources are GTFS `wheelchair_boarding` and OpenStreetMap tags such as `ramp:bicycle` 🔎.
- Stations with several elevators: which one serves your platform?
- What to do when there are too few alternatives to choose from.

A self-hosted MOTIS can read FaSta elevator status directly 🔎 (`elevators:` in its config). That is one reason for Phase 2.

### T4: Data sources

| Need | Source | Status and terms |
|---|---|---|
| Routes (bike + transit, real-time) and address search | Transitous (`api.transitous.org`) | ✅ free, non-commercial, best-effort |
| Elevator status for S-Bahn and regional stations | DB FaSta (DB API Marketplace) | ✅ free "Free4All" plan, CC BY 4.0, 60 calls/s, registration and subscription required, DB InfraGO stations only |
| Elevator status for the U-Bahn (BVG) | brokenlifts.org (SOZIALHELDEN e.V. together with the VBB; data from BVG, DB InfraGO and VBB) | ✅ 602 elevators, updated every 15 min, but no API, licence or terms published, so we will email them (§9) |
| Maybe the same data, machine-readable | accessibility.cloud (`/equipment-infos`, field `isWorking`) | ✅ free token for non-commercial use; ⚠️ unknown whether it includes the BVG Berlin elevators |
| Fallback for the U-Bahn | BVG disruption page, filtered to elevators | 🔎 built with JavaScript, no documented JSON, fragile |
| Disruption texts (works, line closures) | `v6.vbb.transport.rest` (a community wrapper around the VBB journey planner, HAFAS), `remarks` field | 🔎 no key, 100 requests/min, no service guarantee |
| Timetables and real-time data | VBB GTFS / GTFS-RT (used inside Transitous) | 🔎 the real-time feed has trip updates only, no alerts; rate limit drops from 60 to 7 requests/min on 2026-11-02; "limited" coverage noted since 2026-06-04 |
| Map tiles | OpenFreeMap | ✅ free, attribution required |
| Fare zones | `derhuerst/vbb-fare-zones` or a geometric approximation | 🔎 no official dataset |
| Analytics | a cookieless tool with a free tier | ⚠️ chosen during implementation |

**Rejected: X/Twitter.** The @SBahnBerlin account is active 🔎, but:

- the X API has no free tier for new developers and charges per post read 🔎;
- the posts are mostly about train disruptions, which already come through the timetable and disruption APIs.

### T5: Hosting and cost

**Phase 1: €0/month.**

- Vercel Hobby (free), Transitous, FaSta and OpenFreeMap.
- Address: `<name>.vercel.app`.
- Every deployment, and every change, gets its own link that opens on the phone. No domain is needed for testing.

**Since v0.6.0, still €0/month:**

- **Supabase Free** for the optional account (sign-in and the locked copies), in Frankfurt, created through the Vercel Marketplace. A free project is paused after 7 days without use ✅ (Supabase's plan terms, as of 2026-12). The app keeps working when it is paused: sync pauses and says so, and the phone's own data is untouched. The owner restores the project from Supabase's dashboard.
- **Web push** for the bike ticket notification, through the `web-push` library and the browser's own push services (Apple, Google, Mozilla, Microsoft), which are free. Our server signs each message with its own VAPID keys.
- **Vercel Cron** on Hobby: one job a day, `/api/cron/ticket-push` at 07:00 UTC. Hobby allows daily jobs only, and runs them within the hour ⚠️, which is fine for a "tomorrow" and "today" reminder.

**The Vercel limit.** Vercel Hobby is for non-commercial personal use only ✅. Any payment, ads, or a site whose main purpose is affiliate links counts as commercial. Donations do not. Phase 2 therefore needs the Pro plan; its price was not checked ⚠️ (about US$20 per member per month, from memory).

**Phase 2 estimates:**

- A self-hosted MOTIS on a rented server, for example Hetzner CX33 (8 GB) at €8.49/month or CX43 (16 GB) at €15.99/month, excluding VAT 🔎 (secondary source).
- How much memory MOTIS needs for Berlin–Brandenburg is not published. 8–16 GB is an estimate ⚠️.
- Data updates run as a scheduled job: download the VBB timetables and the OpenStreetMap extract, re-import, restart 🔎.

## 6. Code, licence and phases

- **Repository: private.** It already exists as `github.com/duartecezar/bike-project` and is private ✅. In interviews, the owner shows the running app and explains the architecture. Anyone who asks can be given access individually.
- **Why not open source.** The owner does not want someone to copy the project and sell it. A caveat was raised in the interview: **no licence protects an idea**. Anyone may build the same concept from scratch. A licence only protects the code.
- **How this changed.**
  - MIT was recommended first, for the portfolio.
  - Then AGPL-3.0, which protects against closed copies while staying open source and compatible with Transitous.
  - Finally a private repository and two phases, once the owner described the project as a possible personal SaaS.
- **Domain.** **duartecezar.com** stays the owner's personal portfolio site, to be built separately and outside this project. It will describe the project with screenshots and link to the app, but not to the code. The app lives on its own address: `*.vercel.app` now, its own domain once it has a name. Selling the app later then never affects the personal site. Avoid `app.duartecezar.com` for the app, because users would have to move to a new address after a sale.

### Phase 1: personal prototype (now)

Private repository. Only the owner, and anyone the owner invites, uses the app. Transitous, Vercel Hobby, no accounts, no revenue.

### Phase 2: public launch / SaaS (only if decided)

Before anyone besides the owner uses it:

1. **Self-hosted MOTIS.** Transitous forbids commercial and closed-source use.
2. **Vercel Pro** or another host. Hobby is non-commercial only.
3. **Optional user accounts** (managed sign-in) to sync places across devices.
4. **Privacy policy (Datenschutzerklärung) and Impressum** ⚠️. Public websites in Germany generally need both. Not legal advice.
5. **Licence and revenue.** Commercial licence terms for the code; then, if wanted, research VBB/DB affiliate programmes. Whether these programmes exist was not checked.
6. **Data licences.** Re-check every data licence for commercial use. accessibility.cloud is free only for non-commercial use ✅. FaSta is CC BY 4.0 ✅, which normally allows commercial use with attribution, but its service terms must be read ⚠️.
7. **Translations:** German, Spanish, Portuguese.

## 7. Transit rules reference (as of 2026-10-28)

| Vehicle | BVG U-Bahn and tram | BVG bus | S-Bahn Berlin | Regional trains (RE/RB) |
|---|---|---|---|---|
| Bicycle | ✅ allowed; max. 2 per car at the marked spaces and doors, if there is room | ✅ night buses N1–N9 only, if there is room | ✅ allowed, if there is room | 🔎 allowed under the VBB tariff |
| Pedelec (≤25 km/h) | ✅ allowed at any time (BVG FAQ) | ⚠️ treated as a bicycle | ✅ allowed ("bikes with an electric assist motor") | 🔎 |
| Folding bike, fully folded | ✅ hand luggage, free | ⚠️ hand luggage, free (same BVG rule) | 🔎 hand luggage | 🔎 |
| Cargo bike, trailer, more than 2 wheels | ⚠️ not stated | ⚠️ not stated | ✅ excluded | ⚠️ not checked |
| S-Pedelec (45 km/h) | ⚠️ not stated | ⚠️ not stated | ⚠️ probably excluded: motorised vehicles are excluded except bikes with electric assistance | 🔎 DB excludes fast e-bikes (secondary source) |
| E-scooter (E-Tretroller) | ✅ banned in all BVG vehicles and stations since 2024-05-01, "for now", with no end date. E-bikes and e-wheelchairs are explicitly not affected. 🔎 Folding does not help. | ✅ banned | ✅ allowed if unfolded and under 500 W; counts as a bicycle and needs a bike ticket. 🔎 Fully folded counts as hand luggage. | 🔎 probably as on the S-Bahn |

**Tickets**

- Each bike needs its own bike ticket, and a bike ticket is only valid together with a valid VBB ticket ✅.
- The Deutschlandticket does not include bikes ✅. On regional trains outside the VBB area you need the Deutschlandtarif bike day ticket ✅.
- Prices, "from": single €2.70, short trip €1.90, 24 hours €5.90, monthly €14.60 ✅ (S-Bahn page). ABC €3.30 and whole VBB area €4.60 🔎. Prices usually change in January ⚠️.

**Riding with the bike**

- Prams and wheelchairs always have priority. Nobody is entitled to carriage, and staff decide. If the train is full, wait for the next one ✅.
- No rush-hour ban was found. BVG allows bikes "around the clock" ✅. The S-Bahn page sets no time restriction, only "if there is room" ✅.
- S-Bahn: bikes on escalators are forbidden ✅, and batteries must not be removed or charged on board ✅.
- BVG does not mention escalators ⚠️. The app assumes they are forbidden.

## 8. Risks and open questions

- **R1: Live elevator status for the U-Bahn.** This is the biggest technical unknown. BVG has no public API. brokenlifts.org shows the data but publishes no API or licence. Plan: email first, fall back to the BVG page (§9).
- **R2: Depending on Transitous.**
  - It is best-effort and can cut us off.
  - It ignores elevators.
  - Closed-source use is allowed only as "light prototype testing".
  - Plan: ask the Transitous team to confirm; move to a self-hosted MOTIS before any public use.
- **R3: Timetable data quality.**
  - How accurately the VBB data marks which trips allow bikes was not checked 🔎. A routing-engine setting (`default_bikes_allowed`) also affects this.
  - ✅ 2026-11-19, station departures: the VBB's own timetable marks S-Bahn, U-Bahn and tram trips as taking bikes, but the regional trains Transitous shows at a station come from the national timetable (DELFI) and all say "no bikes", RE2 and RE3 included, which do take bikes. The station card therefore shows "No bikes" only when the VBB's timetable says so; from DELFI it shows nothing. Route search is not affected: it did use the RE8 with bikes required.
  - ✅ 2026-11-20, platforms: Transitous gives the boarding platform on 19 of 36 S-Bahn legs (none from Gesundbrunnen's S-Bahn) and 6 of 6 U-Bahn legs, in 8 route searches between big public stations; the BVG's board has it on every departure (142 S-Bahn, 20 U-Bahn, 23 regional at four stations). The trip banner therefore takes the BVG's platform from the check it already makes at Start and near each station; the route view shows Transitous' where it has one. Showing the BVG's in the route view for every search would cost one or two BVG calls per train leg; v0.3.4 built a cheaper form instead. Only when a route card is opened, only for its trains with no platform from Transitous (in practice its S-Bahn legs), one departure-board call each. The BVG stop id is looked up once a day per station. Each answer is kept two minutes. These calls have their own limit of 200 a day, apart from the 300 of the cancellation checks.
  - ✅ 2026-11-19, delays against the BVG's own board, at the same minute: at Alexanderplatz 23 of 24 S-Bahn and U-Bahn departures had the same delay, one differed by 1 min; trams differed by up to 2 min. No 20-minute tram delays this time. Cancellations differ: the BVG had one S3 and two M4 trams cancelled that Transitous showed as running (an S3 it had marked cancelled 3 min earlier).
  - The VBB real-time feed has had limited coverage since 2026-06-04 and gets a stricter rate limit on 2026-11-02 🔎.
  - Test: day-time bus legs must never appear in results.
- **R4: Elevator logic.** Which stations need an elevator, and which elevator serves which platform (T3).
- **R5: Profile thresholds:** first values set in v0.3.0 (P3); to be tuned after the owner's rides.
- **R6: Speeds** are averages. They will be tuned with the acceptance test (P5, §10).
- **R7: Capacity.** There is no data on free bike spaces. The app cannot promise that the rider will get on; staff decide, and prams and wheelchairs go first.
- **R8: Fare zones.** No official stop → zone dataset exists. The open dataset's age is unknown, and the geometric rule is an approximation.
- **R9: Community services without a service guarantee:** Transitous and `v6.vbb.transport.rest`.
- **R10: Legal points (not legal advice).**
  - Scraping 🔎: occasional extraction of factual status data is generally tolerated in Germany. Systematic copying of substantial parts of a database (§87b UrhG), circumventing technical barriers, or overloading a server is risky.
  - Cookies, Impressum and data licences (§6, Phase 2).
- **R11: Not discussed in the interview, to decide when relevant:**
  - accessibility of the app itself;
  - light/dark theme;
  - error messages when an API is down;
  - automated tests;
  - offline behaviour;
  - how walking transfers with the bike are shown ("push the bike").

## 9. Elevator data outreach (U-Bahn)

- **The email.** An email to SOZIALHELDEN e.V. asks three things:
  - whether there is machine-readable access to the elevator data shown on brokenlifts.org (BVG + S-Bahn);
  - the licence and attribution terms;
  - any restrictions from BVG as the data provider.

  Draft: `docs/outreach/sozialhelden-email.md`, in German with a Portuguese translation. It is **kept local and not committed** (`docs/outreach/` is git-ignored), because it is a one-off message, not project documentation. The owner reviews and sends it.
- **What the email promises.** The implementation must respect these commitments. If the sent version differs, update this list:
  - request the data at most once every 15 minutes;
  - keep a copy on our side, so their systems are not queried for each route search;
  - show a visible attribution in the app, for example "Elevator data: brokenlifts.org / SOZIALHELDEN e. V.";
  - contact them again before any public or commercial use;
  - tell them about data errors we notice.
- **Status:** sent by the owner on 2026-11-04. ✅ Replied on 2026-11-05: they welcome the project and passed the questions on access, licence and BVG restrictions to their CTO, because these need technical and contractual clarification. They will write again when they can say more. This is not yet a yes: access and terms are still open. If there is no news by 2026-12-03, ask for an update in the same thread (`docs/outreach/sozialhelden-followup.md`, local).
- **Contacts** ✅:
  - `info@sozialhelden.de`, from their Impressum;
  - the contact form at `brokenlifts.org/contact`, which invites cooperation proposals;
  - `developers@sozialhelden.de`, listed in the accessibility.cloud API docs for NGO and commercial inquiries.
- **Meanwhile:** v1 shows "live status unavailable" for U-Bahn stations.
- **If they say no, or the follow-up gets no reply:** the app reads the BVG elevator-outage page at most once every 15 minutes, keeps a copy on the server, and serves every user from that copy. This is light, non-commercial use of factual data. It breaks if the page changes. ⚠️ Not legal advice.
- **Optional, in parallel:** the owner signs up for a free accessibility.cloud token to check whether BVG elevators are already available through `/equipment-infos`.

## 10. Roadmap

The multimodal route (bike → train → bike) works from v0.1, because the routing engine is ready-made. In the BikeTime roadmap it only arrived in v0.5.

**Merging (2026-12-30):** `main` is protected. A pull request merges only when the CI check `test` passes; no review is required (one developer), force pushes and deleting the branch are off, and the owner, as admin, can still merge past it in an emergency.

| Version | Delivers | Usable by the owner? |
|---|---|---|
| **v0.1** | Address search with autocomplete; Home/Work; leave now / leave at / arrive by; bike → train → bike routes from Transitous, **drawn on a map**; Transitous and OpenStreetMap attribution and a User-Agent with contact details | ✅ |
| **v0.2** | Basic trip mode (owner request, 2026-10-30): "Start trip" follows the rider with GPS on the device, turn-by-turn prompts on bike legs, "take S85 towards …" / "get off at … at 08:20" on transit legs, an off-route warning, the screen kept on | ✅ |
| **v0.2.1** | Trip mode fixes from the first rides (§15): live arrival time with delay, a heading arrow that moves smoothly, train detection at the platform, automatic re-routing when off route, "Your location" as the default start, Google/Apple-Maps-style colours, 13.3 km/h | ✅ |
| **v0.2.2** | Design pass after comparing with Google Maps and Apple Maps: exact Google line colours, map-on-top phone layout, Start in the route card, other options on the map, navigation banner and bottom bar, shorter station names | ✅ |
| **v0.2.3** | Feedback on v0.2.2 (§15): flat 2D map by default with a 3D button; every S-Bahn and U-Bahn line and station on the map (a test, with an S U button to hide it); thinner route lines when zoomed out; the banner clear of the iPhone status bar and address bar; trips start in a freshly loaded page (against "Undo Typing") and survive a reload | ✅ |
| **v0.2.4** | Trip screen fixes on iPhone: the map resized after the reload, no automatic zoom into text fields | ✅ |
| **v0.2.5** | The train to take is wider than the bike legs and the network; bike route in indigo blue | ✅ |
| **v0.2.6** | S-Bahn and U-Bahn lines and signs disappear together, only when zoomed out to the towns around Berlin; bigger signs; no road number shields | ✅ |
| **v0.2.7** | S-Bahn and U-Bahn network as in Google Maps: thin lines first, small signs only when zoomed in | ✅ |
| **v0.2.8** | Saved places (below): Home, Work and own places as one-tap choices under the address fields, each with an icon, shown on the map, and easy to manage | ✅ |
| **v0.2.9** | Saved places after a real iPhone test: edit the address of any place, New place in the sheet, all emoji inside the app, lists that fold, centred map icons, no more Home → Work buttons, map credit off the panel | ✅ |
| **v0.2.10** | Saved places, second iPhone round: changing a list's icon changes every place in it, a smiley button opens all emoji, swipe left to delete with a Yes/No question | ✅ |
| **v0.2.11** | Feedback from real rides (below): the trip ends by itself on arrival, a countdown to the next step, the screen stays on, the first automated tests. Went live together with v0.2.12 | ✅ |
| **v0.2.12** | Find route always answers, one tap on a saved place sets the destination, only your own train's line on the map during a trip | ✅ |
| **v0.2.13** | Swipe right to copy an address, a question before a list's new icon replaces the places' icons | ✅ |
| **v0.2.14** | A different trip banner for each moment: green riding, blue waiting at the station, dark on the train with the stops left, orange when it is time to get off (below) | ✅ |
| **v0.2.15** | From the owner's second ride (below): the time on the train comes from the position on the line ("2 stops · 3 min"), copying through a Copy button, a blue dot on the planner map, short station names | ✅ |
| **v0.2.16** | Departures, moved up from v0.3.1 (below), and route legs that expand: a bike leg zooms the map, a train leg shows its stops and the next departures, cancelled ones struck through. A small weather indicator on the map | ✅ |
| **v0.2.17** | Weather through our server, as decided (P10); the planner opens around the rider after a trip | ✅ |
| **v0.2.18** | Trip bugs from real rides (owner, 2026-11-14 and 18): the trip is lost after switching to another app and back; the train line drawn two or three times side by side; a re-route while the rider was on the train | ✅ |
| **v0.2.19** | Small planner changes (owner, 2026-11-18): copy by swiping, with no Copy button; the weather chip from the moment the app opens, rain shown from 20% and snow only when it is forecast; station names on hover or tap (asked 2026-11-14); the stops of your train named along the line when zoomed in during a trip, as in Google Maps | ✅ |
| **v0.2.20** | Optional fixed places beyond Home and Work: School and Gym, switched on and off under "More fixed places" (owner, 2026-11-18) | ✅ |
| **v0.2.21** | Import a shared Google Maps list by its link, from an Import button in the list editor, with a preview before saving and the choice of keeping the list's icon (owner, 2026-11-18: "as soon as possible"). Google has no official API for lists: the app reads the same data the shared page loads, through our server, two requests per import and 50 imports a day. It may break or go against Google's terms; the owner accepted that. Apple Maps when the owner has a Guide link to test | ✅ |
| **v0.2.22** | Trip history (owner, 2026-11-18): from where to where, date and time, km by bike and by train, and time saved against the same trip by train and on foot, with weekly and monthly totals, kept only on the phone. Next.js 16.4.6 | ✅ |
| **v0.2.23** | Cancelled trains (below): a leg Transitous marks as cancelled is struck through and cannot be started; the BVG is checked at Start and once near the station, with a red banner and New route. No automatic re-route | ✅ |
| **v0.2.24** | A hint when a bike leg goes a long way around a station (§14), until the router can push the bike through it. A cobblestone warning (below): the metres of cobblestones on each option, from OpenStreetMap, and the option with fewer cobblestones first when it arrives at about the same time | ✅ |
| **v0.2.25** | From the owner's first iPhone test (2026-11-19): importing works with the text Google Maps' Share pastes (the list name before the link); Work can be switched off like School and Gym, so only Home is fixed; S and U centred on station signs; "Route here" on the station card | ✅ |
| **v0.2.26** | Bike only, for the whole trip by bike (up to 3 hours). A "Fewer cobblestones" option from BRouter (brouter.de, a profile that avoids sett and cobblestones) when a bike leg has 300 m or more of them; before a train it must still catch the same train. Up to 150 BRouter calls a day; its start and end points go to BRouter, which keeps them for two weeks | ✅ |
| **v0.2.27** | History as in bike-rental apps: each trip with a small drawing of its trace, and a detail screen with a map. The trace stays on the phone, for the newest 100 trips | ✅ |
| **Before v0.3** | Explain the commute-home anomaly (§14): done, the bike routing cannot cross a station on foot, an upstream limit. More automated tests for the route and trip logic: 57 (PR #31). The owner reports that times were right on the routes they rode (2026-11-07), without logged numbers. The 3 acceptance-test routes are chosen when v1 is ready | ✅ |
| **v0.3** | The three profiles side by side (P3): Fastest, Least cycling (its own `/plan` call with rides of up to 5 min to and from the trains) and Most cycling (which can be the ride all the way); each card with its label, what differs from Fastest, its cycling minutes and transfers, then "Other options". "Show first" remembered on the device. Two `/plan` calls per search, 630 Transitous calls a day at most | ✅ |
| **v0.3.1** | Departures from the map (below): a tap on a station opens a sheet with its next S-Bahn, U-Bahn and regional trains, with the line, direction, minutes to go, delay, platform, cancellations and whether bikes are allowed (a red "No bikes" only when the VBB's timetable says so, R3), Refresh and Load more. One call per tap, never on hover or during a trip | ✅ |
| **v0.3.2** | The route list, from the owner's iPhone test (2026-11-20): closing a train leg no longer leaves an empty block on the iPhone (a WebKit layout bug with the leg's colour bar); route cards start compact after a search, a tap opens one with Start and its legs and a second tap closes it, one open at a time; the Fewer cobblestones option no longer repeats its source's profile label | ✅ |
| **v0.3.3** | Platforms (owner, 2026-11-20): "Platform 2" as a badge in each train leg of the route, in place of the operator's name; "get off at … · Platform 1" when known; the platform in the trip banner while waiting and on the way to the station; "Pl. 2" as a badge in the station sheet and the leg's departures; a moved train in amber, "Platform 3 (was 1)". From Transitous, and in the banner from the BVG check already made at Start and near the station (R3) | ✅ |
| **v0.3.4** | The platforms Transitous lacks, in the route view too (R3): when a route card is opened, each of its trains without a platform is asked about at the BVG, once in two minutes, with its own limit of 200 calls a day; nothing on Find route or for compact cards. The badge appears when the answer arrives; on any trouble the card shows what Transitous gave | ✅ |
| **v0.3.5** | An opened train leg reads as a ride from A to B (owner, 2026-11-20): "3 stops before you get off" over the stops on the way, the get-off station last in bold with its time and platform, and "Operated by …" at the bottom instead of the top. Below the line's next departures, "Other trains to …": up to four trains of any S-Bahn, U-Bahn or regional line that go from the same station to the same get-off station with no change, with the line, departure, minutes, platform and arrival, sorted by arrival; the leg's own line is left out, since its next trains are listed just above. Source: one BVG journey search with no transfers (4 to 9 s, platforms and arrival included), chosen over a transit-only Transitous `/plan` (about 4 s, no arrival platform, and it would count against the Transitous budget). Asked only when the leg is opened, kept two minutes, with its own limit of 200 BVG calls a day, the two stations looked up once a day; on any trouble the section is left out | ✅ |
| **v0.3.6** | Trip mode takes any train that goes straight to the same get-off station (owner, 2026-11-20), from the v0.3.5 list of trains, asked once per train on the trip: near its station with the cancellation check, or once it was missed. Waiting: "or S9 in 2 min · Pl. 3 · arr. 10:07" under the banner when another train leaves earlier. Boarded: if the rider moves off the platform more than 2 min from the planned train's departure, at the time another train left, the banner shows that train's line and the trip its arrival. Cancelled: "Your S7 is cancelled · take the S5 at 10:06, Pl. 3", New route still there. On the platform (within 150 m, slower than a train) the rider is never put on the train by the clock alone, and a minute after the planned time the banner shows the next train to the same station. Missed on the way: "You missed the S7 · next: S5 at 10:16". Without a GPS fix the timetable decides as before; a train on another track (U-Bahn instead of S-Bahn) is not recognised. No new Transitous calls | ✅ |
| **v0.3.7** | Four trip-mode fixes from the owner's rides (2026-11-23). On a late train with no fresh fix, the timetable no longer moves the banner on to the bike leg after it ("Ride to <station>" with "Get off now"): a train leg is left only by a fix on the next leg, and before the last 400 m of the line only a fix more than 200 m from it (a stopped train beside a road that a later bike leg takes). Off the route, an imprecise fix (in a station) now counts when it is off by more than its error, and the clock checks every 5 s too, so a new route comes after 20 s even when the phone stops sending fixes; once the 5 new routes are used, the off-route note says so. End and arriving froze the page when the trip's trace had more than 150 pieces (a GPS that jumps a lot starts one at each jump): the trace's simplification looped for ever, so no button answered after it; it now stops when every piece is down to its two ends. Within 30 m of the destination, with a good fix, for 5 s, the trip ends whatever is left of the route, on the last leg or off the route. | ✅ |
| **v0.3.8** | The route list (owner, 2026-11-23). Fastest: arrivals within 2 minutes of the first one tie, and the tie goes to fewer transfers, then less cycling, then S-Bahn or regional train before U-Bahn; Least and Most cycling compare with that winner. When the ride all the way is Fastest, up to three train options arriving at most 20 minutes after it follow under "Other options", by arrival, from both /plan calls. A tram the owner expected was missing for another reason: the search asks Transitous for trips that carry bikes (requireBikeTransport), and the timetable doesn't say that of some tram lines (M17 and 27 drop out in a public test nearby; 60 and 67 stay). Showing them would take a /plan call without that condition, beyond the current budget: left for the owner to decide. | ✅ |
| **v0.3.9** | Trains the timetable doesn't say carry bikes (owner, 2026-11-23). With Bike + train, when neither search found a train and only the ride all the way came back, one more /plan without requireBikeTransport (rail, tram and ferry, never buses, and no ride all the way), with its own daily limit of 40: with the others, exactly the 720 of light use. Cached like the other searches; over its limit or failing, nothing is added. Up to three of its options follow the ride under "Other options", by arrival, at most 20 minutes after it, each marked "Bikes may not be allowed" on the card and in the opened train leg; never a profile, and they can be started. The daily call counter moved to lib/server/transitous-limits.ts, where the tests reach it. | ✅ |
| **v0.3.10** | Weather (owner, 2026-11-21, from Apple's Weather). The map's chip shows the phone's own emoji for the weather now before the temperature ("☁️ 4°"), from Open-Meteo's WMO weather_code and is_day, with a word for screen readers ("Cloudy"); the chance line is as before (from 20%, snow only when snow is forecast within 3 h). In the planner a tap on the chip opens the next hours in one row, as Apple's Conditions strip: "Now" and the next 12 hours, each with its emoji, its temperature and its chance from 20%, and the sunset or sunrise in its place ("16:03 · Sunset"); it closes with a tap outside, ×, or Escape. During a trip the chip stays as it was, with the emoji but no sheet: a sheet over the map while riding gets in the way. The same one call, 30 minutes' cache and daily limit, now with 13 hours and today's and tomorrow's sun times; the answer kept in the browser is about 1.3 KB, under a new key so older answers without hours aren't used. | ✅ |
| **v0.3.11** | History as CSV (owner, 2026-11-21: the bike as a work expense, trips for the Finanzamt). "Export CSV" in History: a period (this month, last month, this year, last year, all) and "All trips" or "Work trips only", then the file, built on the phone with no server and no call. One row per trip, oldest first, in English: Date, Start, End, From, To, Bike km, Train km, Total km, Duration (min), Lines ("S7; U8"), Work trip (yes/no), and a totals row that adds up what the rows show. UTF-8 with BOM, commas, dot decimals to 0.1 km, RFC 4180 quoting, CRLF; a field starting like a formula (=, +, -, @) gets a ' first. Named like "trips-2026-11.csv" or "work-trips-2026-11.csv". On the iPhone the share sheet (Save to Files, Mail), else a download; an empty period says so, with no file. Each trip's detail has a "Work trip" switch, kept with the trip on the device (roadmap's decision). History's kilometres now round half up like the file (2050 m is 2.1 km, not 2.0). | ✅ |
| **v0.3.12** | Whole-codebase cleanup: shared browser request handling, API errors, daily counters, line matching and modal sheets; simpler saved-place ordering. Cancelled requests stay cancelled, malformed list links get the existing validation response, and blocked preference storage keeps the default. Storage keys and schemas, service parameters, quotas, cache times and User-Agent unchanged. | ✅ |
| **v0.3.13** | Trip mode from the owner's rides (2026-11-28). An earlier train boarded, an S8 three minutes before the planned S9 to the same station, kept the S9 on the banner: moving off was only seen from a fix within 150 m of the stop (the rider waited further along the platform), and anything within 2 minutes of the planned train kept the plan. Now moving off counts from anywhere in the station once past it, the train whose departure best explains that moment wins (ours included), and if it was never seen, being on the line at train speed before ours has left picks the train already gone whose timetable puts it nearest; once known it stays. The trip asks the BVG for those trains from 5 minutes before now (not 5 before the planned train), and asks again, 30 s apart and three times at most, when the answer is empty. New routes: no limit of five any more; after 15 s more than 60 m off, or 5 s more than 150 m, at most one every 30 s; the accuracy rule stays; when our server's daily searches are used up, "No new routes available today". Off the route, the banner says "620 m off the route · Finding a new route…" and the time, distance and arrival go in a straight line to where the route goes on, at the leg's pace, instead of the route's nearest point (often its end: "0 m · Arrive at …"). Short hops: a new route rides all the way when that arrives at most 2 min after the train option; in the planner and in new routes, trains covering under 2 km or 3 stops or fewer go when another option arrives within 5 min, else they are never a profile and come last; a train arriving after the ride all the way is never Fastest. No new kind of call. | ✅ |
| **v0.3.14** | Weather (owner, 2026-11-28). "Feels like" (Open-Meteo's apparent temperature, now and hourly, in the same one call): the chip keeps "🌧️ 3°" on top, with a gray "Feels -1°" under it and the rain or snow line (from 20%) as a third line; the Next hours sheet has a small gray "feels -1°" under each hour's temperature. The chip's emoji and temperature are centred on one line, in the planner and during a trip. In the sheet, the white shapes in the owner's screenshot were the owner's own markings round the missing chances: the hours had a rain emoji but no chance, because Open-Meteo's weather code and its chance come from different models (the recorded answer of 2026-11-23 has showers and rain at 8 to 18%). An hour with a rain, snow or thunder emoji now shows its chance whatever it is above 0; other hours keep the 20% rule, and so does the chip. Answers kept in the browser move to a new key, so older ones without "feels like" aren't used. No new call. | ✅ |
| **v0.3.15** | Rolling on to the next train (owner, 2026-11-28: at S Hackescher Markt the owner let the planned S7 and two more trains go on purpose and boarded a later S3, which also reaches S Ostkreuz; the banner kept the S7 on board). At the station once ours has gone (by the BVG's live time, or a minute past the timetable when the BVG doesn't list it), the banner shows the next train to leave for the same get-off station, with its line, minutes, platform and arrival, and the trip's arrival follows it; at the end of the bike leg to the station too, where it used to go back to riding. No "You missed" and no New route there. Before ours leaves, ours stays the train to take, with an earlier one offered under it (v0.3.6). While waiting with fewer than 2 trains left to come, the list is asked for again every 2 min from 5 min before now, six asks at most per train (each a BVG journey search of the "others" quota), and answers are added to it; a 15-minute wait at a busy station like this one costs one call (six trains in the answer), and at most six. On board, the v0.3.13 detection picks the train taken, now also from where the rider is when ours should already be at the get-off station; the rest of the trip follows its arrival, with no new /plan. Print 12 (1.1 km off the route after riding past S Ostkreuz) can't be explained from one screenshot; a test replays it, and the v0.3.13 triggers find a new route within 5 s. A reroute's search now gives up after 40 s, so one stuck request can't block every later one. | ✅ |
| **v0.3.16** | Batch review of v0.3.13–v0.3.15 (2026-11-28). Waiting anywhere along the platform no longer expires after 15 min; an early train moving through the station counts as boarded. Cancelled trains cannot win boarding detection, and a matching departure observation takes precedence over a later position guess. A replacement train keeps its arrival through the get-off warning and gaps in GPS; unavailable intermediate stop times are not borrowed from the original train. Short-hop filtering retains the usable replacement from Least cycling even when no main-search profile remains. Shared departure identity and arrival ordering, and an unused import removed. Regression tests cover each fix. Request limits, quotas, cache settings, service parameters and stored data stay as before. | ✅ |
| **v0.3.17** | The red warning about a cancelled train ("Your S9 is cancelled · take the S85 at 10:08") and its New route button stayed on screen after the rider boarded a replacement, with the suggested train moving on (found while checking v0.3.16). Once the rider has left on a train, any train, by the boarding detection (moved off the platform, or found on a train by position), both are hidden and the banner is that train's; on the platform the warning stays as before. | ✅ |
| **v0.3.18** | Pausing a trip (owner, 2026-11-29: stopping mid-trip to shop, the trip kept counting). Pause, round at the bottom left of the trip bar, turns the banner gray ("Paused · 12 min", Resume and End). While paused only the blue dot follows GPS; the trip clock and arrival estimate, off-route detection and reroutes, automatic arrival, boarding detection, BVG checks and history distance stop, and the wake lock is released. The pause lives in the saved trip's log (additive fields under `bike.trip`), so it survives a reload. On Resume, off-route counts again from then by the usual rule; if the train to take left during the pause, one BVG ask for the next train to the same get-off station, and a normal reroute (same /plan quota) only when there is none. History and the CSV "Duration (min)" use moving time (optional `pausedMin` on the record). The app never ends a trip by itself because of time: an in-app card "Taking a break? Pause or end this trip" (Pause / End / Keep going) after 5 min standing within 40 m on a bike leg away from the station, or once the trip has run 15 min and 50% longer than planned at Start, pauses left out; Keep going quiets it for 15 min, and back after more than 10 min hidden it asks at once. No system notifications: on iOS a web page can only send them as a Home Screen app with permission, which is v0.6+. | ✅ |
| **v0.3.19** | The CSV for the Finanzamt (owner, 2026-11-29). From and To are street addresses, "Straße Nr, PLZ Ort" (a street with no number is fine), since the tax office can't place "Office" or a person's name; a new last column, Notes, keeps the saved names ("Office → Home") when either end had one, with the same formula guard. History keeps showing names. New trips store `fromAddress`/`toAddress` (optional, additive) at Start: a saved or searched address from its own data, else one reverse geocode of its point ("Your location", a station). Transitous has `/api/v1/reverse-geocode`; our server asks it through `/api/reverse-geocode`, counted with address search (1000/day, no new budget) and cached a day per point. Older trips get theirs when Export CSV opens (before the share tap, which Safari wants straight after a tap): a saved place's address when the name matches one, else the first/last point of the trace looked up once (at most 60 per export, none once the day's searches are used up), else the stored name; found addresses are kept on the trips. This sends a trip's start and end once, which the History note now says (P10 otherwise unchanged). Export CSV also lists the period's trips with a Work checkbox each (pre-set, saved on the trip at once, the same `work` field), plus All work and None. | ✅ |
| **v0.3.20** | Bike legs end and start at the station's street elevator (owner, 2026-11-29: "make it end as close as possible to the elevator"; bikes are banned on S-Bahn escalators, §7), a step towards v0.5 (P6/T3); live status stays with FaSta in v0.5. Data check before building, OSM of 2026-11-29: in a sample of 19 stations (Alexanderplatz, Gesundbrunnen, Südkreuz, Westkreuz and 15 ordinary S/U stations) all 19 have street elevators; 43 of 44 train platforms (98%) get one serving them (an elevator serves a platform at one of its levels within 40 m; the miss, Frankfurter Allee U5, has mismatched level tags and the nearest-elevator fallback is 4 m off); all are reachable by bike within 25 m (Westkreuz through its hall). Area-wide: 791 of 898 OSM elevators reach the street; 373 of 591 rail platforms have one (S-Bahn 161/198, U-Bahn 140/223, regional 72/170; the last two include street-level halts and platforms mapped twice). Transitous gives tracks on S/U departures, matching the OSM platform edges; its stop points lie 0–2 m from the right platform, used when a track is missing. `scripts/build-elevators.mjs` (one Overpass run, offline) writes `lib/server/data/elevators.json` (545 elevators, 374 platforms, 150 KB, server only, ODbL). The server gives each bike leg meeting a train its elevator (by track, else the platform under the stop, else the nearest elevator); a change of trains, trams and stations without one stay as they were. On opening a card and at Start (never on Find route): an elevator within 25 m of the leg's line cuts or extends it with no call; otherwise BRouter (trekking profile) routes only the piece to it, with its own limit of 100 a day and a day's cache per pair of points. Metres and minutes change at the riding pace; a leg that would miss its train (the fewer-cobbles rule), or any failure, stays as it was with the elevator still shown. The push along the platform between elevator and stop stays on the leg, so boarding, arrival and off-route detection work unchanged (tested with the end 100 m from the stop). 🛗 on the map, "Elevator to Platform 5 · Baumschulenstraße" in the leg, "Elevator ahead · Platform 5" with its distance in trip mode. | ✅ |
| **v0.4.0** | Settings, first part (P5; owner, 2026-11-05). A gear next to History opens the sheet; one new key, `bike-project:settings:v1`; nothing stored plans exactly as before. **Bike and speed:** normal bike 13.3 km/h or e-bike (Pedelec, up to 25 km/h) 17 km/h; no S-Pedelec or cargo bike (§7). 8–25 km/h in 0.5 steps, Reset to default, "Times are estimates based on an average speed." MOTIS takes it as `cyclingSpeed` in m/s (13.3 km/h is the 3.69 sent so far), in every /plan and so in its cache key; the app's own minutes (way round cobblestones, the piece to an elevator, and their catch-the-train check) use it too, and trip mode's time left follows each leg's planned pace. The station-detour note has no pace (it compares distances). No new calls. **Trains to leave out:** S-Bahn, U-Bahn, Regional (RE/RB), Tram; never the last one (the sheet points to Bike only). Removed from `transitModes` in the main search, Least cycling, the search without the bike condition (its tram part obeys the Tram toggle) and reroutes. Trip mode never offers a type left out as an earlier, next or replacement train; boarding detection still knows them all. The station departures sheet and the route card's list of other trains show everything. | ✅ |
| **v0.4.1** | Settings, second part: the bike ticket (P7). "My bike ticket": AB, ABC or None (default), no prices. Each route gets the farthest fare zone its trains reach, every stop of every train leg counted (a train through zone C counts), from `lib/server/data/fare-zones.json` (P7, "Chosen"): 19,107 station points after thinning, 5,729 Berlin AB, 2,974 zone C, 10,404 beyond; a stop takes the zone of the nearest station within 300 m, no new calls. AB: "🎫 Zone C: your AB bike ticket needs an extension"; beyond C, any ticket: "🎫 Outside Berlin ABC: check the VBB fare"; None: "🎫 Bike ticket required (zone AB)", or ABC, with the fine, the VBB bike ticket page and a link to Settings. Once per route on the opened card, 🎫 on the compact card when the zones need attention, and once at Start in trip mode (20 s). Passes that include a bike are not modelled (P7). | ✅ |
| **v0.4.2** | Batch review of v0.3.17–v0.4.1. Pausing cancels and invalidates pending reroutes, with a fresh request state on Resume; resumed train choices use the same avoided-type filter as the banner. Restored paused trips defer the time-saved comparison until Resume. Trip mode uses the planner’s in-memory settings even when storage is blocked. Start is guarded throughout its asynchronous work and cancelled when its results or selection are replaced. Elevator cuts project turn instructions onto the line, preserving the right turns and distances between geometry vertices. One CSV export shares its existing 60-lookup budget across period changes, reuses pending answers, stops queued work for the old period and saves completed addresses. Regression tests cover each fix. Storage keys and shapes, service parameters, limits, cache durations, dependencies and generated data stay unchanged. | ✅ |
| **v0.4.3** | Two follow-ups to the batch review. With a type of train switched off in Settings, an opened train leg's "Other trains to …" and its next departures leave that type out, as trip mode's suggestions do; the station departures sheet still shows everything (decision, 2026-11-29). Train metres covered while paused could be counted by the first fix after Resume (the jump from the last position before the pause): Resume now marks the log (`afterPause`), and the first fix that settles keeps the train metres added since then apart per line (`pausedTrainM`), both additive fields of the trip's log under `bike.trip`; History and the CSV leave them out, a train taken wholly while paused counts nothing, across a reload too. The trace still shows the way taken. | ✅ |
| **v0.4.4** | Trip logic from the owner's rides (2026-11-30). **Missed in the station:** reaching S+U Alexanderplatz as the planned S3 left, the banner said "Get off at S Karlshorst" with the dot on the S3 line in the station, and never rolled on. Cause: in the station hall the fixes were imprecise (over 150 m) or stale, and without a fresh fix the trip goes by the timetable, as it must in a tunnel; past the departure that is "on the train", and the dot is drawn on the line within 200 m. GPS jumps along the platform at walking speed can do the same; the elevator end points (v0.3.20) don't. Rule (owner): the trip has the rider on a train, and the latest fix, taken at least 2 min after it really left (BVG live time, else the timetable; another train boarded, its own), puts them within `AT_STOP_M` (150 m) of its boarding stop or 40 m of the station's elevator, accuracy up to 200 m, 3 min or more after it left: missed. Back to waiting, rolling on to the next train as v0.3.15 does, same BVG calls and quotas, with "You missed the S3 · next: S3 at 15:38" and the arrival following it. A move-off after that is matched by departure time, ours included (a held train); a precise fix past the station on the line ends it too. Never between stations or at the next station, never while paused; on Resume the position decides. **Arriving while paused:** paused, within 50 m of the destination with a good fix (≤ 50 m) for 10 s ends the trip, at the time it got there, the pause until then left out; "Your paused trip ended when you reached …" shows once the page is seen. **End:** more than 100 m from the destination (or with no position) asks "End the trip here?" with End now and Keep going; the bar's, the paused banner's and the break card's End alike. **±minutes:** the arrival against the one planned at Start (the route's, or for a ride without trains started later, as much later), "−2 min" green, "+3 min" red, whole minutes, nothing on time; `--early` and `--late` colours for light and dark. No new keys, calls or limits. | ✅ |
| **v0.4.5** | Map and navigation from the owner's rides (2026-11-30). **Elevator marker:** the 🛗 emoji, which iOS draws as a blue square, sat on the S sign at S Karlshorst. Now a round white 18 px chip with a drawn lift, from zoom 16 only. MapLibre draws HTML markers above the canvas, so the chip gives way instead of being drawn under the sign: after each map move (at most 4 times a second while following) it hides when an S/U sign that MapLibre actually placed (our network signs, or the base map's rail stations when they're off) lies within 16 px. The route card's elevator line and the trip banner are unchanged. **Turn banner (Apple Maps style, v0.2.14 colours kept):** a drawn junction (straight, slight, turn, sharp, U-turn, keep left/right, roundabout with its exit number, arrive); the distance big (10 m steps under 100 m, 50 m under 1 km, then km); the street to take as the main text, the action in words only without a name; beyond 1 km a straight glyph with "Continue on <street>"; a slim "Then" strip when the next manoeuvre follows within 150 m. Our routers return only the route, not the side streets of a junction, so stubs show only where known (a fork's other branch, a roundabout's ring). BRouter's own keep, U-turn and roundabout hints (exit number) are now read. **Print 02:** the start was snapped onto the far carriageway of a dual carriageway, one-way the wrong way, so the route went down to the junction and back up the other side: that snapping is upstream (Transitous' street router). Ours: Transitous labels every way piece CONTINUE, and we merged pieces with the same street name, so the U-turn onto the other carriageway of the same street was never said, and the next instruction was 2.2 km away. Now a same-name piece starts its own instruction where the line turns 60° or more; two same-side turns within 40 m that reverse the heading are one U-turn (`turnAt` says U-turn from 160°). **Zigzags:** Transitous builds a train's shape from one piece per pair of stops, each ending at the stop's own point, so the line stepped sideways at every stop; those jogs (within 60 m of the stop, up to 45 m sideways, adding at least 8 m) are cut and the stop markers projected onto the line. On streets, a manoeuvre is dropped (merged into the instruction before) when the line comes back to its heading within 40 m, less than 15 m to the side: the road-to-cycle-track moves. **Trembling arrow:** the arrow was drawn on the route within 25 m and at the GPS position beyond, so fixes around 25 m off jumped between the two, by as much as the distance off; at a walk the GPS course also turned it. Now snapping holds until 40 m (260 m on a train), moves smaller than the fix's accuracy (up to 50 m) are ignored at a walk, a light smoothing, the GPS course gives the heading from 2.5 m/s and the compass again below 2 m/s, turns under 8° ignored. A fix with no speed is never treated as slow. No new keys, calls or limits. | ✅ |
| **v0.4** | Settings, shipped as 0.4.0 and 0.4.1 (P5, P7; owner, 2026-11-05): a gear in the planner opens one sheet, kept under `bike-project:settings:v1`. Bike type (normal 13.3 km/h, e-bike 17 km/h) and an average speed of 8–25 km/h used by every /plan and the app's own minutes; S-Bahn, U-Bahn, Regional and Tram can be left out of every search and trip suggestion, never all four; "My bike ticket" AB / ABC / None with zone-C and beyond-ABC warnings, once per route and once at Start. Still to consider: a maximum cycling time; a warning about cobblestones. | ✅ |
| **v0.5.0** | The elevator modes from OpenStreetMap (P6, T3; owner's roadmap, 2026-11-30); no new calls. **Setting "Elevators":** Required / Preferred / Doesn't matter, an additive field of `bike-project:settings:v1` (`elevators`, with `elevatorsByHand`); an e-bike defaults to Required, a normal bike to Doesn't matter; changing the bike resets it only if it was never chosen by hand; settings stored before keep the bike's default. **Data:** `scripts/build-elevators.mjs` now writes every S-Bahn, U-Bahn and regional platform with how a bike gets there, from one Overpass run (OSM of 2026-11-30): *elevator* (one from the street serves it, directly or chained through a mezzanine within 150 m), *step-free* (level 0, or wheelchair=yes and no elevator found: a ramp or street level; also catches a few underground platforms whose elevator OSM places beyond our 40 m), *stairs* (wheelchair=no, or a level other than the street's with nothing serving it), *unknown* (neither level nor wheelchair tagged, or not in our data). S-Bahn 198 platforms: 165 elevator, 25 step-free, 4 stairs, 4 unknown. U-Bahn 223: 166 elevator (140 before; 26 from two obvious misses: an elevator from the street within 40 m whose level tag is off by the station's convention, -1;0 at a platform tagged -2, serving no platform at its own levels, and mezzanine chains), 25 step-free (the U5's surface stations from Wuhletal to Hönow, and a few underground ones tagged wheelchair=yes whose elevator lies beyond 40 m), 32 stairs (Afrikanische Straße, Borsigwerke, Paulsternstraße, Westphalweg, …), 0 unknown. Regional 186: 78 elevator, 45 step-free, 6 stairs, 57 unknown (halts outside Berlin rarely tag level or access; unknown never drops a route). 552 elevators, 210 KB, server only. **Which stations:** boarding, getting off and each change of an S-Bahn, U-Bahn or regional train; trams, buses and ferries are at street level. A change on the same platform needs nothing (across it); otherwise both platforms reachable from the street, or an elevator linking their levels; else the worse of the two. Each route carries its `stations`. **Ranking** (client, before the profiles, so Fastest is the fastest allowed; planner and reroutes alike): Required drops a route with stairs, and if every route would go shows the best with "⚠️ No elevator at X (Platform 2)" in red; Preferred moves it below the others unless it arrives at least 10 min earlier than the best without, always with "⚠️ Stairs at X"; in both, a route with one more transfer stays above one with fewer only when it arrives at least 5 min earlier (each transfer is another elevator to find); "Elevator unknown at X" as a note, never a drop. **Display:** the lines in the opened card, ⚠️ No elevator / ⚠️ Stairs on the compact card, a red stairs chip on the map at such stations (the v0.4.5 chip: from zoom 16, giving way to station signs), the warning once at Start for 20 s (as the ticket line); Doesn't matter shows "Elevators not checked · Settings" once under the list. Never the escalator (§7). Changing the mode searches again. | ✅ |
| **v0.5.1** | Batch review of v0.4.3–v0.5.0: use GPS capture time for missed-train detection (WebKit gives `position.timestamp` in microseconds: normalised, and a time more than 10 min from the page clock falls back to when the fix arrived); keep short real turns and U-turn crossings, nearby street corners, explicit fork hints and real train bends during geometry cleanup; retain the GPS heading when speed is missing; apply short-hop filtering before the elevator transfer comparison; Required fallback trains respect an accessible primary route, and Preferred keeps demoted fallback trains within the existing three-train limit. Reuses the profile and short-hop rules and removes an unreachable reroute fallback. Regression tests for every fix; TypeScript and all tests pass in the default timezone and UTC. Storage, service parameters and limits, dependencies and generated data stay unchanged. | ✅ |
| **v0.5.2** | Live elevator status from DB FaSta (S-Bahn and regional stations; DB InfraGO, CC BY 4.0, credited in the footer). Our server asks FaSta v2 on the DB API Marketplace (`/facilities?type=ELEVATOR&area=…`, headers `DB-Client-Id`/`DB-Api-Key` from `DB_CLIENT_ID`/`DB_API_KEY`, server only, never logged) once for our whole area, keeps it 5 min, and only when something needs it: a route search or new route (asked alongside Transitous, never for Bike only) or a trip's check; never on a timer. Its own daily limit, 400 (`lib/fasta.ts`). No keys, over the limit, an error or more than 4 s: no status, exactly as v0.5.1, nothing shown; after a failure, no new try for a minute. If FaSta refuses `area`, it is asked for all of Germany and filtered here. Matching at runtime, not in a file: each FaSta elevator goes to our nearest street elevator within 30 m, one to one, closest pairs first (`lib/elevator-status.ts`); elevators.json stays as built. A platform hangs on the elevators on it (within 12 m of its outline at its level, else 40 m, else all linked to it): in big stations every street elevator is linked to every platform through the hall (Ostkreuz: 12 each), and only the ones on the platform count. Every one of those INACTIVE: the platform counts as stairs (Required drops with the existing fallback, Preferred moves down, Doesn't matter ignores it; reroutes the same), "⚠️ Elevator out of service at X" instead of "Stairs at X" on the card, at Start and on the compact card, and the elevator chip crossed out on the map (tap: DB's text). One of them working: the bike leg goes to one that works. UNKNOWN or no match: OpenStreetMap's state, never dropped. During a trip in Required or Preferred, waiting for the train or on it, the stations ahead are checked at boarding and every 5 min (`POST /api/elevator-status`), never while paused: a get-off or change station newly out of service shows a banner line and New route, never a new route by itself. `GET /api/elevator-status` says whether FaSta answers, how the match goes and why the last request failed, without the keys. On production (2026-11-30, `area` accepted): 296 FaSta elevators in our area, 18 out of service; 251 lie within 10 m of one of ours. Matched at 30 m: S-Bahn 235 of our 328 elevators (72%), regional 118 of 158 (75%), U-Bahn 44 of 236 (shared stations only); 50 m would add 4 and 7. Ostkreuz 12/12 (1–7 m), Südkreuz 11/11 (0–1 m), Gesundbrunnen 5/8, Alexanderplatz 2/4. 12 platforms were out of service that day, among them S Frankfurter Allee tracks 1/2: a search from S Gesundbrunnen there gave the S41 option "stairs, out of service" and the U8+U5 option by elevator. DB's text "not available" adds nothing and is left out. Known limit: an elevator inside a station (hall to platform) is matched only when it is one of our street elevators. U-Bahn stays "has elevator, live status unavailable" (§8 R1). | ✅ |
| **v0.5.3** | The app is called Velobahn (owner, 2026-11-30): the page title, the home-screen name (`apple-mobile-web-app-title` only; `capable` stays off, so a saved icon opens as before), the header and the README. Not renamed: the repository, the Vercel project and address, `package.json`'s name, the storage keys, the CSV file names and `APP.name`, which only feeds the User-Agent (renaming that waits for the owner). There is no web app manifest, and none was added: its `display` would change how a saved icon opens. Spoken get-off alerts on trains (`lib/spoken-alerts.ts`, `lib/speech.ts`): "Get off at the next station, Ostkreuz." when the banner turns to "Get off at the next stop" (the train has left the stop before; with none in between, as soon as it leaves), and "Get off now, Ostkreuz." when it turns to "Get off here"; each at most once per ride, a change of trains included. A ride is the train leg and its last miss: after a miss the next train is said again, and a new route's other train too. Never while paused (Pause also stops the voice), never after the trip; a hidden page waits, and a phrase more than 60 s old is let go. English, a British voice when the phone has one, without "S+U" (read "S plus U"). A buzz on phones that can (not iPhones). An iPhone speaks only after the page has spoken in a tap: Start, Resume and the trip screen's first touch say nothing, silently. Settings: "Spoken alerts", on by default (stored only when off, so settings from before have it on), with Test ("Get off at the next station, Ostkreuz."); without a voice in the browser, no switch. | ✅ |
| **v0.5.4** | Where to board (owner: "which platform to wait at, and how far along the train to stand, based on the elevator"). Each S-Bahn and U-Bahn train of a route says "Board at the front / in the middle / at the back", beside its platform on the route card's train row and on the waiting banner ("Platform 2 · Board at the front"). Computed on our server from data we already had (`lib/boarding.ts`), no new calls and elevators.json unchanged: the long axis of the get-off platform from its OpenStreetMap outline (main direction of the outline, sampled every 2 m), the elevator's place along it from 0 to 1, the axis turned so that 1 is the end the train arrives towards (its last 120 m of line), and thirds (under 1/3 the back, over 2/3 the front). The elevator is the one the next ride starts from (already the working one, v0.5.2) when it stands on the platform; one off the platform (through the hall) or a change of trains to another platform uses the platform's own elevators that work, and only when they all give the same third. Nothing when unclear: no outline, a platform under 60 m or not 4× as long as wide (Ostkreuz's ring outline), a train not running along it, an elevator more than 40 m from the platform (closer, beyond an end, it counts as at that end: Landsberger Allee's bridge), a change across the same platform, or no elevator. Not for regional trains: they stop at different places along platforms up to 430 m (Südkreuz, Hauptbahnhof), so only S-Bahn and U-Bahn trains on platforms up to 230 m, which stop at the front end (short trains too, so the third still names the nearest part). Checked on real searches: Südkreuz S2 front going south and back going north (elevator at 0.89/0.11), Alexanderplatz back going west and front going east (0.04/0.96), Friedrichstraße middle (0.42/0.58), Gesundbrunnen middle (0.35), Hauptbahnhof S-Bahn middle (own elevators 0.46 and 0.58), Frankfurter Allee S41 front (0.91), Landsberger Allee back (0.0), Beusselstraße back/front (0.33/0.67, on the boundaries); Ostkreuz both levels nothing (no clear axis above; below, its own elevators disagree). Against OpenStreetMap geometry only, not imagery. | ✅ |
| **v0.5.5** | Batch review of v0.5.2–v0.5.4: FaSta diagnostics emit only fixed failure labels or our HTTP status; matching resolves distance ties by equipment ID, uses each equipment once and leaves conflicting duplicates unknown. A linked transfer respects a platform outage, while a same-platform transfer stays step-free. Boarding direction uses exactly the final 120 m of geometry, independent of sparse segments or earlier loops, and broken exit elevators cannot decide where to board. Speech cancels on hide, setting off, End and arrival; a phrase cut off half said by hiding is said again on return, still within its minute; no silent priming while paused or ended. Elevator requests abort on Pause, End and unmount, ignore late answers, continue through the get-off banner and refresh changed map details. Reuses the request timeout helper and centralises trip-stop cleanup. Regression tests for every fix; TypeScript and all tests pass in the default timezone and UTC. Storage, service parameters and limits, dependencies and generated data stay unchanged. Known limitation left for a storage-compatible follow-up: spoken-alert and missed-ride history are in memory, so reloading can repeat an alert. | ✅ |
| **v0.5.6** | Portfolio pass: README, architecture, CI, licence. A README for a first-time reader (what the app does, why, how it is built and why each choice), `docs/architecture.md` (components, the trip states, data builds, caches and daily limits per service, fallbacks, testing), `CHANGELOG.md` (the version list moved out of the README), screenshots from a real search between public places in WebKit at 440 px (`docs/images/`), CI on every pull request and push to main (`tsc`, `npm test`, `TZ=UTC npm test`), and a view-only licence (all rights reserved). The repository is `velobahn` (2026-12-01) and so is `package.json`'s name; storage keys, service limits and the User-Agent's name stay. Fixtures and comments that pointed at personal places now use public ones. No change to what the app does. | ✅ |
| **v0.5.7** | The README's visuals, redone (owner: the screenshots should look like the app on his phone, in dark mode; and a demo video). Captured from the production build in WebKit, dark mode (`prefers-color-scheme`), 440 px at scale 3, replaying a real Transitous answer (Brandenburger Tor → Schloss Charlottenburg, a weekday at 08:30) with the GPS moved along the route's own geometry: the planner, an opened route, the turn banner, waiting with "Board at the back", "Get off at the next stop", an elevator out of service (a mocked FaSta answer), Settings and History, each in a plain phone frame (WebP, 46–142 KB). `docs/media/demo.mp4`: 40 s, H.264, 6 MB, from search to History, with captions and the spoken phrases written out; `docs/media/demo.webp`: a 20-second loop that plays in the README, linking to it. Dark mode switches the panels, cards and sheets; the map keeps OpenFreeMap's light "liberty" style, as on the phone (a dark map style exists; switching is a product decision, not made here). No change to what the app does. | ✅ |
| **v0.5.8** | The new address, velobahn.app (owner, 2026-12-03; www redirects to it; the first address stays in production without a redirect, because riders' data lives on it). **User-Agent:** `Velobahn/0.5.8 (contact: hello@velobahn.app)`, approved by the owner; the data-build scripts send `Velobahn (contact: hello@velobahn.app)`. No call limits, quotas or request parameters change, so the BRouter profile's comment keeps "bike-project" (the profile text is sent to BRouter). **Move my data** (`lib/move-data.ts`, `components/MoveData.tsx`): `localStorage` belongs to one address, and an iPhone's home-screen app has its own, so the move goes by a code copied and pasted on the phone, never by a URL or a server. On the first address only, Settings' last part "New address" has "Move my data to velobahn.app": one code with the stored keys (settings, saved places, history, first route profile, Bike only, the map's 3D and S/U switches) as compact JSON with `v: 1`, deflate-raw where the browser has `CompressionStream`, base64, prefixed `velobahn:z:` (`velobahn:j:` uncompressed). It goes to the clipboard (a box to copy by hand if the clipboard refuses) and velobahn.app opens in a new tab. The trip in progress and the weather cache are left out. On velobahn.app only, "From the old address" has "Paste data from the old address": the clipboard where the browser allows, else a box. Before writing it shows what the code holds ("4 saved places · 4 trips · settings") and what is already there ("1 trip is already here and stays as it is."), then "Add them here". Reading uses the app's own parsers: a key of the wrong type, a damaged or truncated code, or another format makes the whole code invalid ("This isn't a whole Velobahn code…"), a later `v` asks for a reload, and nothing is written. Adding merges and never replaces: trips by id, saved places by id or by the same name within 30 m (the import's rule), lists by id or name, fixed places only where empty. Settings and the small choices come over only where the new address still has the defaults, stored or not, because the map stores its two switches on first load. Leaving Settings after adding reloads the page. On the old address, after a copy, the planner shows "Velobahn now lives at velobahn.app. Your data was copied there." with ×; it stays closed. The old address can't see the new one (no server, separate storage), so the line follows the copy. Keys and shapes unchanged; one new key, `bike-project:moved:v1`, on the old address. README: the Live link is velobahn.app, the old address named once. | ✅ |
| **v0.5.9** | Accessibility pass (2026-12-16). An audit at 440 px in light and dark mode scored 14/20 and found blue text at 3.9:1 in dark mode, an unstyled Test button at 1.04:1, controls of 29–39 px for a gloved thumb, a trip banner that made VoiceOver repeat itself on every GPS fix, and pinch zoom blocked on Android. The design decisions are in `.impeccable/design-decisions/2026-12-16-audit-fixes.md`: a separate `--accent-text` token, one base `.pill`, `color-scheme: light dark`, 44 px targets on the trip screen and sheets and 40 px in the planner, an opaque map-credit box, the S sign at #007a44, and a hidden live region that speaks one sentence per new instruction (`lib/trip-announce.ts`), never the distance. A design review of the result added five colour fixes and re-announcing an identical sentence. Not yet checked: real GPS, VoiceOver and the iPhone. PRODUCT.md added | ✅ |
| **v0.5.10** | Route fixes from the owner's rides (2026-12-04 and 2026-12-16), each reproduced on a real Transitous or BRouter answer between public places, each with a regression test. **Short hops:** a train of up to 3 stops is a short hop only when riding there is as fast (its line's length, or the ride to the next train ×1.3, at the rider's speed from the bike legs, plus 2 min to the platform); before, stops were summed over all trains, so a one-stop tram ahead of a long S-Bahn ride was kept and a 5.6 km S-Bahn ride that beat riding was dropped. Under 2 km of train in all is still a short hop. **Staying on** (`lib/later-stop.ts`): when the same train (line, departure, boarding stop) reaches a later stop where less riding follows, that option replaces the earlier stop if it arrives at most 1 min later and rides at least 2 min less, or is added after it if it arrives at most 5 min later and saves at least 2 min and at least as much riding as the lateness; never a copy of an option already found. No extra Transitous calls: both searches' answers are the pool. **Card order** (owner; replaced in v0.6.2 by Fastest, Least, Most first): train options arriving within 15 min of the earliest one that isn't a short hop or cancelled, by cycling, least first; the later ones under "Other options" by arrival, short hops and cancelled trains after them; Bike only last. Every card but Fastest's says how it differs from it. The labels and which options show are unchanged. "Show first" becomes "Select route" (design): it selects the card with that label, no reordering; same storage key and values. **Leaving by an elevator:** BRouter's piece joins the leg's line where the whole ride looks shortest (straight line ×1.3 plus the line on), not where the line passes nearest, which for a line leaving round the far side of the station was the platform itself. **Dirt tracks** (`lib/rough-ways.ts`): Transitous' bike profile can't be changed and its routes may follow an unpaved track; access=private ways it already avoids. Rough: a track, path or bridleway with an unpaved surface (fine gravel and compacted aren't), or a grade 3–5 track with no surface, without bicycle=yes|designated|permissive and not tagged smooth (excellent, good, intermediate). `lib/server/data/rough-ways.json`: 17,729 Berlin ways, 72 KB, server-only. A leg with 50 m or more gets the cobblestones' single BRouter request (the most cobbled leg first, else the roughest), kept if it halves the rough metres and saves 50 m without 300 m more cobblestones or 50 m more rough ways; the card says "Avoids dirt tracks · +1 min". On 21 public searches BRouter was asked 8 times, all for cobblestones as before; the rough trigger alone would fire on 1. BRouter profile: `unpavedPenalty` 1.0 → 2.0, the only change (a grade 3 dirt track costs 4.5 instead of 3.0, a path without a surface 9 instead of 5); BRouter's current trekking profile dropped that setting, so our source is kept as `scripts/trekking.brf`. Not reproduced: one screenshot's exact search (its start is unknown). Still open: the get-off alerts and the train actually boarded (next version), the desktop popups. | ✅ |
| **v0.5.11** | Trip fixes from the owner's rides (2026-12-04 and 2026-12-16). **Get off** (item 9): `tripMoment` said get off by the planned arrival alone (90 s before it, or the last stop passed by the clock), so a later train underground was told "Get off here" two stops early. Now one rule, `gpsOf`: a *firm* fix, under 20 s old and within 100 m, past the last stop before the station, or, with no stop list, within 800 m or 90 s of it by where the train is; "here" within 200 m. Banner, voice and screen reader all follow the moment; with no firm fix (tunnel, back from the background) nothing is said. The 30 s / 150 m fresh fix that draws the rider on the route is unchanged. 800 m was dropped for lists with stops: at U-Bahn spacing it fired a stop early. The stop count needs the same fix (roadmap): by the timetable, "3 stops" on a later train is the same mistake, quieter; without it, "17 min · arr. 15:45". Eight tests held the old rule ("warn at the planned time, early rather than late") and now hold the new one. **Stayed on** (item 10): off-route checks never run on a train, so past the station the banner kept "Get off here". A firm fix at train speed 500 m past it asks once per train for a new route from the next S/U station (the one the train stands at, else the nearest ahead within 4 km, from `public/transit-berlin.json`, already loaded for the map), for the time the train reaches it at 12 m/s; with none, from where the rider is. **Another train** (item 11, option A): a firm fix at train speed 300 m off the train's line, beyond the fix's accuracy, out of the boarding station and not within 500 m of the get-off station, goes the same way; the direction comes from the fix before. Transitous gives train legs as track shapes (an S5 leg with 4 stops: 126 points), so the distance holds. One Transitous plan call each, within the existing reroute limit; no new endpoint. Considered and left: `/map/trips` and the BVG radar (positions interpolated from the timetable, not vehicle GPS, and a new limit); asking "Which train are you on?" at move-off (option B) waits until the owner has ridden with A. | ✅ |
| **v0.5.12** | Review of v0.5.5 to v0.5.11 (ab8aaba..03cf66c), started by a fresh reviewer and finished by the developer when it stopped at a permission prompt. Ten fixes, each with a regression test: another train subtracts the whole fix accuracy before the 300 m (the rule already said "beyond the fix's accuracy", but fixes of 50 m or better subtracted nothing); a next-station lookup is dropped after pause, End, a new route, unmount or once its fix is no longer firm, and frees the train's guard when no request starts; automatic train reroutes keep the 30 s gap between new routes; history dates must be strings before they are parsed (a hostile object threw and failed the whole paste or load); saved places keep only the fields of a place; a cancelled train can't be the later-stop extension; with Arrive by, staying on must arrive by the time asked for; the planner's time and the station clocks are Berlin time on any phone (as the weather already was); the nearest of overlapping station points is chosen whatever the file order; the stop count is worked out only from a firm fix, and the two route sorts share one tie-breaker. **Dropped:** using the raw capture time for GPS confidence: the trip asks for fresh positions only (maximumAge 0), and a time far from the page's clock is deliberately not believed (b5c85c5, "another clock"), so a slow phone clock or a GPS-stamped fix would have silenced every alert. **Left:** the once-per-train reroute guard lives in memory and resets on a reload; keeping it would need storage. *Fixed in v0.5.17: kept with the saved trip.* No keys, limits, thresholds, request parameters or visible strings change. | ✅ |
| **v0.5.13** | The bike ticket's dates (owner, 2026-12-03; roadmap spec 2026-12-17). The monthly VBB bike ticket doesn't renew, and the app couldn't tell an ended one from a valid one. Settings → My bike ticket, with AB or ABC: optional "Valid from … to …" (Berlin calendar dates, both or neither); a new start fills the end by the rolling month: the same date next month, clamped to that month's last day, minus one day (16 Dec → 15 Jan, 1 Feb → 28 Feb or 29, 31 Jan → 27 Feb or 28, 30 Dec → 29 Jan), as the printed ticket runs. "Valid until Sat 2 Jan · 12 days left", counted inclusively (the last day says "1 day left"). In the planner from 3 days before the end: "Your bike ticket ends on X", with ×; after it: "Your bike ticket ended on X. Bought a new one?" with "Yes, from today" (the rolling month from today), "Not now" (ticket none) and ×. "Add a reminder to my calendar" builds an .ics on the phone, no server: an all-day event on the last day with an alarm the day before. A trip starting after the end says "🎫 Your bike ticket ends before this trip (X)" in the card's ticket line (the zone chip stays zones only); an ended ticket counts as none for the zone warning. Storage: `ticketFrom` and `ticketTo`, optional, in the existing settings object, sanitized on load (a half pair, an impossible date or from after to is dropped); no new or renamed keys. Not yet checked: what iPhone Safari does with the .ics (the owner checks on velobahn.app). | ✅ |
| **v0.5.14** | A backup of the rider's data (owner, 2026-12-17, after losing the whole trip history: no release changed the history key, so the likeliest cause is cleared storage, such as a deleted home-screen icon, which on iOS deletes that web app's storage). No server, no account. **Settings → Backup**, above the move group, on every address: "Save a backup" builds `velobahn-backup-YYYY-MM-DD.json` (Berlin date) with the move code's content and format version (`lib/move-data.ts`: `collect`, `toPayload`; plain JSON, not the clipboard's base64), its settings carrying the backup's date; the share sheet where `navigator.canShare` takes the file, else a download (`lib/share-csv.ts`, now with a file type); a cancelled share keeps no date. "Restore from a backup" reads a picked `.json` through the paste's own check and merge (`fromPayload`, `planMove`, `applyMove`): it adds, never replaces, with the same "Added: …" and "Nothing new" messages; "This isn't a Velobahn backup.", "This backup is from a newer Velobahn. Reload this page and try again." and "This backup holds no saved places, trips or settings." (no trips or places, default settings and map choices) otherwise. After a paste or a restore the planner reloads its settings, so a change made before Done builds on them. **History:** from 5 trips with no backup or one over 30 days old, "Your trips live only on this phone. Save a backup" with ×, hidden 30 days. **Persistence:** once there is a trip, a saved place or a ticket date, `navigator.storage.persist()` once per page load, where it exists; never awaited, nothing shown or stored. Storage: `lastBackupAt` and `backupReminderClosedAt`, optional Berlin dates in the settings object, sanitized on load; no new keys. Not yet checked: the iPhone share sheet (the owner checks on velobahn.app). | ✅ |
| **v0.5.15** | The BRouter rate for "Fewer cobblestones" (roadmap, 2026-12-17). Measured on 30 searches between public squares and parks in Mitte, Prenzlauer Berg, Friedrichshain, Kreuzberg and Neukölln (Thursday 08:30; 24 Bike + train, 6 Bike only), with the planner's own steps: the round was asked 29 times, shown 21 times, and only 10 shown options rode 300 m fewer cobblestones than the best option already listed. The cause wasn't the 300 m threshold: `legToAvoid` asked for the earliest option with a cobbled leg, in 16 of 23 Bike + train searches one at rank 3–10, while a card near it already rode few. Thresholds of 400 m, 500 m or a share of the leg lost 2–5 of those 10. **A′:** no ask for the cobbles when another listed option that runs has under 300 m of cobblestones and arrives at most 5 min after the option asked about; such an option can't be beaten by 300 m. Bike only always asks; the rough-ways trigger is unchanged. After: 16 asks instead of 29 on the same searches, shown 11 instead of 21, the 10 real wins all still shown. A skipped way round can only be under 5 min sooner than an option listed with under 300 m (in the sample, 3–4 min; one at the same arrival with 226 m fewer cobblestones and twice the riding, kept in a test as documented behaviour). **Back-off:** a failed way round (timeout, network error, 5xx, or a failed or refused profile upload) wasn't remembered, so during a 30 s outage in the measurement each search spent one or two calls. Now the ways round pause for 2 min in memory, as FaSta's 1 min back-off; a 4xx, an answer without a route and the day's limit don't start it, and the elevator pieces are untouched. BRouter request parameters, the profile, the limits of 150 and 100 a day, the 1 h cache and the 6 h profile are unchanged. | ✅ |
| **v0.5.16** | Elevator pieces and BRouter failures (roadmap, 2026-12-17). Since v0.3.20, the piece from a bike leg to its station's elevator was cached for 24 h whatever BRouter answered, so a timeout, a network error or a 5xx counted as "no route" for the day: one short outage could remove the elevator join from routes until the next day, with nothing on screen to explain it. Now only BRouter's own "no route" (a 4xx or an empty answer) is kept for the day. A failure is not cached and starts the 2 min pause from v0.5.15, shared with the ways round the cobblestones: one outage, one pause, at most one call per 2 min. During the pause, no piece is asked; already-cached pieces still answer, and the route keeps the leg as Transitous gave it, with no error. Request parameters, the trekking profile, the limits of 150 and 100 a day, the 1 h and 24 h caches and the 6 h profile are unchanged. | ✅ |
| **v0.5.17** | The once-per-train reroute guard survives a reload (roadmap, 2026-12-17; left open in v0.5.12). Stayed on and another train ask for a new route once per train, but the guard lived in memory: a reload, or an iPhone reopening the page after it was suspended in the background, let the same train ask again, with one more `/plan` call and a second "new route" message for the same mistake. The guard now lives with the trip, not in a new storage entry: the trip saved under `bike.trip` gets an optional `rerouted` list of train keys (`trainKey`: line and departure). A key is saved once the new route was asked, whatever the answer; one refused before asking (the cooldown, a pause) isn't. On load, strings only and the latest 20 are kept, anything else is dropped, and a trip saved before has none and loads as it was. New routes keep the list, and End or arriving removes it with the trip. The 30 s reroute cooldown stays in memory. No new strings. | ✅ |
| **v0.6.0** | Phase 2 starts (roadmap, 2026-12-18; P10, T5): an optional account, an installable app and the bike ticket push. **Account & sync:** Supabase Auth with a 6-digit email code; trips, saved places and lists, and the settings locked on the phone with AES-256-GCM under a key from HKDF over a random 140-bit sync key, so the server keeps a copy it can't read (Frankfurt). Local-first: rounds on opening, 10 s after a change, after a trip and on Sync now, never during a trip; a conflict means fetch, merge and put again. Merge: trips by id; places and lists by id, the last change winning; the settings as one object; deletions as tombstones kept 90 days, under their own key `bike-project:sync-tombstones:v1`, which outlives sign out. The planner's and the map's choices stay each phone's own. Hard daily limits per account in Postgres (1,000 reads, 300 writes); sign out tries one last round (online, at most 5 s); the key fields are password fields, so iPhone Passwords can keep the key. **Installable:** a web manifest (Velobahn, standalone, the dark background) and a small service worker: pages network-first with the cached shell offline, hashed build files cache-first, never `/api/*` or anything cross-origin; versioned caches, no `skipWaiting`, never a reload, so a running trip is never interrupted. On an iPhone in Safari, Settings says how to add Velobahn to the Home Screen, and that the Home Screen app keeps its own data. **Bike ticket push:** "Notify me the day before and on the last day" under the ticket's dates; permission is asked on the tap only. No account: the server keeps the push address, its keys and the end date, and deletes the row when the toggle goes off, the ticket goes to None or its dates are cleared. A daily Vercel Cron (07:00 UTC) sends "ends tomorrow" and "ends today" by Berlin dates, at most once per row a day; a 404 or 410 deletes the row. 30 writes a day per IP, counted in memory, so no IP is stored; only real push services are accepted as endpoints. **Without the environment variables** (Supabase, VAPID, the cron secret), the app behaves as v0.5.17 apart from the manifest, the service worker and the install hint: `/api/sync` and `/api/push` answer 503, and the sync group and the toggle stay hidden. New keys only: `bike-project:sync:v1`, `…:sync-tombstones:v1`, `…:ticket-push:v1`. | ✅ |
| **v0.6.1** | Batch review of v0.5.12–v0.6.0 (2026-12-18). Sync rechecks the active account and trip after asynchronous work, retries merges when local edits arrive during encryption or upload, and writes locally only after a successful upload. Empty saved-place state and unchanged editor saves retain their timestamps. Account deletion requires a confirmed server response. Ticket push changes run in order and clearing dates also unsubscribes; a new SQL migration keeps the daily claim across date edits. The cron uses a constant-time credential comparison. Cache failures no longer break successful online responses, with shared page/file fallback and push unsubscribe paths. Storage formats, approved strings, request parameters, quotas, thresholds and cache times are unchanged; merged migrations are untouched. Regression tests cover the races and the database claim. | ✅ |
| **v0.6.2** | Regressions stay fixed (owner and roadmap, 2026-12-29). An audit of every bug the owner reported since v0.1 reverted each fix commit on a copy of v0.6.1 and ran the tests: the registry is `docs/bugs.md`, one id each. From now on a fix counts only with a test in `tests/regressions/`, one file per id, replaying a recording between public places (raw Transitous answers, gzipped, through our own `plan()` and `rankInMode`), and it must fail when the fix is reverted. Those tests are never deleted, skipped or weakened; only the roadmap retires one (AGENTS.md). `scripts/canary.mjs` asks the live services for the same cases (about 15 calls) for a daily Action. **The owner's prints of 29/12:** a tram or bus of 3 stops or fewer stays only when it arrives at least 5 minutes before riding there, timed from where the rider reached its stop (the push to the stop counts); Transitous' empty stop list on a one-stop ride is kept, so the rule sees it (BUG-062, BUG-078). **Card order (replaces v0.5.10's least cycling first):** Fastest, then Least cycling, then Most cycling, whatever they ride; then the other trains by arrival (those 15 min after the earliest under "Other options"); a ride all the way without a label last, one that is Fastest or Most cycling in its place. Each label on its own route (not the same lines from the same stops at another time); when Fastest rides the most, Most cycling goes to the next route riding the most within 10 min, if it rides more than the option riding the least; Fastest carries a second label only when no other route can (BUG-081). **S-Bahn search:** a third /plan alongside, S-Bahn and regional trains only, no ride all the way; of its routes the main search doesn't have, the earliest of each joins the options: riding a little further to an S-Bahn station and taking the S-Bahn from there, which Transitous' main search drops for a U-Bahn from the nearest station arriving sooner (BUG-076, BUG-077). Its own daily limit, 60; plan 300 → 270 and least 200 → 170 keep the 720. **BRouter:** brouter.de took 5–10 s on 29/12 and, overloaded, refused requests at once with a 400 ("thread-priority-watchdog"); now 12 s per request, one retry after 1.5 s when overloaded, then the 2-min back-off; an overload is never kept a day as "no elevator piece"; the app waits 30 s for the way round, which comes after the options are shown (BUG-075). **Elevators:** a leg joins only an elevator on its platform (OpenStreetMap links to the platforms every elevator in reach, also one in a building 160 m away); one off the platform is shown but not joined with a straight push over 30 m; BRouter's piece is refused when it is more than twice its straight line plus 60 m, or the ride to the elevator more than 250 m longer than Transitous' leg (BUG-079, BUG-080). OSM itself was not changed: the building's elevator is tagged correctly, our join was wrong. **Trip map:** the train taken instead of the planned one is drawn under its own line and colour; the get-off already used its arrival (BUG-082). **Ticket dates** at 16px, and a test that no CSS rule leaves a field under 16px (BUG-083, BUG-013 again). | ✅ |
| **v0.6.3** | The live canary runs daily (roadmap, 2026-12-30). `.github/workflows/canary.yml` runs `scripts/canary.mjs` at 05:00 UTC and on demand, with only `contents: read` and `issues: write` and no secrets. A bug that came back (exit 1) opens one issue labelled `canary`, or comments on the open one, so a failing week is one issue. An outage isn't a regression: the script now watches its own requests to Transitous and brouter.de, and a case that failed while one of them gave a network error, a timeout, a 5xx, a 429 or brouter.de's "busy" is "not checked" (exit 2, a warning on the run). A 4xx other than 429 still counts as a failure, since it means our request broke. Same 15 calls as before. | ✅ |
| **v0.7.0** | BVG notices on the trip (roadmap, 2026-12-30), from a study the same day. **Transitous:** 15 searches between public places, 90 train legs, no alert at all, as VBB's real-time feed has trip updates only; planned works are already in its timetable, so it routes round them (on 12 Jan 2027 no S-Bahn through the north–south tunnel, U8 or U6 instead) without saying why. `mapAlerts` stays for the day the feed has some. **BVG:** with `remarks=true` on the departure board the trip already asks (12 boards, 69 departures), S-Bahn, U-Bahn and tram departures carried only the hint "Bicycle conveyance" (FK); warnings exist (a bus "No Stop" at S Westend), some 20 months old, one copy with German in its English text, attached to both directions. So a notice is a **warning** only (hints and status notes never), for our kind of train (`products`), in force at the planned departure, HTML stripped, one per id and then per summary (the latest change kept), at most 2, 280 characters each. The board asks `remarks=true` for both its purposes, so the cache key and `BVG_DAILY_LIMITS` stay; about 5% more to download, no call more. **Where:** the trip banner, from the check at Start (kept in memory: a reload drops it) and from each train's check near its station: "Notice for the {line} at {station}", the summary, "More" for the text, "Updated {d MMM}", "OK"; one train's at a time, the same ones never twice, gone when the rider is off that train or a new route drops it. Spoken, with spoken alerts on: "Notice for the {line}. Details on the screen.", never the operator's text. An opened card's platform question brings them too, under the leg's Notices after Transitous' alerts. Find route unchanged; no new storage key. Recorded cases FEAT-001…003 (docs/bugs.md). Next, v0.7.1: the replacement bus ("EV") from the same request. | ✅ |
| **v0.7.1** | The replacement bus (roadmap, 2026-12-30). During works the BVG lists the buses that replace an S-Bahn under the line's name, product bus, with the hint "Train replacement bus" (code EV); an S-Bahn-only board doesn't show them, so on 9 Jan 2027 at S Westend the S42 was simply "not found". **Request:** an S-Bahn's board now asks `bus=true` too, in the same one request; the cache key gains "+bus", so a board with buses and one without are never mixed. Measured on 31 Dec for 12 Jan 2027: S+U Zoologischer Garten 9 departures and 15 kB without buses, 35 and 60 kB with them (about 0.1 s more), well under `results=100`; the phone gets the same short answer. **Match:** a bus named like our line, with the EV hint, planned within 5 minutes of our train, either way (a ring line's buses name a station, its trains the ring), and only when our train itself isn't on the board. `findOurTrain` now passes over a departure of another kind than ours, so a bus is never our train: no "running", no platform, no cancellation from it. The answer stays `status: "unknown"` with an additive `replacementBus: true`; "not found" is now neither the train nor its bus. **Where:** the v0.7.0 notice banner, one at a time: "Replacement bus instead of the {line}." and "Bikes may not be allowed." (Transitous said the S42 bus takes none), OK; spoken, with spoken alerts on, "Replacement bus instead of the {line}."; on an opened card, the leg's first notice. S-Bahn only, as specified; U-Bahn replacement buses would need the same on `subway`. No new call, Find route unchanged, no new storage key, `BVG_DAILY_LIMITS` unchanged. Recorded case FEAT-004 (docs/bugs.md). | ✅ |
| **v0.8.0** | "Report a problem" and the usage counts (roadmap, 2026-12-31), from a study the same day; P11 and P12 record what was decided. Everything is hidden or does nothing until the owner's Supabase exists.
- **Report:** `POST /api/report` → `report_claim`, which counts and keeps in one call: 100 a day for the app, 5 per IP a day in memory, no IP stored. The search is rebuilt field by field on the server, so an extra field or a coordinate-like name never reaches the table. The sheet opens from Settings and under the routes; its words are under the box.
- **Counts:** `/api/plan` adds "search", "plan_no_result" or "plan_error:<code>" after its answer (`after()`), with the same answer and calls as before. With the switch on, one beacon at Start → `POST /api/count` → `count_add`.
- **Migration:** one new file, `20261231120000_reports_and_counts.sql`: both tables, both RPCs, the 180-day delete and the nightly station prune by pg_cron. The owner runs it after the three before it. `supabase/tests/reports_counts.sql` checks it.
- **Not yet:** a daily email digest of the reports via Resend, which needs the owner's Resend account and maybe a verified domain. Whether the elevator filter changed a route: the ranking doesn't expose it.
- **Unchanged:** no new storage key (the switch is inside the settings key, so it syncs with them), no cookie, no third-party script, Find route's calls unchanged. | ✅ |
| **v0.9.0** | Polish, part one (roadmap, 2026-12-31): decisions D1–D6 of the design owner's audit of v0.8.0 (`.impeccable/design-decisions/2026-12-31-v0.9-polish/decisions.md`), shipped to the letter, with the copy in D3, D4 and D6 replacing texts approved word for word in v0.8.0. **D1:** a known replacement bus above Start on the opened card, and "Check at {station}" with the planned time instead of "Train in" and "Take the …" while waiting for that train; only the existing replacement flag counts (FEAT-005, next to FEAT-004). **D2:** the trip banner stops 10px above the map toggles and scrolls inside itself; More and OK are pinned inside the notice; More turns into Less; the notice is said once by the trip's announcer, no longer a live region. **D3:** storage notes agree with sync. **D4, D5:** what a report includes, and focus and feedback kept in the sheet, over Settings when opened from there. **D6:** what the usage switch changes. **Unchanged:** storage keys, requests and counts, limits, routing, ranking, card order and the server, apart from the report's display strings. **Review:** the design owner approved after nine fixes (`review-v0.9.0.md` in the same folder). The blocking five: a confirmed train clears the bus warning, no arrival platform for a replaced leg, a line badge that never splits, focus back to the tapped button (WebKit doesn't focus a tapped button), and focus kept while sending. **Next:** v0.9.1, decisions D7–D11, and D12 if cheap. | ✅ |
| **v0.9.1** | Polish, part two (roadmap, 2026-12-31): decisions D7–D12 of the same audit, to the letter. **D9:** black lettering on the nine line colours where white read below 4.5:1 (U3 6.44:1, U2 5.56:1); a supplied colour gets the higher WCAG contrast; cancelled lines not faded; fields outlined in `--muted` (5.12:1 light, 6.99:1 dark); the colours themselves unchanged. **D10:** 44px gear, reminder ×, History, segments, leg rows and sync controls; one 44px "Report a problem" link; six radio groups with one Tab stop and arrow keys (`components/radio.ts`, the buttons' own clicks); `aria-current` on the highlighted route. **D11:** one polite atomic status under Find route instead of a live results section, set by a search only; reduced motion: instant selection scroll, no chevron transition, no fading notes. **D7:** 60px sheet scroll padding, focus on "My bike ticket" from its notification, "Valid from" and "Valid until" in a 344px container query, the ticket switch with a polite "Updating notifications…" and a failure alert (replacing the silent failure), the install hint as information. **D8:** focus through each sign-in step, never on a refresh; one polite working line; errors tied to their field, invalid only for a wrong code or key; "Copy sync key" with a failure alert; Show and Hide; Cancel first in both confirmations; an outlined error pill for the last Delete. **D12:** a collapsed train's "Notices" hint and an opened "Notices" heading. **Unchanged:** storage keys, requests, limits, routing, ranking, card order and the server. | ✅ |
| **v0.9.2** | Batch review of v0.6.2–v0.9.1: bounded streaming request reads; canonical IP counters with a 10,000-entry memory ceiling and no eviction of used quotas; a shared rounded-coordinate check for attachment and station names; notice speech deferred during cancellation and train alerts. BUG-085–088 each have a regression proven to fail without the fix. Existing limits, service parameters, ranking, storage and design remain unchanged. | ✅ |
| **Report digest** | Parked (roadmap, 2026-12-31): a daily email of the reports via Resend, sent by the existing 07:00 cron (no new one). It needs the owner's Resend account and maybe a verified domain (velobahn.app); the recipient would live only in a Vercel variable, never in the repo. Until then, the owner reads the reports in Supabase's table view. | ⏸ |
| **U-Bahn replacement bus** | Parked, waiting for a recording that needs it (roadmap, 2026-12-31). The S-Bahn rule of v0.7.1 (a bus of our line **with the EV hint**) was to be extended to U-Bahn boards only with a real board showing such a bus. Recorded on 31 Dec for Mon 4 Jan 2027 22:30–23:00 at U Weberwiese (`tests/regressions/fixtures/bvg-board-weberwiese-u5-bus-2027-01-04.json.gz`, U-Bahn and buses): the U5 is replaced at night (works 3–22 Jan between Alexanderplatz and Frankfurter Allee), and its buses are named "U5", product bus, direction "Ersatzverkehr Richtung …", but carry **no remark at all**: no EV hint, so the v0.7.1 rule wouldn't see them. Transitous already plans them: from U Strausberger Platz at 22:35 it offers BUS "U5" legs only, at 20:30 the U5 train, so a route never holds a U5 train that the BVG has replaced. Nothing to warn about until Transitous misses a short-notice U-Bahn replacement; then the rule would have to be by name ("a bus named like a U-Bahn line"), not by hint, and that case would be recorded first. | ⏸ |
| **v0.5** | Elevators, shipped as 0.5.0 (the three modes from OpenStreetMap, filtering and re-ranking, avoiding stairs and needless transfers, stairs chips on the map) and 0.5.2 (FaSta live status) | ✅ 0.5.0, 0.5.2 |
| **v0.6 → v1.0** | Installable on the phone (PWA) ✅ v0.6.0, with an optional encrypted account and the bike ticket push; BVG notices on the trip ✅ v0.7.0; the replacement bus ✅ v0.7.1; "Report a problem" and cookieless usage counts ✅ v0.8.0; polish, part one (D1–D6) ✅ v0.9.0; polish, part two (D7–D12) ✅ v0.9.1 | ✅ |

**After v1.0**, not ordered:

- multi-stop trips (below);
- train carriages: where to board and how full each one is (below), depending on data;
- elevation profile and road-type breakdown (§14);
- U-Bahn live elevator status, depending on the reply in §9;
- "Learn my speed" (opt-in);
- trip mode extras: re-routing when an elevator breaks, spoken prompts, a bike icon as the position marker;
- reports from users (elevator first, then crowding);
- e-scooter and other categories, Bike+Ride;
- our own RAPTOR as a study;
- native apps (including the owner's Dynamic Island idea, below), other regions, translations.

**No date:** name and logo (P14); a new design for saved places, which the owner finds too basic (2026-11-05). The owner puts bugs and filters before design. The filters are the elevators (v0.5) and avoiding a type of transport (v0.4).

### Saved places (owner's request, 2026-11-04; v0.2.8)

As in Google Maps, but simpler.

**Shipped:** v0.2.8 on 2026-11-04 (PR #14), v0.2.9 (PR #16) and v0.2.10 (PR #18) on 2026-11-05.

- ✅ The owner tested v0.2.8 on an iPhone: Home and Work survived, and emoji, map icons, rename and delete worked.
- ✅ The owner tested v0.2.10 on an iPhone (2026-11-07): the centred map icons, the emoji list, the smiley button, the list icon and swipe left to delete, in Safari too.
- ⚠️ Still to check on the iPhone: scrolling a long list with the finger on a row, and Safari's own forward gesture at the right edge of the screen.
- A website cannot open the phone's emoji keyboard, so v0.2.9 lists all 1,898 emoji inside the app, without skin tone variants.
- Home and Work keep fixed names.

**As specified:**

- One-tap choices right under the address fields, next to "Your location", so an address is never typed twice.
- Save any place with a name and an icon (Home has a house; own places can use any emoji), grouped in simple lists. The icon shows on the map.
- A place to rename, change or delete saved places.
- Stored on the device only (P10), so nothing about these places reaches a server until a route is requested. They are lost if the browser's data is cleared, and the home-screen app and Safari may keep separate copies ⚠️. Sync across devices stays in Phase 2.

**Icons, checked on 2026-11-04.** The owner wants to choose any icon, preferably in the iPhone style. Recommended: the device's own emoji, which the system draws, so the app ships no icon files; on an iPhone they appear in Apple's style.

- ⚠️ Apple's SF Symbols appear to be limited to Apple platforms, so not usable on the web. This comes from a forum reply, not from the licence text.
- ✅ Google's Material Symbols are free to use (Apache 2.0), but single-colour. They remain an option if emoji fall short.

### Feedback from real rides (owner, 2026-11-07; v0.2.11 to v0.2.24)

Everything the owner asked for after riding with v0.2.10. The order is the roadmap chat's recommendation: what affects trust in the app comes first, weather last. The owner's photos are in `docs/private/` and stay out of the repository.

**Shipped in v0.2.11 to v0.2.13** on 2026-11-07 (PRs #22 to #24). Checked in the published app with simulated GPS and touch in headless Chrome. ⚠️ Nothing has run on a real iPhone yet; the owner's test is next.

- **The trip ends by itself.** The owner calls this crucial. On arrival the banner said "0 m" and the trip waited for a tap on End. Now it ends after 5 s within 30 m of the destination, on the final leg, not at train speed, ignoring GPS fixes worse than 50 m. The "+106 min" in the owner's photo was only the time passing after the planned arrival.
- **Find route in Safari.** Tapping it did nothing for the owner. ⚠️ Not reproduced in Safari on a Mac. Three possible causes were fixed: a silent grey button with no destination, messages below the fold, and a location question that never timed out. Which one the owner hit is unknown.
- **The screen turning off** while planning and while riding. ⚠️ Confirmed in WebKit's source, not on a device: it refuses a wake lock without a recent tap, and Start had reloaded the page since v0.2.3. Start now reloads only if something was typed. The planner gets a lock until 5 minutes after the last touch. Low Power Mode is unknown.
- **One tap on a saved place** sets the destination from its map icon or from the chips under To, keeping the start. Chips under From still set From.
- **Changing a list's icon** asks first, with Yes/No.
- **Swipe right to copy** the address, with no question: a copy symbol and a brief "Copied". No vibration: as far as we know, Safari on the iPhone has no vibration API.
- **Only your own line on the map during a trip.** The S U button starts off and shows the other lines for that trip only. In a small central Berlin sample the route stayed on the real tracks (at most 13 m away); not checked on the owner's lines.
- **A countdown to the next step**, inside the trip screen.
- **Release pages:** 15 pages from v0.1 to v0.2.13, tagged on existing commits with no history rewritten. The repository stays private.

**Shipped in v0.2.14 to v0.2.16** on 2026-11-07 (PRs #26 to #28), with 37 automated tests. Checked in the published app with a simulated route, GPS and touch. ⚠️ Not yet on a real iPhone or a real train.

**v0.2.14, a different banner for each moment.** The banner is always green, so the owner stops noticing it, even when it says to get off. The line's colour would not solve it: the S85 is green too. Approved for testing:

| Moment | Banner | Shows |
|---|---|---|
| Riding | Green | The next turn |
| Waiting at the station | Blue | The minutes until the train, its line and direction |
| On the train | Dark, with the line badge | Stops left, and where and when to get off |
| Time to get off | Orange | "Get off at the next stop" |

- A few slow pulses only at "train arriving" and "time to get off".
- "Time to get off" uses whichever comes first: the stop before being passed, 90 s before the planned arrival, or 800 m from the station. GPS is poor on trains and in tunnels, so a fix counts only if it is under 30 s old and within 150 m of the line.
- Sound is decided after the owner tests the pulse.

**v0.2.15, from the owner's second ride** (photos 15 to 19 in `docs/private/`):

- **Wrong minutes on the train.** On an S8 earlier than planned, the banner said "Get off in 13 min" two or three minutes from the station, and "8 min" at the station itself. The countdown used only the timetable. Now, with a good fix, the time comes from the position between the stops' times: "2 stops · 3 min". Without one, the timetable as before. ✅ In tests; ⚠️ not yet on a train.
- **"Couldn't copy" after one or two copies** on the iPhone. The cause is not known. A full swipe right now opens a panel with a Copy button, because Safari treats a real tap as permission to copy.
- **A blue dot on the planner map**, at every zoom, as in Google Maps. Only when location is already allowed, so it never asks. ⚠️ Whether the home-screen app reports that permission is unknown.
- **Short names** for a station chosen as destination.

**v0.2.23, cancelled trains** (was v0.2.18; moved back for the station names on 2026-11-14 and for the owner's new feedback on 2026-11-18). The app told the owner to take an S85 that the platform display showed as cancelled ("Zug fällt aus").

- ✅ Checked by the development chat on 2026-11-07 (OpenAPI spec and a few calls): `/api/v6/plan` returns `cancelled` and `alerts`, and the app drops them today. `/api/v6/stoptimes` and `/api/v6/trip` can re-check one train with one call. Since v0.2.16, cancelled departures from `/stoptimes` show struck through in an opened train leg.
- ⚠️ A comparison with the BVG on Saturday morning, 2026-11-08, at 4 stations: of 18 S-Bahn departures the BVG showed as cancelled, Transitous marked 4. A small sample, so only a rough indication, but Transitous misses most cancellations. Its live delays were nearly complete in the daytime and absent at night. Calls: 20 to Transitous, 382 to the BVG API (`v6.bvg.transport.rest`, run by volunteers, no guarantee).
- The owner chose Transitous and also the BVG: the planned train is checked at Start and while waiting. If the BVG fails, the app works as today.
- ⚠️ The owner's S85 case is not explained: the feed may have missed the cancellation, or the results on screen may have been old.
- Periodic re-checking would be a deliberate exception to the "no automatic loops" rule, and it depends on the usage question in §11, action 3. The design goes to the owner first. No promise that every cancellation will be caught.
- **Shipped in v0.2.23** (2026-11-18, PR #41): one BVG check at Start and one within 500 m of the station, not a loop, so no exception was needed. Missing a train asks the rider to tap New route; nothing re-routes by itself. ⚠️ When Transitous and the BVG disagree on the time by more than 90 s (an S42 at Gesundbrunnen was 2 minutes apart during works), the app cannot tell it is the same train and stays silent. Matching by the train's sequence is an idea for later.

**v0.2.16:**

- **Route legs that expand.** Tapping a bike leg zooms the map to it. Tapping a train leg shows the next departures of that line from that station and its stops, so that missing a train does not mean opening Google Maps. `/api/v6/plan` already returns the stops ✅. One `/stoptimes` call per tap, never automatic, with its own limit of 100 a day. The direction comes from the line's GTFS direction id, because the boarding platform also returns the opposite direction.
- **Weather.** Small, in a corner of the map: temperature, and the highest chance of rain or snow in the next 3 hours. ✅ Open-Meteo is free without a key for non-commercial use, under 10,000 calls a day, CC-BY 4.0, so it needs attribution. Ads or subscriptions would need a paid plan. The position goes through our server, heavily rounded and cached (P10). v0.2.16 called Open-Meteo from the browser by mistake, with the position rounded to about 1 km but the phone's IP address visible to Open-Meteo; v0.2.17 moves it behind our server.

**Avoiding cobblestones (owner's idea; a warning in v0.2.24, avoiding them later).** The owner repeated it on 2026-11-18: riding on cobblestones is horrible, avoid them if possible. One route ran almost entirely on cobbled streets, which forces the owner onto poor pavements. The owner wants a setting: avoid them, or don't care.

- ✅ The Transitous routing API has no surface or cobblestone option, and its steps give no surface. They do give the OpenStreetMap way, where many streets record their surface.
- Simplest first step: warn ("2 km of cobblestones on this route") and prefer another of the options it returned. ⚠️ Not checked: how complete that data is in Berlin.
- Truly avoiding them needs another engine for the bike legs, which is much bigger.

**Dynamic Island (owner's idea; with native apps, after v1.0).** Keep the trip visible at the top of the iPhone, as Google Maps does, while another app is open.

- **As the owner imagines it:** on a bike leg, a bike symbol and a timer with the minutes left to the station, and the transport to catch on the right (S-Bahn, U-Bahn, tram). When there is no train left, the minutes to the destination. While waiting, the time until the train comes, as one tram app does.
- ⚠️ As far as we can tell this needs a native app: Apple describes Live Activities through its ActivityKit framework for apps, and no route for websites was found. No Apple page says so outright. An installable website (PWA) is not expected to change this.
- The web version is the countdown in v0.2.11, visible only with the app open.

### Departures (owner's request, 2026-11-04; v0.2.16 and v0.3.1)

As in Google Maps: tap a station to see what leaves next.

**Checked on 2026-11-04** ✅, with one live call to Transitous (`/api/v6/stoptimes`, around Alexanderplatz):

- It returns the line, line colour, direction, scheduled and real-time departure, platform, cancellation, and `bikesAllowed` per departure (day bus false, S-Bahn, U-Bahn and tram true). Showing which departures take a bike is what makes this better than Google Maps for this app.
- It does not return how full the train is, so that part of Google's list cannot be copied.
- ⚠️ Some trams showed a real-time departure 20–25 min after the scheduled one. Compare with Google Maps or the BVG before trusting the delays (see R3).

**v0.2.19 first step:** pointing at or tapping a station shows its name in a small card (owner, 2026-11-14). v0.3.1 adds the departures to that card.

**Built in v0.3.1** ✅:

- **Opening:** a tap on an S-Bahn or U-Bahn station opens a sheet over the bottom of the screen, with the name, "Route here" and the next trains. It closes with ×, Escape, or a tap elsewhere on the map. Hovering with a mouse still shows only the small card. During a trip a tap shows the small card, without departures.
- **The call:** one `/stoptimes` call when the sheet opens, and again only with Refresh. Nothing loads by itself, and nothing loads on hover. It goes through the same `/api/departures` route, cache (1 min) and daily limit as the train legs, now 150 a day. The station has no stop id in our network file, so Transitous gets its point and takes the platforms within 200 m (`center`, `radius=200`, `exactRadius=true`). That covers stations where the S-Bahn and U-Bahn have separate stops.
- **What it shows:** S-Bahn, U-Bahn and regional trains, as the routes use them; no trams, buses or long-distance trains. The board has 24 departures in the order they really leave: 8 shown, then 8 more with Load more. Not grouped by line, because a big station has more than ten line and direction pairs. Each row has:
  - the line's sign and colour, and the short direction;
  - the platform when the timetable has one (U-Bahn and regional trains, not S-Bahn);
  - a quiet bike icon when bikes are allowed, or a red "No bikes" (see R3 for when that is shown);
  - minutes to departure ("now", "4 min", or the time after an hour), the timetable time, and the delay in red;
  - cancelled trains struck through in red.
- **Failure:** if the call fails or the limit is reached, the sheet says "Departures unavailable" under the name and "Route here".

**To build:** a server route with its own cache and daily limit, like `/plan`; the network file already has every S-Bahn and U-Bahn station with its position. The Transitous usage question (§11, action 3) matters more with every new kind of call.

### Train carriages (owner's idea, 2026-11-04; not scheduled until the checks below)

Two wishes: where on the train to board so you get off next to the exit, and how full each carriage is (green: many seats; yellow: few seats; red: no seats and crowded).

**Where to board.** No ready source found.

- Transitous does not return this. The owner has seen it in Google Maps; our search only found a Japan example ⚠️, not one for Berlin.
- Two iPhone apps offer it for Berlin (Berlin S+U Bahn Exit, Berlin Subway), but their data source is not stated, and we should not copy it without permission.
- Option: estimate front, middle or end from OpenStreetMap, using the platform, the exit or elevator, and the direction of travel. This would point to the elevator, which matters more here than in Google Maps, so it fits after v0.5. ⚠️ Not checked: OpenStreetMap coverage, and where shorter trains stop along the platform.

**How full each carriage is.** The data exists for part of the S-Bahn, but we found no way to get it.

- ✅ S-Bahn Berlin measures this per carriage with its Lightgate sensors and shows the same three colours on platform displays. It covered 14 stations in September 2026, with 50 planned by the end of 2026.
- Its page mentions no app, API or open data, and says the operators want to evaluate the data first. Do not scrape it. The way forward is to ask S-Bahn Berlin (§11).
- Nothing found for the U-Bahn. Transitous returned no occupancy in the departures check.
- ⚠️ Not checked: whether the VBB real-time feed fills the standard occupancy fields of GTFS-Realtime, which can hold one value per carriage.

### Multi-stop trips (owner's idea, 2026-11-04; after v1.0)

When a day has 3 or 4 places, for example A → B → C → A, the app finds the fastest order, such as A → C → B → A. The owner wants other things improved first.

**Plan, in two steps:**

1. A trip with several stops, in the order the user typed them.
2. An "optimize order" button. The v0.3 profiles define what "best" means.

**Checked on 2026-11-04** ✅:

- MOTIS `/api/v6/plan` has a `via` parameter, but it takes only stop IDs, no coordinates, and at most 2. It cannot take addresses, so each leg is its own `/plan` call and the app does the ordering.
- Comparing all pairs of N places takes N × (N − 1) calls: 6 for 3 places, 12 for 4, 20 for 5. The server stops at 200 `/plan` calls per day (per server instance), so this fits personal use.
- ⚠️ Not checked: whether `/api/experimental/one-to-many-intermodal` is available on Transitous and could give those times with fewer calls.

**To decide when it is scheduled:**

- With 3 places and a return to the start, the two possible orders are the same trip in reverse. Savings come only from timetables, one-way streets and fixed appointments, so they may be small. The gain grows from 4 places.
- Timetables make the time depend on the departure, so the app needs the stay at each stop, and should re-check the winning order with real departure times.
- Fixed appointments can override the fastest order.
- Trip mode must chain the legs.

### Acceptance test: "it works"

The owner picks **3 real commute routes**. On each real trip, they note the time the app predicted and the actual time in a simple spreadsheet. **v1 passes if the difference stays within ±5 minutes.** If it doesn't, we tune the speeds and the profile penalties. The three routes are chosen when v1 is ready.

## 11. Next actions

| # | Action | Who | Status |
|---|---|---|---|
| 1 | Send the SOZIALHELDEN email | Owner | Done 2026-11-04 |
| 2 | They replied on 2026-11-05 and passed it to their CTO. Ask for an update if there is no news (§9). | Owner | From 2026-12-03 |
| 3 | Ask the Transitous team (Matrix) whether private personal prototype use is OK. | Owner | Open |
| 4 | Create a DB API Marketplace account and subscribe to FaSta (Free4All) before v0.5. | Owner | Done: keys in Vercel (Production) for v0.5.2 |
| 5 | Optional: get a free accessibility.cloud token to check for BVG elevator data. | Owner | Open |
| 6 | Pick the 3 real routes for the acceptance test. | Owner | Open |
| 7 | Explain the commute-home anomaly and add small automated tests (§10, before v0.3). | Development | Done 2026-11-08: likely cause found (§14), upstream; 57 tests (PR #31). Reported upstream with the owner's OK on 2026-11-18: motis-project/osr#164, with a public example at S Karlshorst (bike 1,320 m, on foot 385 m, 225 m in a straight line). A hint in the app is planned for v0.2.24 |
| 8 | Optional: ask S-Bahn Berlin whether its per-carriage occupancy data can be used (§10, Train carriages). | Owner | Open |
| 9 | Portfolio: the owner approved version tags and release pages, and the repository stays private for now (2026-11-07). Commit messages explain the change and the version from v0.2.10 on. | Owner | Done; 15 release pages published 2026-11-07 |

## 12. Decision history

| Topic | Started as | Ended as | Why |
|---|---|---|---|
| Routing engine | BikeTime: own Dijkstra / A* / RAPTOR. Owner: maybe Google Maps for transit | Transitous → self-hosted MOTIS; own RAPTOR later as a study | No option is maintenance-free. It must work from the first version. Google cannot combine bike + transit. |
| Stack | BikeTime: React/TS + Python/FastAPI + PostgreSQL. Owner: "all Python" | TypeScript everywhere (Next.js, MapLibre, Vercel) | One language for a beginner; mobile apps later |
| Roadmap | BikeTime: build from scratch, multimodal at v0.5, 6–12 months | Multimodal + map at v0.1 | Ready-made engine. Owner wanted a map in the first version for visual feedback. |
| Area | Berlin only (first proposal) | VBB: Berlin + Brandenburg + regional trains | Owner's choice |
| Profiles | Four options (owner) | Three profiles side by side, with trade-offs; transfer count on every card | Overlap between "balanced", "best" and "fastest" |
| E-bike speed | 20 km/h (owner), 22 km/h (first proposal) | 17 km/h | Real Berlin averages are much lower |
| Normal-bike speed | 15 km/h | 13 km/h | Berlin average about 13.3 km/h |
| Speedometer | "Measure speed without using location" | Later, opt-in, honest "GPS on your device only" text | Speed cannot be measured without location |
| Ticket warning | Notification at every boarding | Warning when selecting/starting a route | No in-trip mode in v1 |
| Trip mode | After v1.0 | Basic version in v0.2; profiles move to v0.3 | Owner, after first real use (2026-10-30): wants to start the route and follow it on the phone |
| Speed used by the app | 17 km/h (e-bike default) in v0.1–v0.2 | 13.3 km/h (normal bike, Berlin average) until settings exist (v0.4) | Owner, after first rides (2026-11-02): arrivals were 4–6 min late |
| Re-routing | After v1.0, then "a deliberate button"; then (v0.2) automatic after 20 s more than 60 m off route, at most 1 per minute and 5 per trip | Automatic after 15 s more than 60 m off route, or 5 s more than 150 m; at most one every 30 s and no limit per trip (the plan's 300 searches a day still apply); plus a "New route" button | Owner got lost on a ride (2026-11-01) and wants the route to fix itself; after using up the five (2026-11-28): more are fine, and 200–300 m off it should re-route quickly |
| Location privacy in trip mode | Position never leaves the device | Followed on the device; sent only to find a route from where the rider is (search from "Your location", re-routing), never saved by the app | Needed for "Your location" and re-routing (owner, 2026-11-02) |
| Map colours | Green bike legs, transit legs in line colours; then (v0.2.1) trains grey with white dashes | Route blue as in Google/Apple Maps; every S-Bahn and U-Bahn line in exactly Google Maps' colour, all trams red (#E30613) and buses purple (#A5027D) as Google shows them, drawn solid | Owner (2026-11-02): grey dashed trains "looked like a street"; wants the exact Google colours of every line |
| Map view | Tilted 3D map with buildings while riding (v0.2.1) | Flat 2D by default, turned to the direction of travel; a 3D button brings back the tilt and buildings (remembered per browser) | Owner (2026-11-02): did not like the 3D view |
| S-Bahn / U-Bahn network | Only the route's own train line on the map | Every S-Bahn and U-Bahn line (thin, in Google's colours) and station (S / U signs, names when zoomed in) from OpenStreetMap, under the route; an S U button hides it. Built once by `scripts/build-transit-network.mjs` into `public/transit-berlin.json` (~40 KB compressed), so the app never calls Overpass. Lines sharing a track show one colour (Google draws them side by side) | Owner (2026-11-02): wanted all stations as in Google Maps, "without making it confusing" — a test |
| Route line widths and bike colour | Bike and transit legs both 6 px, bike in Google blue (`#1a73e8`) | Transit legs 9 px with a white edge, bike legs stay 6 px with a dark edge; bike in indigo (`#4357f0`). The app's buttons keep the old blue | Owner (2026-11-04): the train to take looked as thin as the other lines, and the bike blue looked like the S3 |
| Network zoom | Signs from zoom 12, lines from zoom 10; then both from 9.3 with bigger signs (v0.2.6) | Google Maps' pattern (v0.2.7): lines from zoom 9, S-Bahn signs from 11, U-Bahn signs from 12, names from 14, small signs | Owner (2026-11-04): v0.2.6 looked cluttered; follow Google Maps |
| Phone layout | Planner on top, map below it | Map on top, planner as a sheet below (as in Google/Apple Maps); Start inside the selected route card; other options faded on the map and tappable; trip mode with a green top banner and an arrival / min / km bar | Owner: had to scroll down to reach "Start trip"; compared with Google Maps and Apple Maps |
| Elevator data sources | APIs, website, X/Twitter, reports from users | FaSta + email to SOZIALHELDEN + BVG page as fallback; reports later | X API is paid; reports need a database and spam control; one user at the start |
| Licence / repository | MIT → AGPL-3.0 | Private repository, two phases | Owner doesn't want the project copied and sold; possible SaaS |
| Purpose | Portfolio (BikeTime summary) | Personal tool / possible SaaS, demoed in interviews without code | Owner clarified |
| Login | Account required to save addresses (owner) | No login in v1; optional sync account in Phase 2 | Friction; home addresses are sensitive data |
| Analytics | Nothing collected (first proposal) | Cookieless, aggregated metrics (P11) | Owner wants useful, ethical metrics |
| Cookies | Open question from the owner | No cookies | A banner would drive people away; aggregated data is enough |
| Affiliate links | Owner asked about VBB affiliate links | Not now | Commercial use breaks Transitous and Vercel Hobby rules |
| Departures | v0.3.1, after the profiles | Departures for the route's own train in v0.2.16; tapping any station stays in v0.3.1 | Owner (2026-11-07): does not want to open Google Maps to see the next train |
| End of a trip | The rider taps End | Ends by itself on arrival; End stays for stopping early | Owner (2026-11-07): Google Maps just stops on arrival |

## 13. Interview trace

The first round used the numbers Q1–Q4, and the second round started again at Q1, so the first round's questions are listed as R1-Qn.

| Question | Topic | Outcome |
|---|---|---|
| R1-Q1 | What is the idea | Bike + transit route planner for Berlin, described in detail |
| R1-Q2 | Who has the problem | The owner, commuting by e-bike |
| R1-Q3 | Goal | All of them: learning, portfolio, personal tool, possible product |
| R1-Q4 | Deadline / constraints | None; as soon as possible; must work properly from the first version; interface details later |
| Q1 | Vehicle comes along the whole trip | Yes. Bike+Ride later (P1) |
| Q2 | Categories defined by rules | Yes. Folding not special in v1; ticket notice wanted (P2, P7) |
| Q3 | Choose profile first or show side by side | Side by side, with trade-offs (P3) |
| Q4 | Three profiles | Yes (P3) |
| Q5 | Elevator modes | Yes. Required for e-bike/heavy vehicles, Doesn't matter + notice for normal bikes; checked at search time (P6) |
| Q6 | Routing engine | Asked three times. Transitous now, self-hosted MOTIS later, own RAPTOR as a study (T1) |
| Q7 | Platform | Web first, native apps later (P13) |
| Q8 | Technical experience | Basic; wants easy, popular, stable technology |
| Q9 | Area | VBB including regional trains (P8) |
| Q10 | Language | English now; German, Spanish, Portuguese later (P9) |
| Q11 | Name / logo | Later (P14) |
| Q12 | Stack | Left open: TypeScript + Next.js + MapLibre + Vercel (T2) |
| Q13 | Speed | 17 / 13 km/h, editable; speedometer later, opt-in (P5) |
| Q14 | v1 scope | Accepted (§10) |
| Q15 | U-Bahn elevator data | Email + fallback; X/Twitter dropped (§9, T4) |
| Q16 | Bike ticket | AB / ABC / none; warning when selecting the route; VBB link (P7) |
| Q17 | "Fewer transfers" profile | No; transfer count on each card. Confirmed through the final summary |
| Q18 | Elevator status timing | At search time, plus icons on the map about every 5 min (P6) |
| Q19 | Reports from users | Later; "Report a problem" link in v1. Confirmed through the final summary (P12) |
| Q20 | Monetisation | Non-commercial for now (§3, §6) |
| Q21 | Licence / repository | Private repository, two phases; demo in interviews (§6) |
| Q22 | Roadmap | Engine first; map already in v0.1 (§10) |
| Q23 | Cost | €0/month in Phase 1 (T5) |
| Q24 | Acceptance test | 3 real routes, ±5 min. Confirmed through the final summary (§10) |
| Q25 | Domain | duartecezar.com = personal showcase; app on its own address (§6) |
| Q26 | Time options | Leave now / at / arrive by (P4) |
| Q27 | Login | No login in v1, stored on the device; optional account in Phase 2 (P10) |
| Q28 | Analytics / cookies | Cookieless and aggregated; no cookies (P11) |

## 14. First real use (2026-10-30)

The owner used v0.1 on their own commute (home → work and back, both in Berlin) and compared it with Google Maps and with what they actually ride. Personal addresses and the exact stations are kept out of the repository on purpose.

**Route choices.** Checked with live `/plan` calls on 2026-10-30, weekday 08:00 and 17:30 ✅:

- **Home → work.** All options took **27 min**, with different S-Bahn routes and transfer stations; the app picked a different one from the owner's. MOTIS returns the earliest arrivals and has no reason to prefer one of several equal options, so the station it picks among ties is close to arbitrary. The owner's route is probably just as fast. The planned profiles (v0.3) and showing the cycling minutes per option are the answer, not a bug fix.
- **Work → home.** The owner rides a few minutes to a nearby S-Bahn station and takes the Ring. The app suggested longer rides to other stations instead. A search starting at the owner's station did find the trains, but **it sent the rider off one station early with a 13-min ride home instead of at the usual station with about 6 min** (the outward trip uses the usual station). That makes the owner's route look ~2 min slower than it is, so it gets dropped.
  - **Likely cause, found 2026-11-08** (5 Transitous calls, 1 OpenStreetMap query): Transitous's bike routing cannot take the bike through a station on foot. Its street router (MOTIS osr) only lets a bike use cycleways, roads, service roads, tracks and paths. Footways, steps, platforms and the paths to the elevators are closed to bikes unless OpenStreetMap tags them `bicycle=yes`, and none of those around the owner's stations is. There is no "push the bike" mode, and a bike channel on stairs (`ramp:bicycle`) is ignored. So each platform joins the nearest way a bike may use, sometimes on the far side of the station, and which side depends on the platform, so on the direction of travel.
  - Evidence: on the way home, the bike leg from the usual station goes round it, 1,943 m and 10 min against about 6 min in reality. Outward, from the other platform, it is almost direct, 1,356 m. At the station near work, a platform 120 m from the street on foot is 1,390 m away by bike. Not one-way streets.
  - ⚠️ "One station early" could not be reproduced: today's search uses the usual station, but with 10 min instead of 6. Probably the same penalty, which the data then made larger there.
  - **The fix is upstream**, in MOTIS's router: a mode that pushes the bike at walking speed on footways, platforms and elevators. Reported on 2026-11-18 as motis-project/osr#164, with the owner's OK. Tagging footways `bicycle=yes` in OpenStreetMap would be wrong, since cycling is not allowed there. On our side there is no cheap fix for the ranking; at most a hint when a bike leg starting or ending at a station is much longer than the straight line (planned for v0.2.24). The same cause made a needless loop around S Karlshorst on 2026-11-18.
- **Least cycling** probably needs its own `/plan` request (see P3).

**Fixed the same day (v0.1):** typing a space after picking an address wiped the field; the clear (×) button was easy to miss; address search returned streets far away (Kiel, Rostock, London). Search is now limited to a Berlin + Brandenburg box and ranks nearby results first (`placeBias=5` ✅: with the default of 1, the first "Hauptstraße" was 60 km away). Each address field is biased towards the other address.

**Trip mode moved to v0.2.** The owner wants to start a route and follow it on the phone. Notes:

- Transitous returns turn-by-turn `steps` for bike legs ✅, but every one of them says `CONTINUE` (883 of 883 in one response) ✅, so the app works out left/right itself from the route's shape. ⚠️ Check on real rides.
- Location is used only on the device and never sent or stored, matching the wording in P5. Browsers only allow GPS on HTTPS pages (Vercel is HTTPS) and only while the page is open ⚠️.
- No re-routing yet: a new route costs a `/plan` call, so it must be a deliberate button, not automatic.

**Future features asked for (not scheduled):**

- **Elevation profile.** Transitous returns `elevationUp`/`elevationDown` per street segment ✅. The sums look noisy: 72 m of climb over 2.4 km in flat central Berlin. They need smoothing or another source before they are shown.
- **Road-type breakdown** (Google-style: separated bike lane / painted bike lane / shared with pedestrians / major road / minor road, as percentages). Transitous gives the OpenStreetMap way ID of every segment ✅ but not its tags. Options ⚠️: look the tags up from OpenStreetMap (Overpass API, rate-limited) or our own extract; or use a bike router that reports road types, such as BRouter or GraphHopper, for the bike legs. Medium effort; decide after v1.0.

## 15. First rides with trip mode (2026-11-01)

The owner rode several trips in Berlin with v0.2 on an iPhone (Safari), including bike → S-Bahn → bike. Personal addresses are kept out of this file on purpose.

**What went wrong, and the fix in v0.2.1:**

- **"Undo Typing" kept popping up** while riding. It only happened in the browser, not in other apps. Probably iOS "Shake to Undo": the phone shakes on the bike, and the page still had typing to undo ⚠️ (not confirmed). Fix: the keyboard is closed and the address fields are removed while a trip runs. Workaround if it still happens: Settings → Accessibility → Touch → Shake to Undo off.
- **At the station, the app still said "Ride to S …, in 70 m"** while the owner stood on the platform. The bike leg ends at the station entrance; the platform is on the train line. Fix: being within 40 m of the train line near the boarding station, or moving faster than ~30 km/h next to it, counts as being at the train.
- **Arrival times were 4–6 min late** and never changed. Fix: the arrival is recalculated on the device from the distance left (planned pace for bike legs, timetable for trains) and shows "+N min". A warning appears if the rider will probably miss the next train. The speed drops from 17 to 13.3 km/h.
- **Lost the route, and the app only said "150 m off the route".** Fix: automatic re-routing (see §12).
- **The position was a dot that jumped.** Fix: an arrow (GPS course while moving, compass when standing still; iPhones ask for compass permission when the trip starts), gliding between fixes, drawn on the route line when within 25 m, and a tilted map turned to the direction of travel.
- **Typing the start address every time.** Fix: the start is "Your location" by default; tapping it lets the user type another address.
- **Colours.** See §12.

**Feedback on v0.2.2 (2026-11-02), and the fix in v0.2.3:**

- **"Undo Typing" still popped up** even with the address fields removed: iOS keeps the typing history for the whole page. ⚠️ Assumed (not confirmed on an iPhone): only loading the page again clears it. Fix: Start saves the trip for this tab and reloads the page, which carries on with it (a reload or a closed-and-reopened tab mid-ride resumes the trip too). The compass and the screen lock are asked for again on the first tap if the phone wants that. The sure workaround stays: Settings → Accessibility → Touch → Shake to Undo off.
- **The green banner was cut off** under the iPhone status bar (in the home-screen app) and under Safari's address bar. Fix: `viewport-fit=cover` so the safe-area insets apply, and the page can no longer be left scrolled (the trip screen is fixed to the viewport).
- **3D view and thick bike line.** See §12 (map view); route lines now thin out when zoomed out.

**v0.2.3 on the iPhone (2026-11-03), fixed in v0.2.4:** the trip screen was broken: the map was stretched and the banner, bar and buttons ran off the right edge.

- **Stretched map.** The trip now starts in a freshly loaded page, so the map area grows to full screen right after loading. MapLibre ignores the first size change it observes, so the map kept the planner's size and was stretched to fill the screen. Fix: the map is resized whenever it switches between planner and trip. Verified in the browser: 390×354 → 390×844.
- **Running off the screen.** ⚠️ Assumed cause: iOS zooms the page into any text field under 16 px, and the page stays zoomed (and stays zoomed through the reload). This probably also caused the banner being cut at the top in v0.2.2. Fix: 16 px text fields and `maximum-scale=1`, which stops that automatic zoom; pinch-zoom still works on iOS.

**v0.2.4 on the iPhone (2026-11-04), fixed in v0.2.5:** the layout is fixed, confirmed by the owner. The train to take looked as thin as the other S-Bahn and U-Bahn lines, and the bike blue looked like the S3.

- **Width.** Both route lines were 6 px, but the bike's dark edge reads as part of the line and the train's white edge does not, so the train looked thinner. Transit legs are now 9 px plus the white edge; the bike legs are unchanged.
- **Colour.** S3, U7 and U8 are all close to Google's blue, so the bike route moved towards indigo. Checked next to the S5 in the browser, ⚠️ not yet next to the S3.

**v0.2.5 on the iPhone (2026-11-04), fixed in v0.2.6:** the owner keeps the S-Bahn and U-Bahn network on the map (the test from v0.2.3 is over), but the signs vanished below zoom 12 and the lines below zoom 10, so they were gone while Berlin still filled the screen.

- **Zoom.** Lines and signs now disappear together below zoom 9.3. Measured on a phone-sized map in the browser ✅: no neighbouring town labels at zoom 10, the first ones at the edge from 9.7, and several by 9.1.
- **Signs.** Bigger at every zoom. Where they would overlap when zoomed out, the map hides some, so not every station shows a sign at low zoom.
- **Road numbers.** The shields (A 100, B 5, L 40) are off, because they mean nothing on a bike. The roads themselves are still drawn.
- **"Undo Typing" still appears** on the owner's iPhone, so reloading the page at Start did not fix it. The workaround stays: Settings → Accessibility → Touch → Shake to Undo off.

**v0.2.6 on the iPhone (2026-11-04), fixed in v0.2.7:** the owner found the map cluttered, and asked to follow Google Maps. "Undo Typing" is gone now that Shake to Undo is off.

- **What Google Maps does** ✅, read from its transit layer over Berlin at each whole zoom step, with no account. Its zoom numbers are one higher than MapLibre's at the same scale (zoom 12 there is 23 m per pixel, as is 11 here).

  | Google Maps | Here | Shown |
  |---|---|---|
  | 9 | 8 | Nothing |
  | 10–11 | 9–10 | Thin lines only |
  | 12 | 11 | S-Bahn signs, small |
  | 13 | 12 | U-Bahn signs, small |
  | 15 | 14 | Station names |

- **Fix.** The same steps here, with smaller signs and thinner lines. ⚠️ Google's web map only takes whole zoom steps in its link, so the exact point between two steps was not measured.
- **Not copied:** Google also draws trams in red, lines sharing a track side by side, and grey signs at major stations. The network here has only S-Bahn and U-Bahn.

**Observations, not yet acted on:**

- One route had a visible zig-zag through side streets. It is the route Transitous planned, not GPS noise (the app draws the planned route, not the ride). ⚠️ Probably avoiding a main road without a bike lane. Investigate with the commute anomaly in §14.
- On one trip the app's route was simpler than Google's (straight on, no hill), which the owner preferred.

## Interpretation notes

The owner dictated most messages. Some words were interpreted:

- "Span", "Sban", "S Bank" → **S-Bahn**; "Urban" → **U-Bahn**; "Tran" → **tram**; "Belém" → **Berlin**.
- In the list of route types, "I don't want to get there as fast as possible. Make the best possible route" was read as the **fastest** profile; the "don't" looked like a dictation slip. This was confirmed indirectly when the owner accepted the three profiles.
- "Patinete elétrico" (e-scooter, E-Tretroller) and "scooter elétrica" (possibly an electric moped) were both mentioned. Electric mopeds are motorised vehicles and are not expected to be allowed on transit ⚠️. Only the e-scooter is planned as a later category.
- **Unresolved:** the owner mentioned using "a face de papacubo" as the logo. Its meaning was not clarified, and the idea is parked with the name decision.
- **Unresolved:** "preferably not light" was probably a wish for a dark theme. Not confirmed.

## Sources

Checked on 2026-10-28 unless marked 🔎 (taken from research, not re-opened).

- Transitous usage policy: https://transitous.org/api/
- Transitous MOTIS configuration (elevators off, geocoding on, 7200 s limit): https://github.com/public-transport/transitous/blob/main/configs/motis/config.yml
- MOTIS repository (MIT licence): https://github.com/motis-project/motis
- MOTIS API specification: https://github.com/motis-project/motis/blob/master/openapi.yaml
- Vercel fair use and Hobby commercial-use rules: https://vercel.com/docs/limits/fair-use-guidelines
- OpenFreeMap: https://openfreemap.org/
- BVG e-scooter ban: https://www.bvg.de/de/service-und-kontakt/e-tretroller-verbot
- BVG bikes: https://www.bvg.de/de/fahrrad
- BVG bike FAQ: https://www.bvg.de/de/fahrrad/fahrrad-faq
- S-Bahn Berlin bike rules and prices: https://sbahn.berlin/tickets/alle-tickets/fahrradmitnahme/
- VBB, Deutschlandticket and bikes: https://www.vbb.de/abonnements/deutschlandticket/wissenswertes-rund-um-mitnahme-1-klasse-und-mehr/
- DB FaSta API: https://developers.deutschebahn.com/db-api-marketplace/apis/product/fasta
- brokenlifts.org: https://brokenlifts.org/ and https://brokenlifts.org/contact
- SOZIALHELDEN Impressum: https://sozialhelden.de/impressum/
- accessibility.cloud API docs: https://github.com/sozialhelden/accessibility-cloud/blob/master/app/docs/json-api.md
- S-Bahn Berlin Lightgate occupancy display (2026-11-04): https://sbahn.berlin/das-unternehmen/informations-verkehrstechnik/auslastung/
- Google Material Symbols, Apache 2.0 (2026-11-04): https://github.com/google/material-design-icons
- SF Symbols licence question, forum reply only (2026-11-04): https://developer.apple.com/forums/thread/757407
- Berlin S+U Bahn Exit, App Store listing (2026-11-04): https://apps.apple.com/us/app/id1523307694
- 🔎 Berlin Subway, App Store listing: https://apps.apple.com/us/app/-/id455969190
- 🔎 GTFS-Realtime per-carriage occupancy: https://developers.google.com/transit/gtfs-realtime/examples/vehicle-positions
- 🔎 VBB elevator information: https://www.vbb.de/barrierefrei-unterwegs/aufzuege/
- 🔎 VBB GTFS-RT: https://production.gtfsrt.vbb.de
- 🔎 VBB datasets: https://unternehmen.vbb.de/en/digital-services/datasets/
- 🔎 VBB GTFS validation report (bikes_allowed fields): https://files.mobilitydatabase.org/mdb-782/mdb-782-202610240029/report_8.0.1.json
- 🔎 v6.vbb.transport.rest: https://v6.vbb.transport.rest/api.html
- 🔎 Transitous feeds for Germany: https://github.com/public-transport/transitous/blob/main/feeds/de.json
- 🔎 MOTIS setup (elevators from FaSta / SIRI-FM): https://github.com/motis-project/motis/blob/master/docs/setup.md
- 🔎 OpenTripPlanner routing modes and request parameters: https://docs.opentripplanner.org/en/latest/RoutingModes/ and https://docs.opentripplanner.org/en/latest/RouteRequest/
- 🔎 VBB fare zones dataset: https://github.com/derhuerst/vbb-fare-zones
- 🔎 BVG tariff zones: https://www.bvg.de/en/tickets-tariffs/tariff-zones-and-information
- 🔎 X API pricing: https://docs.x.com/x-api/getting-started/pricing
- 🔎 Hetzner prices after the June 2026 change (secondary): https://northflank.com/blog/hetzner-cloud-server-price-increases
- 🔎 Berlin cycling speeds (secondary): https://pedelec-elektro-fahrrad.de/news/deutscher-fahrrad-index-in-dieser-stadt-fahren-rad-fans-am-schnellsten-weitesten-und-laengsten/598248
- 🔎 Pedelec naturalistic cycling study: https://swov.nl/en/publicatie/pedelec-naturalistic-cycling-study
- 🔎 E-scooters on transit (secondary): https://www.drohnen.de/91698/e-scooter-in-bus-und-bahn/
- 🔎 Scraping law overview (secondary): https://www.wbs.legal/urheberrecht/ist-screen-scraping-legal-39848/
