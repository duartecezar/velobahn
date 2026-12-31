approve after fixes

## Blocking

1. **D1 · The bus warning survives a confirmed train.** In `components/TripPanel.tsx`, I returned FEAT-004’s S42 replacement at Start, left OK untouched, then simulated a running S42 on platform 1 at S Westend. The banner showed “Train in 4 min”, “Platform 1” and “Board at the front” above “Replacement bus instead of the S42.” The polite region also said “Take the S42”. When a running or cancelled result supersedes a replacement, clear both the replacement identity and the visible bus notice for that same `trainKey` in the same update. Preserve unrelated notices and accept any new notice from that answer. An unknown result alone must not clear a known replacement. Repeat FEAT-005’s supersession case **without tapping OK**.

2. **D1 · The replaced train still has an arrival platform.** In the open S42 card I supplied a timetable arrival track of 1 at S Halensee. The warning appeared above Start, but the leg still said “get off at S Halensee · Platform 1”. In `components/ItineraryList.tsx`, suppress the arrival platform in both `LegDetail` and the final row of `StopsOnTheWay` when `replacementBus` is true. Keep the get-off time and station. Check with an intermediate stop and a known arrival track. Neither “Platform 1” nor “Pl. 1” should appear for the replaced leg. Keep other trains’ platforms.

3. **D2 · The line badge splits the line number.** At both phone widths, the waiting banner showed “S4” over “1” or “2”. The inherited `overflow-wrap: anywhere` makes the two ring directions hard to distinguish. In `app/globals.css`, give `.trip-line` `white-space: nowrap`, `overflow-wrap: normal` and `width: max-content`. Set `.trip-instruction:has(> .trip-line)` to `grid-template-columns: minmax(56px, max-content) minmax(0, 1fr)`. Keep notice wrapping. In a temporary preview the badge went from two lines and 62px high to one line and 39px high with no horizontal overflow in Chrome or WebKit.

4. **D5 · Closing Report after a tap loses the opener in WebKit.** From results, Escape and Done jumped to Find route. At 375px the planner scrolled from 1997px back to 395px. From Settings, focus returned to the dialog itself. Keyboard activation returned correctly. In `components/Planner.tsx` and `components/SettingsSheet.tsx`, capture the tapped button’s `event.currentTarget` synchronously. In `components/Sheet.tsx`, restore that explicit opener after closing with `focus({ preventScroll: true })`. Use the gear or Find route only if the original trigger is gone. Test tap and keyboard launch from each place, then Cancel, Escape and Done. Focus must be on “Report a problem” at the original scroll position.

5. **D5 · Sending drops keyboard focus.** In `components/ReportSheet.tsx`, disabling a focused Send moved focus to the document body during a delayed request in both engines. In Chrome it stayed there after an offline failure. Enter could no longer retry. When submission disables the focused control, move focus to Close. On failure, return it to the re-enabled Send if focus is still on Close or has fallen to the body. Preserve deliberate focus elsewhere in the form. Keep the single alert, text and checkbox choice. On success keep the existing move to Done. Verify with a delayed send, an offline retry and a daily-limit response from both launchers.

## Non-blocking

6. **D3 · The local-only build suggests unavailable sync.** In iPhone browser emulation without the database, Settings hid Account & sync but still said “Turn on sync” just above Backup. In `components/SettingsSheet.tsx`, when `offered` is false, use “The Home Screen app keeps its own data, apart from Safari. Save a backup and restore it there.” Keep the rest of the hint unchanged.

7. **D4 · Attachment details occur twice in the accessibility tree.** Chrome included both place names and the route count in the checkbox name and again in its description. In `components/ReportSheet.tsx`, give the visible “Attach this search” span `id="report-attach-label"` and the input `aria-labelledby="report-attach-label"`. Keep `aria-describedby="report-places report-includes"` and the entire clickable label. The name should be just “Attach this search”, followed by the preview once.

8. **D3 · Storage notes use browser-default leading.** The GPS and synced Backup paragraphs computed to `line-height: normal`. Apply a shared class with `font-size: 13px`, `line-height: 1.4` and `color: var(--muted)` to the D3 paragraphs in Planner, History, Saved places and synced Backup. Expect 18.2px line height at default size. Leave unrelated small text alone.

9. **D4/D5 · Use typographic apostrophes throughout Report.** In `lib/report.ts`, change the generic failure to “Couldn’t send the report. Check your connection and try again.” This aligns it with “don’t” and “You’re” in the same sheet. Leave other screens alone.

## Acceptance checks

Reviewed `535f28e` with local mocks in Chrome and WebKit at 430 × 932 and 375 × 667, light and dark. Also checked the long banner at 1280 × 860 and the no-database build separately. All 124 targeted tests passed.

- **D1–D2** — The recorded S42 answer rendered above Start and first in the expanded notices. “Check at S Westend” is the right short form. It held after OK and a minute tick. S41, unknown and reroute controls passed. Two 280-character notices, an unbroken word, a missing date, blocked location and End confirmation left the last line and actions reachable. The polite region emitted one short notice. With spoken alerts enabled the development build invoked the short speech call twice on mount, consistent with development effect replay. Neither call included operator text.
- **D3–D5** — Backup copy switched correctly through signed out, syncing, synced and paused. U Krumme Lanke → TU Berlin produced nine cards and an accurate eight-route preview. No search meant no checkbox. Reopening reset consent. Only opted-in submissions included the search. Delayed, failed, offline, limited and successful submissions preserved the intended data and feedback.
- **D6** — The 44px switch started off, with both explanations associated. Off sent zero counts. On sent one, and blocking that request did not prevent trip entry. No change requested.

The 200% check used Chrome page magnification. Physical iPhone, the on-screen keyboard and actual VoiceOver output remain unverified. Speech checks used the live-region text and speech API calls.

**approve after fixes · 5 blocking findings**
