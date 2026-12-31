# Changelog

What each version of Velobahn changed, newest first. Every version has a [release page](https://github.com/duartecezar/velobahn/releases) and a row with the reasoning in [docs/decisions.md §10](docs/decisions.md#10-roadmap).

## v0.9.2 (2026-12-31)

Review of v0.6.2 through v0.9.1.

- **Bounded report and count requests:** oversized streams are cancelled at the existing character limits (BUG-085).
- **Bounded IP counters:** equivalent IP spellings share quotas; every IPv6 address in one /64 network shares one counter, so a changing private address gets no fresh quota; a full counter map refuses new addresses until the UTC reset without evicting used quotas (BUG-086).
- **Names without rounded coordinates:** one shared check rejects decimal coordinates in report attachments and station counts (BUG-087).
- **Trip speech priority:** asynchronous notices wait while cancellation or train alerts have the floor (BUG-088).
- All four regressions fail with their fixes removed on a temporary copy. Existing regression tests remain unchanged.

## v0.9.1 (2026-12-31)

Polish, part two: readable, reachable and told once. From the same design audit (decisions D7–D12 in `.impeccable/design-decisions/2026-12-31-v0.9-polish/`).

- **Line badges that read.** Nine lines had white lettering below 4.5:1 on their colour: S15, S2, S25, S26, S42, U2, U3, U6 and U7 now use black (U3 from 3.26:1 to 6.44:1). The line colours themselves, on badges and the map, stay. A regional train's own colour gets black or white by contrast. Cancelled trains are no longer faded: struck through, with "Cancelled" in red. Fields are outlined in the muted text colour, so an empty one doesn't look like a divider.
- **A full tap area and arrow keys:**
  - The gear and the ticket reminder's × are 44px squares, and History, the segments, a leg's row and the sync fields are at least 44px.
  - "Report a problem" is one 44px link in both places, without "Something wrong?".
  - How, When, Select route, Your bike, Elevators and My bike ticket stop Tab once, on the chosen option; the arrow keys move and choose.
  - The highlighted route is marked as current.
- **Search results said once:**
  - One status under Find route: "Searching…", then "3 routes found.", the empty result, or "You’re offline. Reconnect and tap Find route.".
  - The route list is no longer read out again when a card opens.
  - With Reduce motion on, the selected card jumps into view, chevrons snap and the arrival and copy notes don't fade.
- **The bike ticket in Settings:**
  - Opened from its notification, "My bike ticket" lands under the header with focus.
  - The dates read "Valid from" and "Valid until", side by side where there is room.
  - The notification switch says "Updating notifications…" while it works, and a failure says so instead of switching back off in silence.
  - The iPhone install hint is information, not a warning.
- **Sign-in and the sync key:**
  - Focus moves to each next step, and one line says what is happening.
  - Errors are tied to their field.
  - Copy is named "Copy sync key" and says when copying didn't work.
  - Show turns into Hide. The key breaks at its hyphens.
  - Delete my account asks with Cancel first, and its last step is an outlined red button.
- **Notices before opening.** A collapsed train leg with a warning shows "Notices" beside its arrow; opened, a "Notices" heading sits over the list.
- **Fixed after the design review:**
  - A cancelled train with no other train instead no longer says "Train in 4 min" or "Board at the front" under the red warning. A train offered instead no longer takes the cancelled one's boarding advice (BUG-084).
  - A route card keeps its identity when the elevator check adjusts its time, so keyboard focus stays on its header.
  - The arrow keys in Select route no longer scroll the focused choice out of sight.
  - The sync key fits on one line at 430px in Safari too.
  - A failed account deletion puts focus back on Cancel, and its error goes with Cancel.

## v0.9.0 (2026-12-31)

Polish, part one: what you see before boarding, and what you agree to share. From the design audit of v0.8.0 (decisions D1–D6 in `.impeccable/design-decisions/2026-12-31-v0.9-polish/`).

- **The replacement bus before you board.** On an opened route card, a known bus sits right above Start: "Replacement bus instead of the S42." and "Bikes may not be allowed." Start stays. That leg shows no platforms and no boarding advice. In trip mode, waiting for that train says "Check at {station}" and "Planned {time} · {line}", not "Train in" or "Take the …". OK dismisses the warning; the neutral banner stays while the bus is known. If a later check finds the train running after all, the warning goes at once. A bus is never guessed from a missing train.
- **More and OK always within reach.** The trip banner stops above the map buttons and scrolls inside itself, and the line badge never splits ("S41" stays on one line). The notice's More and OK stay pinned to its bottom. More turns into Less in the same place, and OK gives focus back to the instruction. A screen reader hears each notice once, after the instruction, never the operator's words.
- **Storage notes agree with sync.** Under the routes, in History and with saved places, the app says what this device keeps. Where sync is offered, it adds that sync also keeps a locked copy on the server. With sync on, Backup says what sync keeps and what a backup adds. "Only on this phone" is gone wherever sync can be on.
- **A report shows what it includes.** A help line and a character count under the text. "Attach this search" names the two places and the number of routes it would send, 8 at most. What is kept is said the same way with or without a search.
- **The report sheet keeps your place:**
  - It opens on Cancel, and the keyboard waits until you choose the field.
  - From Settings it opens over Settings. Closing returns you to the button you tapped, where you were.
  - While it sends, nothing can change, Cancel says Close and keyboard focus moves there; a failure gives it back to Send.
  - A failure keeps your text and your choice, and says when you're offline.
  - A sent report says so, with focus on Done.
- **The usage switch, explained.** Three short paragraphs: what turning it on adds, that searches are counted even with it off, and how the totals are kept.

## v0.8.0 (2026-12-31)

"Report a problem", and usage counts that never say who you are. Both appear once the app's database is set up; until then nothing changes.

- **Report a problem.** In Settings and under the routes. Say what went wrong; tick "Attach this search (from, to and the routes shown)" to send the search on the screen too, off each time. Under the box: "Stored in Frankfurt (EU) for 180 days, then deleted, with the app version. The search (from, to and the routes shown) is attached only if you tick the box. Not stored: your IP address or anything else about you. Please don't write your name or address." Never coordinates. At most 5 reports a day per phone's address and 100 a day in all.
- **Usage counts, as daily totals only.** The server counts each route search, searches with no result and failed searches, after answering: Find route is as fast and asks the same as before. Nothing about the search itself is kept.
- **"Send anonymous usage counts"**, a new switch in Settings, off unless you turn it on. With it on, each Start adds one to the route's profile, your bike type, your elevator setting and the stations where its trains are boarded and left. A station counted fewer than 5 times in a day is deleted the next night. No cookies, no identifiers, no addresses or coordinates, no IP address. Stored in Frankfurt (EU).
- **To set up (owner):** in the Supabase project, run the migrations in `supabase/migrations/` in order: the three from v0.6 (`20261218090000_sync_blobs.sql`, `20261218150000_push_subscriptions.sql`, `20261218160000_push_daily_claim.sql`), then the new `20261231120000_reports_and_counts.sql`, which turns on pg_cron for the nightly clean-up. Reports are read in Supabase's table view.

## v0.7.1 (2026-12-31)

The trip now tells you when a bus replaces your S-Bahn.

- **Replacement bus.** During works the BVG runs buses instead of the S-Bahn, under the line's name. The check the trip already makes, on Start and near each station where you board an S-Bahn, now also looks for those buses. When your train isn't on the board but its replacement bus is, around your minute, the trip screen says "Replacement bus instead of the S42. Bikes may not be allowed." in the same place as the BVG's notices; OK closes it. With spoken alerts on, the phone says "Replacement bus instead of the S42."
- **Never taken for your train.** A replacement bus is never read as your train running, nor its stop as your platform.
- **On the route card too.** When an opened card asks the BVG for a platform, a replacement bus is that leg's first notice.
- **No extra requests.** The same request now asks for the S-Bahn and the buses together; Find route is unchanged.

## v0.7.0 (2026-12-30)

The trip now tells you when the BVG posts a warning about your train.

- **A notice for your train.** On Start and near each station where you board, the app already asks the BVG whether your train runs. Now the same answer brings the BVG's warnings for that train at that stop, such as a stop not served. The trip screen shows "Notice for the S41 at S Westend" with the BVG's summary and when it was last updated; More shows the whole text, OK closes it. With spoken alerts on, the phone says "Notice for the S41. Details on the screen." It never reads the BVG's own words, which can mix English and German.
- **Only what matters.** Only warnings for your kind of train, in force when it leaves, at most two; the hints that come with nearly every train ("Bicycle conveyance") are left out, and the same notice is never shown twice.
- **On the route card too.** When an opened card asks the BVG for a platform, that train's warnings join the leg's notices.
- **No extra requests.** Find route is unchanged, and the trip makes the same checks as before.

## v0.6.3 (2026-12-30)

The live check of the fixed bugs now runs every morning on its own.

- **A daily canary.** Every day at 05:00 UTC, a GitHub Action asks Transitous and brouter.de again, between public places, for the bugs that depend on their live data: about 15 requests. When a fixed bug comes back, it opens one issue, "Live canary failed", with what it found; on the next days it adds to that issue instead of opening more.
- **An outage isn't a regression.** When Transitous or brouter.de can't be reached, times out or is overloaded, the cases it couldn't check are marked "not checked" and the run only shows a warning.

## v0.6.2 (2026-12-29)

Fixes for the bugs that came back, and a test for each that fails if it ever comes back again.

- **No more tram for one or two stops.** A tram or bus of 3 stops or fewer stays only when it arrives at least 5 minutes before riding there, counting the walk to the stop. A one-stop tram slipped through before, because the app read "no stops in between" as "stops unknown".
- **Fastest first.** The cards go Fastest, Least cycling, Most cycling, then the other trains by arrival, Bike only last. Each label is on a route of its own; "Fastest · Most cycling" only when no other route can be Most cycling.
- **The S-Bahn ride you'd take.** A third search, S-Bahn and regional trains only, brings back riding a little further to an S-Bahn station and taking the S-Bahn from there. The main search dropped those routes for a U-Bahn that arrives sooner.
- **Fewer cobblestones, again.** BRouter got slow and, when busy, refused requests at once. The app now waits longer and asks once more, so the way round comes back.
- **The right elevator.** A bike leg ends only at an elevator on the train's platform, never at a building's elevator nearby with a straight line across the block. A way to the elevator that goes round the station is left out.
- **The train you're on, on the map.** When the trip finds you on another train than planned, the map draws that train.
- **No zoom on the ticket dates.** The date fields were 15px, which makes an iPhone zoom in; now 16px.
- **Bugs stay fixed.** Every bug you reported is in docs/bugs.md with the test that guards it. Each new fix needs a test that fails without it, from a recording between public places. A daily check against the live services catches the ones that depend on them.

## v0.6.1 (2026-12-18)

Batch review of v0.5.12 through v0.6.0: sync preserves local changes, ticket reminders stay off when cleared, and cache failures no longer break an online app.

- **Late sync rounds stop.** Signing out or starting a trip while a round waits prevents later uploads and local writes. A late answer cannot turn the sync status back on.
- **Edits survive sync.** Changes made while encrypting or uploading are merged again. A failed upload leaves the phone data untouched. Empty saved-place collections retain their visibility timestamps, and saving an unchanged place or list keeps its previous change time.
- **Account deletion must be confirmed.** A missing or rejected sign-in token no longer reports success or clears the session and deletion history while the server account remains.
- **Ticket reminders follow the latest choice.** Subscription changes run in order, so a late renewal cannot undo a deletion. Clearing a ticket also unsubscribes the browser when the server is unreachable. A new database migration preserves the daily reminder guard when a ticket date is edited.
- **Cron authentication and online loading.** The cron credential is compared with a constant-time primitive. A blocked or full cache no longer discards successful page, script or data responses.
- Shared the page and file network fallback and the push unsubscribe path. Existing storage formats, approved wording, routing requests, limits and cache times stay unchanged.

## v0.6.0 (2026-12-18)

Velobahn installs as an app, can keep your data in step across phones with an optional account encrypted end to end, and can remind you before your bike ticket ends.

- **An optional account, encrypted end to end.** Settings has a new Account & sync group. Sign in with a 6-digit code sent by email; there is no password. Trips, saved places and lists, and the settings are locked on the phone with a sync key only you have, before they go anywhere, so the server keeps a copy it can't read, in Frankfurt (EU). Another phone signs in and types the key once. No account is needed: without one, the app works exactly as before.
- **Sync that never gets in the way.** It runs on opening the app, shortly after a change, after a trip and on "Sync now", never during a trip. Any trouble pauses sync and says why; the phone keeps working with its own data. Deletions sync too, and a deletion made just before signing out is still sent next time. The planner's and the map's choices stay each phone's own.
- **Your sync key with iPhone Passwords.** The key fields are password fields, so the phone can offer to save the key and fill it in on the next phone.
- **Installable.** Add Velobahn to the Home Screen and it opens as an app, also offline after the first visit. A new version arrives the next time the app opens, never in the middle of a trip. On an iPhone in Safari, Settings says how to add it, and that the Home Screen app keeps its own data: turn on sync, or save a backup and restore it there.
- **Notify me before my bike ticket ends.** In Settings → My bike ticket, with an end date set, a toggle sends a notification the day before the ticket ends and on its last day; a tap opens My bike ticket. It needs no account: the server keeps only the phone's push address and the end date, and deletes them when the toggle goes off or the ticket is set to None. On iPhone, notifications work in the Home Screen app.

## v0.5.17 (2026-12-17)

A reload no longer asks again for a new route for the same train.

- **Once per train, also after a reload.** When the rider stays on past their station or takes another train, the trip asks for a new route once for that train. That limit was lost when the page reloaded, which an iPhone does often after the app was in the background, so the same train could ask again and show a second "new route" message. The trip now remembers those trains while it lasts, and End clears them. Trips saved before this version load as they were.

## v0.5.16 (2026-12-17)

A short BRouter outage no longer hides the elevator join for the rest of the day.

- **Failures aren't "no route".** When BRouter timed out or failed on the short ride from a bike leg to a station's elevator, the app kept that as "no route" for 24 hours, so a 30-second outage could drop the elevator join from routes for the whole day. Now only BRouter's own "no route" answer is kept for the day. A failure starts the same 2-minute pause as "Fewer cobblestones": one outage, one pause. Meanwhile, routes keep their leg as given and show no error.

## v0.5.15 (2026-12-17)

Fewer calls to BRouter, the free public service behind "Fewer cobblestones", with no way round lost that rides clearly fewer cobblestones than the list.

- **Asked only when it can help.** The way round was asked for the earliest option with a cobbled stretch, often one far down the list, while a card near it already rode few cobblestones. Now it isn't asked when another option listed has under 300 m of cobblestones and arrives at most 5 min after it. Bike only always asks, and dirt tracks keep their own rule. On 30 searches between public squares in Mitte, Prenzlauer Berg, Friedrichshain, Kreuzberg and Neukölln, BRouter was asked 16 times instead of 29. Every way round with 300 m fewer cobblestones than all the options listed was still shown (10 of 10).
- **An outage costs one call.** When BRouter times out or fails, the app waits 2 min before asking again, instead of asking on every search. Meanwhile, searches simply have no "Fewer cobblestones" option.

## v0.5.14 (2026-12-17)

A backup of the rider's data. Trips, saved places and settings live only on the phone, and deleting the app's icon or clearing the browser's data deletes them.

- **Save a backup.** Settings has a new Backup group. "Save a backup" makes velobahn-backup-YYYY-MM-DD.json on the phone: the share sheet where the browser can share it (Save to Files, iCloud Drive), otherwise a download. Then "Saved: 34 trips, 5 places.", and "Last backup: …" below.
- **Restore from a backup.** It reads a saved file and adds what isn't on the phone yet, as a paste from the old address does: nothing is replaced, and a trip or place already there is never doubled. A file that isn't a backup, one from a newer Velobahn, and one that holds nothing each say so.
- **A reminder.** From 5 trips, with no backup or one over 30 days old, the History sheet says "Your trips live only on this phone. Save a backup". × hides it for 30 days.
- **Asking the browser to keep the data.** Once there is a trip, a saved place or a ticket date, the app asks the browser once not to clear its storage when space runs low. Nothing is shown.
- The file never goes over the network, and there is no account.

## v0.5.13 (2026-12-17)

The bike ticket's dates, and a reminder before it ends. A monthly bike ticket doesn't renew by itself.

- **Valid from … to …** In Settings → My bike ticket, with AB or ABC, the ticket's dates can be set, if wanted: "Valid until Sat 2 Jan · 12 days left". A new start date fills in the end of a monthly ticket: the day before the same date next month (16 Dec → 15 Jan; 31 Jan → 27 Feb). All dates are Berlin dates. Without dates, nothing changes.
- **Before and after the end.** From 3 days before, the planner says "Your bike ticket ends on Sat 2 Jan". After it: "Your bike ticket ended on Sat 2 Jan. Bought a new one?", with "Yes, from today" (a new month from today) and "Not now" (no ticket).
- **In the calendar.** "Add a reminder to my calendar" makes a calendar file on the phone, with no server: an all-day event on the last day, with an alert the day before.
- **On the routes.** A trip after the ticket's end says "🎫 Your bike ticket ends before this trip (Fri 15 Jan)", and an ended ticket counts as none.

## v0.5.12 (2026-12-17)

A review of v0.5.5 to v0.5.11: ten bug fixes, each with a regression test, and no new features.

- **Trip alerts.** "On another train" now counts the whole GPS error, also for precise fixes, before deciding the train is 300 m off the line. Automatic new routes, when the rider stays on or is on another train, keep the 30 s gap between new routes. A station lookup still running when the trip is paused, ended or given a new route, or when the fix is no longer precise, no longer starts a new route, and the train can still be checked again.
- **Staying on to a later stop.** A cancelled train no longer stands in for the running one, and with "Arrive by" an option that stays on arrives by the time asked for.
- **Berlin time.** The time picked in the planner and the station clocks are Berlin time, also on a phone set to another time zone.
- **The next station.** Where an S-Bahn and a U-Bahn station's points overlap, the nearer one is taken, whatever the order of the network file.
- **Moved and stored data.** A trip with a malformed date, or a saved place with odd fields, is dropped or cleaned on loading and on a paste from the old address, instead of failing the whole history or keeping fields the app never writes.
- **Simpler code.** The stop count is worked out in one place, only from a firm fix, and the two route sorts share one tie-breaker.

## v0.5.11 (2026-12-16)

Trip fixes from the owner's rides: getting off at the right stop, also on a later train than planned, underground, or on the wrong train.

- **Get off only where the GPS says so.** "Get off at the next stop" and "Get off here" now need a fresh, precise fix (under 20 s old, within 100 m) that puts the rider past the last stop before theirs, or close to their station. The timetable alone never says it any more: a later train than planned, underground, was told to get off two stops early. The banner, the spoken alerts and the screen reader follow the same rule, and after coming back to the app nothing is said until a new fix confirms where the train is.
- **No stop count from the timetable.** Without such a fix, the banner shows the station to get off at and the arrival time ("17 min · arr. 15:45"); "3 stops" comes back with the next precise fix.
- **Stayed on?** Still on the train 500 m past the station to get off at, the trip finds a new route from the next S-Bahn or U-Bahn station, for when the train gets there: "You stayed on: new route from Wuhlheide".
- **On another train?** Lines that share a track split further on. Once the train is more than 300 m off the planned line, the trip finds a new route from that train's next station: "You're on another train: new route from Lichtenberg". On the shared track the two can't be told apart, so nothing changes there.

## v0.5.10 (2026-12-16)

Route fixes from the owner's rides. The route cards change order, and the control above them only selects.

- **Cards by cycling.** Among the train options arriving within 15 minutes of the earliest one, the one with the least cycling comes first; later ones follow under "Other options", by arrival; Bike only is always last. Waiting a few minutes for a train that saves a lot of riding now shows at the top, and says so ("−14 min cycling · arrives 3 min later"). Fastest, Least cycling and Most cycling stay on their cards.
- **"Select route"** replaces "Show first": it selects the card with that label and draws it on the map, without reordering. The stored choice is kept.
- **Short rides are no longer dropped.** A train of up to 3 stops is treated as a short hop only when riding would be as fast. Before, any train of 3 stops or fewer counted, so a 5 km S-Bahn ride that beat riding could disappear. A one-stop tram to a train you could ride to in time is now dropped.
- **Stay on to a better stop.** When the same train reaches a later stop with less riding from there, that option replaces the earlier stop (arriving at most a minute later), or is added after it (up to 5 minutes later, when it saves at least as much riding as it costs). It never shows twice.
- **Leaving by the elevator.** A bike leg that starts at a station elevator on the far side of the station joins the route where the whole ride is shortest, instead of riding back past the platform.
- **Dirt tracks.** Like cobblestones, the server now counts a bike leg's metres on unpaved tracks and paths that bikes aren't meant to use. A leg with some of them gets one more option, round them, from BRouter. BRouter's profile also makes unpaved tracks costlier.

## v0.5.9 (2026-12-16)

An accessibility pass to WCAG 2.2 AA, from an audit of the app at a phone's width in light and dark mode. Nothing changes in what the app plans or how a trip runs.

- **Dark mode reads properly.** Blue text (the chosen saved place, "Fastest", live times) is a lighter blue in dark mode; the spoken-alerts Test button, which was nearly invisible, has a proper style; the date picker's icon, checkboxes and scrollbars follow the phone's light or dark setting; late and cancelled departures, placeholders and the trip banner's notes are readable too.
- **Bigger targets for a gloved thumb.** 44 px for the map buttons, End and Resume on the trip, Done and Close on the sheets, and the main buttons and fields; 40 px for saved-place chips, segments, "Save as" and route rows. On a trip, the map buttons move above an open question instead of sitting under it.
- **Screen readers.** On a trip, VoiceOver no longer repeats the banner on every GPS fix. It says one sentence when the instruction changes ("Turn right onto Schadowstraße.", "Take the S7 towards Potsdam Hbf. Platform 3. Board at the back.", "Get off now, Karlshorst.", "Trip paused."), with or without Spoken alerts; a cancelled train is announced as an alert. The pages have a main landmark and headings in order.
- **Zoom.** Pinch zoom works again on Android; text fields stay at 16 px so the iPhone still doesn't zoom into them.
- The map credits sit on a white box, and the S-Bahn sign is a shade darker green, both readable over any map.
- PRODUCT.md describes who the app is for and what future design work must keep.

## v0.5.8 (2026-12-03)

Velobahn moves to [velobahn.app](https://velobahn.app). The first address, bike-project-lovat.vercel.app, still works.

- **Move my data.** Each address keeps its own data on the phone, so velobahn.app starts empty. On the old address, Settings → "Move my data to velobahn.app" copies one code and opens the new address. On velobahn.app, Settings → "Paste data from the old address" shows what the code holds ("4 saved places · 4 trips · settings") and adds it on a tap. Nothing already there is replaced, duplicates are skipped, and a broken code writes nothing. The code goes by the clipboard only: never in a link, never to a server.
- After the copy, the old address shows a line that can be closed: "Velobahn now lives at velobahn.app. Your data was copied there."
- The User-Agent sent to the services we use is now `Velobahn/0.5.8 (contact: hello@velobahn.app)`; the data-build scripts send the same contact.
- `docs/media/social-preview.png` (1280×640): the image to upload as the repository's social preview (Settings → General → Social preview); not used in the app or the README.

## v0.5.7 (2026-12-01)

The README shows the app as it looks on a phone in dark mode: a 40-second demo of a whole trip (with a 20-second loop that plays on the page), and new screenshots in a phone frame, among them waiting with "Board at the back", the get-off alerts and an elevator out of service. No change to what the app does.

## v0.5.6 (2026-12-01)

Portfolio pass: a new README, docs/architecture.md, this changelog, CI on every pull request, a licence and screenshots; no change to what the app does.

## v0.5.5 (2026-11-30)

Batch review of v0.5.2–v0.5.4: safe FaSta diagnostics, deterministic equipment matching, outage-aware transfers and boarding advice, accurate final-approach direction, speech cancellation on hide and End (a phrase cut off half said is said again on return within its minute), and cancellable elevator checks that continue through the get-off banner and refresh the map. Shared request timeout handling; regression tests pass in the default timezone and UTC. Speech history remains in memory, so a reload can repeat an alert; storage stays unchanged.

## v0.5.4 (2026-11-30)

Each S-Bahn and U-Bahn train says where to board it ("Platform 2 · Board at the front") so you get off next to the elevator, on the route card and while waiting.

## v0.5.3 (2026-11-30)

The app is now called Velobahn; on a train it says "Get off at the next station, …" and "Get off now, …" (Settings: Spoken alerts, with a Test button).

## v0.5.2 (2026-11-30)

Live elevator status from DB FaSta at S-Bahn and regional stations: an elevator out of service counts as stairs in Required and Preferred, says "⚠️ Elevator out of service at …" on the card and at Start, shows crossed out on the map, and is checked again on the way (at boarding and every 5 min), with New route offered.

## v0.5.1 (2026-11-30)

Review fixes for delayed GPS observations, short turns and U-turn crossings, nearby corners and fork hints, train bends at stops, heading without speed, and elevator ranking across short hops and fallback trains; existing profile rules and limits preserved.

## v0.5.0 (2026-11-30)

Elevators in Settings (Required, Preferred, Doesn't matter; Required for an e-bike): routes through a station with stairs only are left out or moved down, with "⚠️ No elevator at …" or "⚠️ Stairs at …" on the card, a stairs chip on the map and a line at Start; from OpenStreetMap, live status to come.

## v0.4.5 (2026-11-30)

A turn banner like Apple Maps' (a drawn junction, the distance, the street to take, "Then" for the turn right after), no "turn left/right" where the route only moves onto the cycle track, U-turns across a street's two carriageways said, train lines without zigzags at the stops, a small elevator chip that gives way to station signs, and a steadier position arrow.

## v0.4.4 (2026-11-30)

Still in the station 3 min after your train left, the trip knows you missed it and rolls on to the next one; a paused trip ends when you walk to the destination; End away from the destination asks first; and the arrival shows "−2 min" in green or "+3 min" in red against the plan at Start.

## v0.4.3 (2026-11-29)

A route card's other trains and next departures leave out the types of train you switched off, and trains taken while a trip is paused never count in History or the CSV.

## v0.4.2 (2026-11-29)

Review fixes for pause/resume requests, restored paused trips, in-memory settings, stale or repeated Start taps, elevator turn instructions, and the CSV export’s shared address-lookup budget.

## v0.4.1 (2026-11-29)

Your bike ticket in Settings (AB, ABC or none), and each route says once what it needs: a zone C extension, a fare check beyond ABC, or that a bike ticket is required.

## v0.4.0 (2026-11-29)

Settings: your bike (normal or e-bike) and its average speed, used for every route and time, and the types of train to leave out.

## v0.3.20 (2026-11-29)

A bike leg to an S-Bahn, U-Bahn or regional station ends at the street elevator to your train's platform, and one leaving a station starts at it, with 🛗 on the map, in the route card and in the trip banner.

## v0.3.19 (2026-11-29)

The CSV export gives street addresses for From and To, with saved names in a new Notes column, and lets you mark a whole period's trips as work trips at once.

## v0.3.18 (2026-11-29)

A trip can be paused, with nothing counting until you resume, and the app asks "Taking a break?" when you stand still for a while or the trip runs long, instead of ever ending it by itself.

## v0.3.17 (2026-11-28)

Once you are on a train, the red warning about a cancelled train and its New route button go away.

## v0.3.16 (2026-11-28)

Review fixes for long platform waits, early boarding, cancelled-train matching, stable train detection, the boarded train’s get-off warning and arrival, and short-hop replacements found by Least cycling.

## v0.3.15 (2026-11-28)

Waiting at the station, trip mode moves on to the next train to the same stop each time one leaves without you, and follows the one you take.

## v0.3.14 (2026-11-28)

The weather chip shows what it feels like, with its emoji centred, and the next hours show it for each hour; a rain emoji always has its chance under it.

## v0.3.13 (2026-11-28)

Trip mode spots an earlier train boarded, finds a new route sooner and as often as needed, says how far off the route you are instead of a false arrival, and rides instead of a pointless short train hop.

## v0.3.12 (2026-11-23)

Code cleanup: shared request handling, daily counters and sheets; fixes for cancelled requests, malformed list links and blocked preference storage, with stored data and service limits unchanged.

## v0.3.11 (2026-11-23)

History exports a CSV of a period's trips, all or work trips only, made on the phone; each trip can be marked as a work trip.

## v0.3.10 (2026-11-23)

The weather chip shows the weather's emoji, and a tap opens the next 12 hours.

## v0.3.9 (2026-11-23)

With Bike + train, when only the ride all the way comes back, one more search finds trains whose timetable doesn't say they carry bikes, marked "Bikes may not be allowed".

## v0.3.8 (2026-11-23)

The route list: arrivals within 2 minutes tie and the tie goes to fewer transfers, then less cycling; train options follow when riding all the way is fastest; no repeated options.

## v0.3.7 (2026-11-23)

Four trip-mode fixes from real rides: a late train with poor GPS, a new route with poor fixes in a station, no freeze on End after a long ride, and arrival within 30 m of the destination.

## v0.3.6 (2026-11-20)

Trip mode accepts any train that goes straight to the same get-off station.

## v0.3.5 (2026-11-20)

An opened train leg says how many stops come before you get off, and lists other trains from the same station to the same get-off station.

## v0.3.4 (2026-11-19)

A train without a platform in Transitous is looked up on the BVG's departure board when its route card opens.

## v0.3.3 (2026-11-19)

Platforms wherever they are known: a "Platform 2" badge on each train leg, big in the trip banner while waiting, amber with "was 1" when the train was moved.

## v0.3.2 (2026-11-19)

Route cards start compact and open one at a time; picking a route on the map opens its card.

## v0.3.1 (2026-11-19)

Departures from the map: a tap on a station opens its next trains, with delay, platform, cancellations and whether bikes are allowed.

## v0.3.0 (2026-11-19)

Three route profiles side by side: Fastest, Least cycling (its own search, with short rides to and from the trains) and Most cycling, each card saying only what differs from Fastest ("+11 min cycling · arrives 9 min later").

## v0.2.28 (2026-11-19)

In Saved places, "More fixed places" has its own line, with the Work, School and Gym chips together below it.

## v0.2.27 (2026-11-19)

The history shows each trip with a small drawing of the way taken, and a tap opens it on a map; traces stay on the device, for the newest 100 trips.

## v0.2.26 (2026-11-19)

Bike only, for the whole way by bike without trains, and one more option round the cobblestones, by BRouter, when a bike leg has a lot of them.

## v0.2.25 (2026-11-19)

A list link pasted with Google's Share text imports, Work can be switched off like School and Gym, the S and U signs are centred, and a station's card has Route here.

## v0.2.24 (2026-11-18)

Route cards say how much of a route is on cobblestones and mark an option about as fast with fewer of them, and warn when a bike leg rides a long way round a station.

## v0.2.23 (2026-11-18)

Cancelled trains are struck through and can't be started, and the BVG's own boards are checked on Start and near each station, with a red warning and New route if the train is cancelled.

## v0.2.22 (2026-11-18)

A history of the trips ridden, with this week's and this month's km by bike and by train and the time saved, kept only on the device; Next.js 16.4.6.

## v0.2.21 (2026-11-18)

Import a shared Google Maps list by pasting its link, into a new list or an existing one, with a preview before saving.

## v0.2.20 (2026-11-18)

School and Gym can be switched on as fixed places next to Home and Work.

## v0.2.19 (2026-11-18)

Swipe right copies a saved place's address again, the weather shows from the moment the app opens, station names show on hover or tap, and during a trip the train's stops are drawn with their names.

## v0.2.18 (2026-11-18)

A trip survives the phone closing the app in the background, train lines are drawn once instead of two or three times side by side, no new route is fetched while you are on the train, and a train that has already left is called missed.

## v0.2.17 (2026-11-08)

The weather now goes through our own server, so Open-Meteo never sees the phone, and after a trip the map opens around where the rider is.

## v0.2.16 (2026-11-08)

Legs in a route card open with a tap: a bike leg shows itself on the map, a train leg lists its stops and the next departures of the same line, cancelled ones struck through. A small weather chip on the map shows the temperature and the chance of rain or snow.

## v0.2.15 (2026-11-08)

On the train, stops and minutes come from where the train really is, swipe right on a saved place shows a Copy button, a blue dot shows where you are on the planner map, and a station as destination keeps its short name.

## v0.2.14 (2026-11-08)

The trip banner changes with each moment of the trip: green while riding, blue while waiting for the train, dark on the train with the stops left, and orange when it is time to get off.

## v0.2.13 (2026-11-07)

Swipe right to copy the address of a saved place, and a question before a list's new icon replaces the icons of its places.

## v0.2.12 (2026-11-07)

Find route always answers, one tap on a saved place sets the destination, and the map shows only your own line while riding.

## v0.2.11 (2026-11-07)

The trip ends by itself on arrival, a countdown to the next step in the trip banner, and the screen stays on while riding and while planning.

## v0.2.10 (2026-11-05)

Swipe left to delete a saved place, a clear smiley button for the full emoji list, and a list's icon now applies to every place in it.

## v0.2.9 (2026-11-05)

Fixes after using saved places on a real iPhone: edit the address of any saved place, every emoji one tap away, lists that fold, map icons centred in their circle, and no more Home → Work buttons.

## v0.2.8 (2026-11-04)

Saved places. Home, Work and your own places are one tap away under the address fields, each with a name and an emoji icon that also shows on the map, grouped in simple lists and stored only in your browser.

## v0.2.7 (2026-11-04)

The S-Bahn and U-Bahn network follows Google Maps: thin lines first, small signs only when zoomed in.

## v0.2.6 (2026-11-04)

S-Bahn and U-Bahn lines and signs stay on the map until the towns around Berlin appear, with bigger signs and no road numbers.

## v0.2.5 (2026-11-04)

The train to take stands out from the other lines; the bike route is indigo, so it no longer looks like the S3.

## v0.2.4 (2026-11-03)

Fixes the trip screen on iPhone (stretched map, banner and bar running off the screen).

## v0.2.3 (2026-11-02)

Flat 2D map by default with a 3D button, every S-Bahn and U-Bahn line and station on the map, thinner route lines when zoomed out, the trip banner clear of the iPhone status bar, and a fix attempt for "Undo Typing".

## v0.2.2 (2026-11-02)

Design pass after comparing with Google Maps and Apple Maps (exact line colours, map-on-top phone layout, Start in the route card).

## v0.2.1 (2026-11-02)

Fixes from the first rides: live arrival time, a smooth heading arrow, train detection at the platform, automatic re-routing, "Your location" as the start, Maps-style colours, 13.3 km/h.

## v0.2 (2026-10-31)

"Start trip" follows you on the map with GPS, with turn-by-turn prompts on bike legs and boarding/get-off prompts on trains.

## v0.1 (2026-10-29)

Address search, Home/Work, leave now / leave at / arrive by, and bike → train → bike routes from Transitous drawn on a map.
