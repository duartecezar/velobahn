approve after fixes

## Blocking

1. **D1 · A cancelled S42 still tells the rider to board.** At S Westend I left the replacement warning open, then returned a cancellation with no other train available. The bus warning cleared. Under “Your S42 at 10:02 is cancelled. Tap New route.” the red banner still said “Train in 4 min” and “Board at the front”. With another S-Bahn train offered on platform 3, that train inherited the S42’s boarding advice. In `components/TripPanel.tsx`, when the waiting leg matches the cancelled train and there is no alternative, keep the cancellation and New route action. Omit that train’s instruction, countdown, platform, boarding advice and pulse. With an alternative, show its badge, time and platform. Omit the planned train’s boarding advice. Assign `boardAt` from the planned train only in its running instruction. Repeat both cases without tapping OK.

2. **D10 · Enter opens Fastest but a second Enter cannot close it.** Replay U Krumme Lanke → Humboldt University, choose Most cycling, Tab to Fastest and press Enter. In both engines the elevator adjustment changes the departure from 08:13:00 to 08:13:24. The visible time stays 08:13, but the key in `components/ItineraryList.tsx` includes `it.startTime`. The header is removed, focus falls to the page and the card stays open on the second Enter. Give each card a stable identity for the life of that search. Retain it through the elevator update in `components/Planner.tsx` and give a later cobblestone option its own identity. Keep focus on the same header through both presses, with `aria-expanded` changing from true to false and exactly one `aria-current="true"` throughout.

3. **D10/D11 · The selected radio scrolls out of sight.** On that same replay at 375 × 667, Tab from Find route to Fastest and press Left. Most cycling receives focus, then the third card scrolls into view. The focused button ends at y=210, entirely above the planner’s top at y=266. Both engines do this with normal and reduced motion. In the selection effect in `components/ItineraryList.tsx`, while a Select route radio has keyboard focus, limit the nearest-edge scroll so the entire 44px button stays inside the panel. If both cannot fit, keep the radio visible. Use one scroll, instant with reduced motion. Keep normal card and map selection scrolling when the group does not have focus.

4. **D8 · The last key group wraps at 430px in WebKit.** The 372px text column fits all seven groups in Chrome. WebKit put the last four characters alone on a second line in both themes, including at 3× device scale. In `app/globals.css` change only `.sync-key-text` letter spacing from `0.04em` to `0.02em`. In a temporary browser preview the full key measured 369px on one line in WebKit and 360px in Chrome. Keep 17px monospace, selection and hyphen wrapping at 375px. Do not force a single line on narrow screens.

## Non-blocking

5. **D8 · A failed deletion loses focus and leaves an old error behind.** In both engines I activated the final Delete my account by keyboard and delayed a failed mock response. Focus fell to the page and stayed there. After Cancel, “No connection. Try again when you're online.” remained under the account actions. In `SignedIn` in `components/SyncSettings.tsx`, on failure refocus the re-enabled Cancel (`#sync-confirm-cancel`) if focus was lost during submission. Keep deliberate focus elsewhere. Clear the deletion error on Cancel and at the start of a retry. Preserve the signed-in state and existing return to the opener.

## Recheck of v0.9.0 blockers

1. **D1 · Fixed.** Without OK, both a running S42 and a cancelled S42 cleared the visible replacement warning. The running train regained platform 1. Finding 1 above covers the separate instruction shown after cancellation.
2. **D1 · Fixed.** With an intermediate stop and arrival track 1 at S Halensee, the replaced leg showed neither “Platform 1” nor “Pl. 1”. The ordinary train retained both.
3. **D2 · Fixed.** S41 and S42 each occupied one 39px-high line at both widths without horizontal overflow.
4. **D5 · Fixed.** After a WebKit tap, Cancel, Escape and Done returned to Report a problem at the original scroll position in both Settings and results. In a fresh Chrome page with no user activation, two scripted clicks followed by one Escape closed both dialogs. Trusted mouse clicks and taps closed only Report and restored its opener in Settings. No change requested.
5. **D5 · Fixed.** From both launchers the sequence was Send → Close → Send on delayed failure, offline failure and the daily limit. Enter retried, text and consent survived, and success focused Done.

## Acceptance checks

Reviewed `edfdbea` locally with mocks in Chrome and WebKit at 430 × 932 and 375 × 667, light and dark. Also checked Chrome’s 400px desktop planner at 1280 × 860. All 801 tests passed.

- **D7** — The heading cleared the sticky header by 8px and Tab reached the checked ticket. None hid the dates. AB showed labelled 16px, 44px-high fields side by side at 430px and stacked at 375px. No prompt on load or date entry. Simulated browser and installed modes, delayed availability, missing configuration, denial, failed registration and successful retry behaved as specified. Keep “Couldn't turn on notifications. Check your connection and try again.” with the straight apostrophe, consistent with the other Settings messages.
- **D8** — Long example.com email, wrong and correct codes, both key paths, invalid key, copy refusal and success, offline sync, background refresh and both confirmation cancellations passed outside the findings above. No horizontal sheet overflow.
- **D9** — All 29 fixed pairs passed, with a minimum of 4.55:1. U3 measured 6.44:1, U2 5.56:1 and regional `#888888` 5.92:1. All 29 fills match v0.9.0. Cancelled chips retained full opacity. Field boundaries measured 5.12:1 light and 6.99:1 dark, focus rings 5.17:1 and 6.98:1.
- **D10** — Target sizes, radio wrapping, Space and a single current route passed. The TU Berlin replay kept its combined label and Other options in place through selection, opening and closing. Humboldt showed all three labels in order. The ordering tests covered both bike-only placements.
- **D11** — The persistent status updated once per outcome for delayed, empty, single, multiple, server error, offline and retry cases. Both places survived. Opening a leg and adding a later cobblestone option produced no repeat. Reduced motion removed smooth scrolling, chevron transition and pulse. Copy and both arrival confirmations appeared and cleared without animation. Normal motion retained smooth selection, the 150ms chevron transition and pulse.
- **D12** — Simulated overlapping Transitous and BVG warnings appeared once each in source order. The single leg button swapped its hint for the expanded Notices heading. The recorded S42 replacement had no extra hint and led the expanded list. Hints alone and failed lookup produced no heading.

Push checks used browser and registration stand-ins. Chrome’s 200% check used page magnification. Physical iPhone, actual push delivery, the on-screen keyboard and VoiceOver remain unverified. Announcement checks used live-region changes.

**approve after fixes · 4 blocking findings**

## Recheck of v0.9.1 findings

Rechecked `ea8c0e4` with local mocks in Chrome and WebKit at 430 × 932 and 375 × 667, in light and dark. All 17 targeted tests passed.

1. **D1 · Fixed.** At S Westend I left OK untouched in both replacement cases. With no alternative, the only train instruction was “Your S42 at 10:02 is cancelled. Tap New route.” The New route button was available. With the simulated alternative, the banner showed the S41 badge, 10:07 and platform 3, with no inherited boarding advice. A cancellation reported only on the departures board showed “Waiting for the next train”.
2. **D10 · Fixed.** On U Krumme Lanke → Humboldt University, I selected Most cycling and tabbed to Fastest. Enter opened the card and a second Enter closed it. The same header kept focus through the 08:13:00 → 08:13:24 elevator adjustment. Exactly one header had `aria-current="true"` throughout.
3. **D10/D11 · Fixed.** The full 44px focused radio stayed inside the planner during arrow-key selection with normal and reduced motion. At 375px, scrolling stopped with Most cycling flush against the panel’s top edge.
4. **D8 · Fixed.** At 430px all seven key groups fit on one line in the 372px column, measuring 369px in WebKit and 360px in Chrome. At 375px the key wrapped at a hyphen without horizontal scrolling.
5. **D8 · Fixed.** After a delayed mock deletion failed, the enabled Cancel button regained lost focus. Focus deliberately moved to Show sync key stayed there. Retry and Cancel each cleared the old error. Cancel returned focus to Delete my account and the account stayed signed in.

**approve**
