# Velobahn v0.9.0 · Polish decisions · 31 December 2026

Ship D1–D11 together. D12 can wait. The priority is what a rider sees before boarding, then what they agree to share.

**Review basis.** I ran v0.8.0 (`f2d2939`) locally with the sync and report mocks in Chrome at 430 × 932 and 1280 × 860, light and dark, with a 375 × 667 stress check. I replayed the U Krumme Lanke → TU Berlin recording and simulated S Westend → Mauerpark with a replacement bus and two long notices in separate runs. Trip checks used blocked location and unavailable trip storage to exercise the in-memory banner. I tried mock sign-in, a mock report, a disconnected send and `/?settings=ticket`. These are emulated views. Physical iPhone, installed push, the production offline shell and VoiceOver remain release checks.

**Scope.** Keep the December [audit](../2026-12-16-audit-fixes.md) and [icon](../2026-12-18-app-icon/decision.md) decisions except where specified below. Follow [P10–P12 and the shipped roadmap](../../../docs/decisions.md) for sync, counts and feedback. Keep all data, request, timing, routing, ordering and storage rules. Retain the current copy and behaviour for states that a decision leaves unchanged. No added assets, dependencies or services. All measurements are CSS px. Use the existing system type and `app/globals.css` tokens in both themes. Every input, select and textarea stays at least 16px, including after any font shorthand. Keep pinch zoom.

## D1 · Must-have · Tell riders about the bus before they board

**Where** — `components/ItineraryList.tsx` (open card, LegDetail, TrainDetails), `components/TripPanel.tsx` (waiting instruction and announcement), `lib/train-notices.ts`.

**Problem** — I could press Start without seeing the known bus warning. It took a second tap on the leg to find it. In trip mode “Train in 6 min” and the screen-reader instruction “Take the S41” appeared alongside “Replacement bus instead of the S41.”

**Decision**

- On the **open** card, put each known replacement directly above Start in leg order. Use the existing `.leg-note` amber tint, `--fg`, margin `0 12px 8px`, padding `8px 10px`, radius 8px, 15px/1.35. First line bold “Replacement bus instead of the {line}.” Second line “Bikes may not be allowed.” Associate it with Start via `aria-describedby`. Keep Start available. Keep the same warning first in the expanded leg’s Notices list. Suppress that leg’s platform and boarding advice while the replacement applies.
- For the **same scheduled train** while waiting, use the existing blue banner, line badge and 28px headline “Check at {station}”. Below, use “Planned {time} · {line}” with the scheduled Berlin time. Keep the two warning sentences and OK in amber. Suppress the train countdown, platform, boarding advice, arrival pulse and “Take the …” for that service. After OK dismiss the warning once and keep the neutral headline and planned time while that replacement is known. No bus departure time, cancellation or guarantee about bikes.
- Use only existing results for the matching leg. Keep the affected train identity in the trip view’s memory independently of the dismissible notice. Clear it on leaving the leg, a new route without that train or a superseding known train result. Preserve the existing loss of in-memory notices on reload. A different offered train, a cancellation, riding directions and get-off instructions retain their own priority. While loading, on a failed check, offline or unknown without the replacement flag, add nothing. Never infer a bus from a missing train.

**Acceptance** — Use FEAT-004’s S42 answer at S Westend in both the platform and Start views. Before expanding the leg the warning precedes Start. While waiting, dismiss it and advance a minute. No boarding instruction for that S42 returns. Check the S41 control, an unknown answer and a reroute dropping the leg. Request counts and the underlying train status stay unchanged.

## D2 · Must-have · Keep More and OK reachable

**Where** — `components/TripPanel.tsx` (trip banner, notice and live regions), `app/globals.css` (`.trip-banner`, `.trip-notice`, `.trip-notice-actions`).

**Problem** — With two long summaries and details plus a location error, the expanded banner was 761px tall at 430px wide. At 375 × 667, OK began at y=684. The page cannot scroll. More also removes the focused button and the entire interactive notice is a live region.

**Decision**

- Keep the 10px top inset plus safe area, 560px maximum width and 8px banner gap. Cap the banner at the smaller of 60dvh and the space from its top to 10px above the map toggles. That space is `100dvh − safe areas (top + bottom) − var(--trip-bar-h, 106px) − var(--trip-question-space, 0px) − 144px` (10 + 26 + 10 + 88 + 10). Use one vertical scroll area for overflow, native scrolling, `overscroll-behavior: contain`, non-shrinking children and `overflow-wrap: anywhere`. Keep the instruction first. Pin the notice actions to the bottom **within the notice** on opaque warning fill. Reserve their height in scroll padding so text can pass fully above them. Below 176px of available space, keep the same gap and let the full banner scroll, including the action row. Remove stickiness in this case so actions never cover the instruction. Keep Pause, End and the question clear.
- Keep “Notice for the {line} at {station}”, each summary, its distinct detail after More and “Updated {d MMM}” only when known. Use existing warning colours `#78350f` on `#fef3c7` (8.15:1) in both themes. Title 16px/1.25 bold, body 15px/1.35, date 13px/1.35 at full opacity. Leave 4px inside an item and 8px between items. Keep controls at least 64 × 44 with 8px gap and a 2px `currentColor` inset focus outline at −3px. Dark `--focus` against this fixed amber is only 2.28:1.
- Keep the More button mounted when detail exists. Toggle “More” / “Less” with `aria-expanded` and `aria-controls`. Keep focus there and reveal the start of the first new paragraph without animation. OK dismisses. If focus was inside, return it to the current instruction (`tabIndex=-1`). No More for identical text or a bus. No banner or empty space for an absent notice.
- Remove `role=status` from the interactive block. Use the existing polite trip announcer once per notice identity, after the current instruction, without interrupting cancellation or get-off. Say “Notice for the {line} at {station}.” or “Replacement bus instead of the {line}. Bikes may not be allowed.” Keep operator text available for manual reading. No repeat on expand, collapse, dismissal, ticks or GPS updates. Preserve the separate, optional short spoken alerts, pause and visibility rules.

**Acceptance** — At all three sizes, try two 280-character summaries with distinct 280-character bodies, a missing date, a long unbroken word, location blocked and End confirmation. Scroll to the last word, operate More → Less → OK with touch and keyboard and verify no trapped focus or hidden action. With VoiceOver and Spoken alerts off, hear the short notice once. Repeat with alerts on and verify the app never speaks operator prose.

## D3 · Must-have · Make storage copy agree with sync

**Where** — `components/Planner.tsx` (below routes and saved places), `components/HistorySheet.tsx` (footer), `components/SavedPlacesSheet.tsx` (list footer), `components/Backup.tsx` (BackupSettings).

**Problem** — The mock account showed “Synced” just above “Your trips, saved places and settings live only on this phone.” The route footer and History also promise that the route never leaves the device.

**Decision** — Keep 13px/1.4 `--muted` copy in place. Use these replacements.

| Location | Exact English |
|---|---|
| Planner, GPS paragraph | “Start follows you on the map with GPS. We use your location to find a route from where you are or to reroute you. To avoid cobblestones, we send the start and end of that bike leg to BRouter. History saves the path you rode on this device.” |
| Planner saved row and Saved places footer | “Saved places are stored on this device.” Keep Manage where it is. |
| History footer | “This device saves each trip and the path you rode. For CSV export, we send the start and end once to look up missing street addresses. You choose where to share the file. Tap a trip for its map or swipe left to delete it.” |
| Backup group while sync is enabled, including syncing or paused | “Sync sends a locked copy of your trips, saved places and settings to the server. Save a backup for a separate copy you can restore.” |

When sync is offered, append “With sync on, Velobahn also saves a locked copy on the server.” to the History and planner GPS paragraphs and both saved-places notes. This describes the setting without promising that the latest update succeeded. Keep the existing local Backup warning when sync is off and the existing reminder eligibility. No new status row, onboarding or account prompt.

**Acceptance** — Compare signed out, newly connected, synced, paused offline and database absent. An enabled account never sees “only on this phone”, “only in this browser” or “never sent anywhere” about synced data. The local-only build never suggests enabling sync. CSV and backup actions remain intact.

## D4 · Must-have · Show exactly what a report includes

**Where** — `components/ReportSheet.tsx`, `lib/report.ts` (display strings), `components/Planner.tsx` (existing search prop), `app/globals.css`.

**Problem** — A report without results mentions a box that is missing. With results the rider cannot see which places they would share. The replay produced nine routes, but the attachment contains at most eight. “Anything else about you” promises too much for free text and place names.

**Decision** — Keep “Report a problem”, “What went wrong?” and six rows, minimum 132px. Order the body as follows, with 12px gaps.

1. Textarea at 16px/1.4 with 8px 12px padding. Under it at 6px, show “Leave out your name and address.” and a right-aligned “{used} / 1000” using the field’s actual length. Wrap if needed. Associate both with the field. No live announcement per character.
2. Only with a search, show the unchecked “Attach this search” row, 44px minimum, 22px native checkbox in `--accent`, 10px gap. Beneath the label show “{from} → {to}” and “Includes these place names and {n} routes with times and leg details.” Use “1 route” for one. Read names and count directly from the attachment, wrap anywhere, and describe the checkbox with both lines. Keep them visible before selection. No extra lookup or coordinates.
3. In both paths show “Stored in Frankfurt (EU) for 180 days, then deleted. We keep your report and the app version. We don’t store your IP address with the report.” Use 13px/1.4 `--muted` on `--bg` for help and privacy. Then error if any, then Send.

**Acceptance** — Open from Settings before a search, then after the nine-card replay, then from results. Expect zero attachment references in the first case and two public names plus “8 routes” in the others. Reopen after checking the box. It starts off. Compare mock submissions with and without consent. Only the opted-in one contains the existing search object.

## D5 · Must-have · Keep report focus and feedback inside the sheet

**Where** — `components/Planner.tsx`, `components/SettingsSheet.tsx`, `components/Sheet.tsx`, `components/ReportSheet.tsx`.

**Problem** — After sending, focus fell to the document body. Closing a report opened from Settings also lost the rider’s position. During sending the fields still accept edits that cannot reach the submitted report.

**Decision** — Keep native modal behaviour. When launched from Settings leave that sheet mounted and inert behind Report. Open on Cancel, then Tab to the textarea, optional checkbox and Send. Do not open the keyboard until the rider chooses the field. Cancel, Done and Escape close only the top dialog and restore focus and scroll at the original trigger. If gone, use the Settings gear or Find route, according to origin.

- Empty or whitespace only disables Send. While sending, use “Sending…”, a polite status, read-only text, disabled checkbox and disabled submit. Replace Cancel with “Close” during the request so closing does not imply cancellation. Do not promise delivery or queue a retry.
- On failure restore editing and keep the text and choice. Use one `role=alert` at 15px/1.4 in `--error`. Keep “Couldn't send the report. Check your connection and try again.” and “Too many reports today. Try again tomorrow.” For a failed send while the browser reports offline use “You’re offline. Reconnect and tap Send.” Keep the existing retry rules.
- On success show “Thanks. Your report was sent.” in a persistent polite status region. Move focus to Done when the form disappears. No automatic close. Hide both launchers when the feature is unavailable.

**Acceptance** — From both launchers tab forward and back, send with a delayed mock, fail offline, retry, simulate the daily limit, then succeed. No second submission while busy, no lost text on failure, no background focus and no duplicate success reading. Escape from Report returns to the same Settings row or route footer.

## D6 · Must-have · Explain what the usage switch changes

**Where** — `components/SettingsSheet.tsx` (Usage counts), `lib/usage-counts.ts` (display text).

**Problem** — Seven lines under an off switch combine automatic search totals with optional trip details. A rider cannot tell whether turning it off stops all counts.

**Decision** — Keep “Usage counts” and “Send anonymous usage counts”. Place these three paragraphs in order, 8px apart, 13px/1.4 in `--muted`. Connect the first two to the switch with `aria-describedby`.

> With this on, tapping Start sends the route profile, bike type, elevator setting and stations where the route says to get on and off.
>
> Even with this off, Velobahn counts searches, including failed searches and those with no results.
>
> We store daily totals in Frankfurt (EU) without identifiers, IP addresses, street addresses or coordinates. We use no cookies. We delete station totals below five the next night.

Keep the labelled 44px switch row, off by default, reflecting the current setting including synced changes. No spinner, delivery claim or offline error for a background count. Hide the group without the database.

**Acceptance** — With a fresh profile, read the off state and both explanations without toggling. In the mock, Start sends no count while off. When on, one Start sends one count. The trip still opens if that send fails.

## D7 · Must-have · Land on the bike ticket and explain push failures

**Where** — `components/SettingsSheet.tsx` (ticket target, TicketDates, install hint), `components/TicketPush.tsx`, `app/globals.css`.

**Problem** — At 430px, “My bike ticket” and the sticky header both started at y=93. The header hid the title and most choices. Focus stayed on Done. A failed push registration can silently switch back off.

**Decision**

- Use `scroll-padding-block-start: 60px` on `.sheet` for the 52px header plus 8px. On ticket entry only, focus the h3 with `tabIndex=-1` and scroll it to that offset without animation. Next Tab goes to the checked ticket choice. Label the dates “Valid from” and “Valid until”. Stack each 13px semibold label over its 16px, 44px-high native field with 4px gap. Use two equal columns with 12px gap at 344px or more of available row width, otherwise one with 8px row gap. Keep both optional.
- Keep “Notify me the day before and on the last day” as a full-width 44px minimum row with a native 22px checkbox exposed as a switch. Without an end date, while checking availability or when unsupported or unconfigured, omit it. Ask permission only on activation. Disable while pending and announce “Updating notifications…” politely. Keep the existing iPhone installation and permission-denied alerts. For a failed turn-on keep it off and show “Couldn't turn on notifications. Check your connection and try again.” Use the existing `.settings-note` with `role=alert` and associate it with the switch. Clear stale help on the next attempt. This replaces the silent generic failure in `tests/ticket-push-view.test.ts`.
- Treat the separate iPhone install hint as information. Use `--surface`, `--fg`, 12px padding, 8px radius, 14px/1.4, 6px paragraph gap. “Tap Share, then Add to Home Screen.” Follow with “The Home Screen app keeps its data separate from Safari. Save a backup here and restore it there.” When sync is offered, append “You can also use sync.” Keep the existing visibility rules.

**Acceptance** — Open `/?settings=ticket` at both widths. The heading clears the header and both field labels are read correctly. Try None, AB with no dates, an end date, a delayed answer, denied permission, failure after the toggle appears and success. Check browser versus installed iPhone. No permission prompt on load or date entry.

## D8 · Must-have · Carry focus through sign-in and protect the sync key

**Where** — `components/SyncSettings.tsx` (TurnOn and SignedIn), `lib/sync-text.ts`, `app/globals.css`.

**Problem** — The email and key fields measured 36–37px high, Cancel and Send a new code 18px. After Verify the focused field vanished. A failed Copy looks like no action. The delete confirmation looks like a routine blue primary action.

**Decision**

- After a rider advances, focus email → code → “Your sync key” label on first setup or the existing-key field on another device → sync status on success. Use `tabIndex=-1` for programmatic text targets. Cancel returns to Turn on sync. Do not steal focus on a background refresh. Keep native email, numeric code, Passwords fields and autocomplete. Keep the full key selectable in its grouped 17px monospace rendering. Allow breaks at hyphens first, remove `word-break: break-all`, use `overflow-wrap: anywhere` on long labels and `min-width: 0` on grid children. Never put key contents in live regions.
- Keep form actions in source order, wrapping with 8px gaps. Preserve required fields and the disabled Turn on sync until “I saved my sync key” is checked. During work keep existing disabling and add one polite status, “Sending code…”, “Checking code…” or “Turning on sync…”. Associate existing code and key errors with the field, mark invalid only for invalid input and return focus there. Keep “Syncing…”, “Synced · {time or date}” and existing paused reasons including “Sync paused: no connection”. Keep Sync now disabled while syncing.
- Give Copy the accessible name “Copy sync key”. On success use “Copied”. On failure show “Couldn't copy the key. Select it and copy it manually.” as a 14px `--error` alert. For signed-in disclosure, toggle “Show sync key” / “Hide sync key” and `aria-expanded`. Keep both confirmation questions. Focus Cancel first, return to the opener on cancellation and use the outlined pill with `--error` text and border for the final Delete my account. No success before confirmation from the server.

**Acceptance** — Use a long example.com email, a wrong code then mock 123456, both key paths, clipboard refusal and offline sync. Keyboard focus stays visible and the sheet never scrolls horizontally at 375 or 430px. All seven key groups fit on one line at 430px with default text. Check the mock delete cancellation and failure without touching a real account.

## D9 · Must-have · Make badge text and fields legible in both themes

**Where** — `lib/line-colors.ts` (lineStyle), `components/ItineraryList.tsx`, `components/StationSheet.tsx`, `components/TripPanel.tsx`, `app/globals.css`.

**Problem** — Nine line fills fail 4.5:1 with their current white text. In the TU Berlin replay U3 was 3.26:1 and U2 was 3.78:1. Cancellation opacity reduces contrast again. Empty fields use the same faint outline as decorative dividers.

**Decision** — Refine December §5 for **lettering only**. Keep every line fill, map stroke, S/U sign and bike indigo. Use existing BLACK on S15, S2, S25, S26, S42, U2, U3, U6 and U7. Keep the remaining fixed foregrounds. For a supplied six-digit regional colour choose the higher WCAG sRGB contrast of existing BLACK and WHITE. Set cancelled chips and station destinations to opacity 1. Retain the strike and “Cancelled” in `--error`.

Use 1px solid `--muted` on `--bg` for address, date/time, sheet text, select, report, sync and move-code field boundaries (5.12:1 light, 6.99:1 dark). Leave decorative dividers at `--border`. Keep the 2px `--focus` ring with 2px offset on themed surfaces. In clipped itinerary headers use a 2px inset `--focus` outline at −6px, clear of the selected stripe.

**Acceptance** — Check every fixed pair and a supplied `#888888` at ≥4.5:1, including cancelled rows. U3 now measures 6.44:1 and U2 5.56:1. Check empty field boundaries and focus rings at ≥3:1. Compare map colours before and after.

## D10 · Must-have · Give the new controls a full tap area and predictable keys

**Where** — `app/globals.css`, `components/Planner.tsx`, `components/TimeControl.tsx`, `components/SettingsSheet.tsx`, `components/SyncSettings.tsx`, `components/ItineraryList.tsx`, `components/TicketReminder.tsx`.

**Problem** — Both Report a problem triggers measured 105 × 16px. Settings and the profile segments were 40px high. Radio groups require tabbing through each choice and arrow keys do not select a neighbour.

**Decision** — Extend December §4’s 44px standard to the affected planning controls because the dense rows now sit beside full-height actions. Measure the button or associated label, with no overlapping hit areas.

- Use a 44px square for the gear and ticket reminder close button, named “Settings” and “Close ticket reminder”. Give History, `.segmented button`, `.leg-tap`, sync fields and sync action links 44px minima on both axes. Preserve the existing inset segment focus. Keep compact chips and Save as at their prior 40px minimum.
- Use one underlined, left-aligned 15px semibold `--accent-text` button with a 44px minimum height in each existing report location. Remove “Something wrong?” Keep “Report a problem” in both. Preserve feature gates and the results-only placement below routes.
- For How, When, Select route, Your bike, Elevators and My bike ticket, Tab visits the checked radio once. Arrows move and select with wrapping, Space selects, Tab exits. Name the time group from “When”. Keep the existing change handlers. Expose the actual highlighted route with `aria-current=true` on its header only, independent of `aria-expanded` and the remembered profile.

**Acceptance** — Check rendered rectangles at 430px and in the 400px desktop planner. Use keyboard alone to choose a profile, open a different card, then close it. One route remains current. Preserve Fastest → Least cycling → Most cycling, combined labels, remaining trains, Other options and the unlabelled bike-only ride last. Keep the labelled bike-only exception. Never reorder on selection.

## D11 · Must-have · Announce search outcomes once and respect reduced motion

**Where** — `components/Planner.tsx` (results), `components/ItineraryList.tsx` (selected route), `app/globals.css`, `components/RouteMap.tsx` (verification).

**Problem** — The entire results section is live, including route text, notices, GPS copy and the report action. Opening details can cause a second reading. The selected card still scrolls smoothly and leg chevrons rotate even when motion is reduced.

**Decision** — Keep results browsable under “Routes”. Move live feedback to one persistent polite atomic status outside the list. Idle is silent. While searching, keep Find route disabled and announce “Searching…”. On completion announce “1 route found.” or “{n} routes found.” once per search. Zero results use “No bike route found. Try Bike + train.” or “No route found. Try another time.” For a network failure while offline use “You’re offline. Reconnect and tap Find route.” Otherwise preserve specific server and input errors. Show errors in `--error` and empty results in `--fg`, 15px/1.4, 8px below the action. Announce the same outcome once. Retain entered places and the existing retry action. No offline promise about live services.

With `prefers-reduced-motion: reduce`, keep nearest-edge alignment with instant scrolling. Set `.leg-chevron` transition to none and `.arrived`, `.arrived.paused` and `.swipe-copied` animation to none. Keep their visible states and existing removal timers. Retain the pulse and swipe overrides. Leave MapLibre’s reduced-motion handling enabled and preserve direct gestures.

**Acceptance** — Test delayed, zero, one, many, disconnected and retry responses. Expanding a leg or receiving a cobblestone alternative does not replay the results list. With reduced motion on, selection jumps once, chevrons snap and the trip pulse stays off. Arrival and copy confirmations still appear and clear. Check normal motion separately.

## D12 · Nice-to-have · Make ordinary notices discoverable on the open card

**Where** — `components/ItineraryList.tsx` (LegDetail and TrainDetails), `app/globals.css`.

**Problem** — A generic chevron gives no hint that a train’s stops and departures also contain an operator warning. “Notices” is currently only an accessible list name.

**Decision** — For a collapsed transit leg with ordinary alerts, put “Notices” next to the chevron inside the existing button, 13px semibold `--fg` on the existing `.leg-alerts` tint with 2px 6px padding and 6px radius. On expansion replace that hint with an h3 “Notices” above the list, 14px bold, margin `0 0 4px`. Keep the list name, increase list text to 14px/1.4, leave 6px between items and preserve deduplication and source order. A bus alone gets D1’s warning and the expanded heading, no extra collapsed hint. No empty header, spinner, “All clear” or extra request when data is absent.

**Acceptance** — Inspect a train with Transitous and BVG warnings, a replacement, hints only and a failed platform lookup. The chevron remains one control, the operator wording stays intact and notices occur once each inside the list.

---

**Implementation checks.** Add component or CSS coverage for the changed layouts, including the 430px key and colour pairs flagged in [the bug register](../../../docs/bugs.md). Keep BUG-013/083, BUG-074, BUG-081/082 and FEAT-001–004 intact. D4, D6 and D7 intentionally revise copy or silence asserted in `tests/report.test.ts`, `tests/report-sheet.test.ts`, `tests/usage-counts.test.ts`, `tests/usage-switch.test.ts` and `tests/ticket-push-view.test.ts`. Preserve every protected expectation. Only the roadmap can retire or rewrite a protected check. Verify the signed-in Backup variant separately from the existing signed-out wording. Check 200% zoom, an open keyboard and both colour schemes on device before release.
