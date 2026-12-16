# Velobahn · 16 December 2026 audit decisions

Implementation notes for the [project audit](../audit/2026-12-16T12-28-23Z__project.md). Keep the existing type, visible wording, layout, map gestures and trip colours. Sizes below are CSS pixels. Ratios use WCAG relative luminance in sRGB, rounded after comparison. Use 4.5:1 for normal text and 3:1 for essential control boundaries and focus indicators.

## 1. Separate blue text from blue fills

Keep the button blue. Give text on themed surfaces its own token and pin text on always-white controls to the light value.

```css
:root {
  --accent: #1a73e8;
  --accent-fg: #ffffff;
  --accent-on-light: #1967d2;
  --accent-text: var(--accent-on-light);
}
@media (prefers-color-scheme: dark) {
  :root { --accent-text: #60a5fa; }
}
```

| Pair | On `--bg` | On `--surface` |
|---|---:|---:|
| Light, text `#1967d2` | 5.37:1 on `#ffffff` | 4.88:1 on `#f3f4f6` |
| Dark, text `#60a5fa` | 6.98:1 on `#111827` | 5.77:1 on `#1f2937` |
| Light, blue boundary `#1a73e8` | 4.505:1 | 4.09:1 |
| Dark, blue boundary `#1a73e8` | 3.94:1 | 3.26:1 |

Use the following assignment in `app/globals.css`. The current file has eight direct `color: var(--accent)` declarations. Counting border and checkbox properties as text would change the wrong controls.

- **Themed text** — use `color: var(--accent-text)` on `.address input.here`, `.place-chip[aria-pressed="true"]`, `.icon-more[aria-expanded="true"]`, `.live`, `.profile-label`, `.sheet-import`, `.move-open` and `.moved-note a`. The import button and moved-site notice both use `--surface`.
- **Fixed light controls** — use `color: var(--accent-on-light)` on `.swipe-panel-copy .swipe-yes` and `.map-toggles button[aria-pressed="true"]`. Contrast is 5.37:1 on white and 4.80:1 on MapLibre's hovered or pressed white with 5% black (`#f2f2f2`). Keep unselected map text `#3c4043` at 10.47:1 and 9.35:1 respectively. Underline the pressed label with a 2px offset so selection survives loss of colour.
- **White on blue** — use `background: var(--accent)` and `color: var(--accent-fg)` on `.primary` (including Find route and Start), `.station-card-route`, `.pill.primary`, `.swipe-panel-copy` and `.swipe-copied`. Retain the failed-copy override. White on the opaque fill is **4.505:1** in either theme. Keep `.me-dot` and `.user-puck` on the same blue with their white outlines. Leave the translucent position halos and elevator-note tint alone.
- **Selection** — keep `--accent` for the pressed place-chip border, `.icon-grid button[aria-pressed="true"]` border, `.itinerary.selected` border and 4px inset, `.settings-choices button.on` border and 1px inset, and primary pill border. Both `.settings-choices button.on` and `.vs-fastest` already use regular foreground text. Keep that hierarchy. Checkbox fills follow §3.

**Reason** — the original blue passes on white by a narrow margin and fails as small text on both dark surfaces and the light secondary surface.

## 2. Give every pill a complete default

Place the shared rule after `.primary`. Delete the three copied button styles and replace them with only the differences below. The Test button gets the base style directly.

```css
.pill {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 44px;
  min-height: 44px;
  padding: 9px 12px;
  border: 1px solid var(--muted);
  border-radius: 999px;
  background: var(--bg);
  color: var(--fg);
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.25;
  text-align: center;
  cursor: pointer;
}
.pill.primary {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--accent-fg);
}
@media (hover: hover) {
  .pill:enabled:hover { text-decoration: underline; }
}
.pill:enabled:active { background: var(--surface); }
.pill.primary:enabled:active {
  background: var(--accent-on-light);
  border-color: var(--accent-on-light);
}
.pill:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.pill:disabled { opacity: .5; cursor: default; }
.trip-question-actions .pill { flex: 1; font-size: 15px; padding: 10px 8px; }
.trip-question-actions .pill.end { color: var(--error); }
.settings-test .pill { flex: none; }
.settings-move .pill { justify-self: start; font-size: 15px; padding-inline: 14px; }
```

No `.trip-actions .pill` override remains. Keep the existing solid red `.exit` buttons distinct. Their white text on `#d93025` is 4.77:1. Keep wrapping enabled and let height grow with text.

| Pair | Light, rest / pressed | Dark, rest / pressed |
|---|---:|---:|
| `--fg` (`#111827` / `#f3f4f6`) against pill | 17.74:1 / 16.12:1 | 16.12:1 / 13.34:1 |
| `--muted` border (`#6b7280` / `#9ca3af`) against pill | 4.83:1 / 4.39:1 | 6.99:1 / 5.78:1 |
| `--error` (`#b91c1c` / `#f87171`) against pill | 6.47:1 / 5.88:1 | 6.41:1 / 5.31:1 |
| Primary white text against fill | 4.505:1 / 5.37:1 | 4.505:1 / 5.37:1 |
| Offset `--focus` (`#2563eb` / `#60a5fa`) against surrounding `--bg` | 5.17:1 | 6.98:1 |

Hover keeps the same colours. Only genuinely disabled buttons get reduced opacity. The border uses the existing muted neutral locally so the outline clears 3:1 without darkening decorative dividers across the app.

**Reason** — one default fixes the unreadable Test control and prevents any future pill from relying on the browser's button fill.

## 3. Let native controls follow the phone

Add `color-scheme: light dark` to the existing `:root`. Retain the dark media query. Keep native checkbox appearance, 22px squares and the wrapping labels. Apply `accent-color: var(--accent)` to `.settings-toggle input`, `.history-work input` and `.export-trip input`. A white check on that blue is 4.505:1. The fill against the page is 4.505:1 light and 3.94:1 dark.

Keep the 16px `datetime-local` input on `--bg` with `--fg` text (17.74:1 light, 16.12:1 dark). Leave the calendar indicator, picker, select arrows, unchecked boxes and scrollbars native. Remove no scroll affordances and keep the existing horizontally scrolling chip rows. Avoid icon inversion, forced scrollbar colours and custom checkbox drawings. Verify native icons and check marks at ≥3:1 on each platform since their actual colours come from the browser.

**Reason** — the phone can select a light calendar icon and matching native controls as soon as the page declares both schemes.

## 4. Size the actual touch targets

Use 44px for controls used in motion, primary actions and closing sheets. Use 40px for repeated planning choices. Measure the button or associated label, including padding. Neighbouring controls must never share hit area. Keep the existing text and icon sizes.

| Control | Implementation |
|---|---|
| Map zoom, 3D and S U | Set `.map .maplibregl-ctrl-group button` to `width: 44px; height: 44px; padding: 0`. Grow the white cells, keep centred glyphs, 12px toggle labels, separators and the 10px edge gap. Each two-button stack is 88px. Keep zoom hidden in trip mode as today. |
| Trip bar and prompts | Set `.trip-actions .exit, .trip-paused-actions button` to `min-height: 44px; min-width: 44px`. Keep End's 18px inline padding (about 65 × 44). Pause stays 44 × 44. Recenter, New route and question buttons use §2. Keep the 6px gap and wrapping in the action group. |
| Sheet headers | In the 52px sticky header give `.sheet-head > button` both minima of 44px. Keep Done, Close and Cancel aligned to the start, Save to the end, using `text-align: start` or `end` with zero padding. Only the tap area grows. Set `.history-back` and `.station-sheet-close` (also weather) to visible 44px squares with the existing round shape. |
| Main actions and fields | Set `.primary, .station-card-route, .station-sheet .station-card-route, .address input, .time input, .settings-choices button, .settings-toggle` to `min-height: 44px`. This includes Start and Find route. Keep the clear button and speed controls 44 × 44. The whole switch row toggles. |
| Swap | Use a real 44 × 44 button and a centred 32px circle as below. The right edge of the circle stays aligned with the fields. |
| Save as, Other…, Edit | Set `.save-as` to `align-items: center; flex-wrap: wrap; gap: 6px`. Use `.save-as button.link { min-height: 40px; min-width: 44px; padding: 0 4px; }`. Keep 13px underlined text and a transparent background. Wrap whole buttons when all slots are present. |
| Show first, ride, time and settings segments | Use `.segmented button { min-height: 40px; min-width: 44px; }` including Show first. Grow each cell inside the clipped group, retaining existing padding and type. Outer height is at least 42px including borders. |
| Saved-place chips and header actions | Set `.place-chip, .history-open` to `min-height: 40px; min-width: 44px; border-radius: 999px`. Set `.place-chips-edit, .settings-open` to `flex: none; width: 40px; min-width: 40px; height: 40px`. Keep 6px gaps, horizontal scrolling and ellipsis. Route line badges are labels. Leave them small. |

```css
.swap {
  position: relative;
  isolation: isolate;
  width: 44px;
  height: 44px;
  padding: 0;
  margin: -6px -6px -10px 0;
  border: 0;
  background: transparent;
}
.swap::before {
  content: "";
  position: absolute;
  inset: 6px;
  z-index: -1;
  border: 1px solid var(--border);
  border-radius: 50%;
  background: var(--bg);
}
.app.trip-mode .map-toggles {
  right: 10px;
  bottom: calc(26px + env(safe-area-inset-bottom) + var(--trip-bar-h, 106px)
    + 10px + var(--trip-question-space, 0px));
  margin: 0;
}
```

Retain swap's existing alignment, cursor and radius. Its glyph identifies the action and uses `--fg` against `--bg` (17.74:1 light, 16.12:1 dark). Its decorative `--border` is `#d1d5db` on white (1.47:1) or `#374151` on dark (1.72:1). The form's 10px gap leaves 4px before swap and zero overlap after it.

Use the existing bar height observer for the map offset instead of the fixed 140px. While a question is present, measure its border box and set `--trip-question-space` on the same root to its height plus 10px. Clear it on dismissal and unmount. This leaves 10px above the topmost action panel even with stacked actions.

For clipped segments and chips use `outline: 2px solid currentColor; outline-offset: -3px` on `:focus-visible`. Normal and inverted segment contrast is 17.74:1 light and 16.12:1 dark. Selected chip contrast is 5.37:1 light and 6.98:1 dark. For MapLibre buttons use the same inset outline with `var(--accent-on-light)` and remove the library focus shadow on `.map .maplibregl-ctrl-group button:focus:focus-visible` (5.37:1 white, 4.80:1 hover).

**Reason** — a gloved thumb needs the largest targets on the trip screen, while compact planner rows still need separate, reliable tap areas.

## 5. Fix attribution and the S-Bahn sign

```css
.maplibregl-ctrl.maplibregl-ctrl-attrib {
  background-color: #ffffff;
  color: #4b5563;
}
.maplibregl-ctrl-attrib a,
.maplibregl-ctrl-attrib a:hover { color: inherit; }
.mode-s { background: #007a44; }
```

Load after MapLibre. Make the attribution box opaque in both modes. Keep the 12px credits, links, hover underline and placement. Text and links now have **7.56:1** on every tile. The library's half-white background and separate link colour defeat a parent text-only fix.

Keep the 18px green circle, white 12px S and existing weight. White on `#007a44` gives **5.43:1**. Leave the U square (`#115d91`, white 7.00:1), operator line colours and map artwork alone.

**Reason** — riders use the letter to identify the service, so preserve the familiar hue and shape while making it readable as text.

## 6. Announce a changed instruction once

Remove `aria-live` from both visible banner sections in `TripPanel`. Keep their full content available for manual reading. Mount one initially empty `<div className="sr-only" role="status" aria-live="polite" aria-atomic="true" />` outside the paused/active branch. Write a whole sentence after mount and only on a change below. Use a separate, single `role="alert"` for cancellation only. To deliver the exact spoken version, put that role on a dedicated hidden node and remove it from the visible cancellation paragraph. Never send the cancellation to both regions.

| Event | Exact announcement |
|---|---|
| Riding, first fix pending | “Waiting for your location.” If the browser reports an error, announce the existing GPS error once in its place. |
| New manoeuvre | “Turn right onto {street}.” With no name, “Turn right.” Use `stepText(step).text` plus a full stop for the actual direction, exit, stairs or elevator. For a known elevator platform append “Platform {track}.” |
| Distant turn | “Continue on {street}.” or “Continue.” Switch once to the actual manoeuvre when the banner first shows it. Skip the distant phase for signs, as `maneuverOf` does. |
| No further step | “Ride to {station}.” or “Push your bike to {station}.” On the final leg use “Continue to your destination.” Leave arrival to the existing arrival status. |
| Waiting | “Take the {line} towards {headsign}. Platform {track}. Board at the back.” Use “Board at the front.” or “Board in the middle.” as applicable. A moved platform replaces the platform sentence with “Platform changed to {track}.” |
| Missed train, waiting again | “You missed the {line}. Waiting for the next train.” When a replacement is known use “Take the {nextLine} at {time}.” followed by its known platform. |
| On the train | “Get off at {station}. {n} stops left.” Use “1 stop left.” for one. Omit the count if unknown. For a direct ride where `phraseOf` already returns next, use the next-station phrase alone. |
| Get off, next station | “Get off at the next station, {station}.” |
| Get off, here | “Get off now, {station}.” |
| Paused | “Trip paused.” On resume announce only the current instruction once. |
| Cancelled, urgent | “Your {line} at {time} is cancelled. Take the {nextLine} at {nextTime}. Platform {track}.” Without a replacement use “Your {line} at {time} is cancelled. Tap New route.” Omit the last instruction if that action is unavailable. |
| Off route | “You’re off the route.” When searching starts, “Finding a new route.” Combine in that order if simultaneous. A manual search on route uses only the second sentence. |
| Reroute result | “New route.” Follow with the new instruction once available. On failure, “Couldn’t find a new route.” If the daily limit was reached, “No new routes available today.” |

Use `spokenStationName`, `nextStationText`, `getOffNowText`, `boardAtText` and `formatClock`. Substitute the current service, using “train” when the line is unknown. Omit missing clauses, including direction and platform. Only give boarding advice verified for that service. Never carry the previous train's boarding position over to a replacement.

Key riding by route revision, leg index, next step index and distant/actual phase. Latch the actual phase for that step. Key train events by ride (`rideKey`), moment and next/here phase. A different offered service or a confirmed platform change is a new boarding instruction. Use scheduled identity, never live ETA. Announce just “Platform changed to {track}.” for a move during the same wait. Deduplicate next/here per ride, including a direct ride crossing into get-off. Suppress stale instructions while paused, hidden or off route. Give a cancellation priority over a simultaneous waiting update. Skip timer resets, note dismissal, GPS distance, remaining stops, minute ticks and “Then” previews. Never key by `maneuver.label`, which embeds distance.

Keep the existing optional spoken alerts independent. The live region works with Spoken alerts off and never calls `speak()`. Check both settings with VoiceOver for overlapping audio. Preserve the existing visual banners. White text on riding, waiting, on-train, get-off, paused and cancelled backgrounds measures 5.95:1, 6.70:1, 17.74:1, 5.18:1, 7.56:1 and 6.47:1 respectively.

**Reason** — a rider needs to hear the next action without every GPS fix interrupting it.

## 7. Give each screen a heading and a main landmark

- Replace Planner's outer `div.app` with `main.app` in both modes and `aside.panel` with `div.panel`. Preserve the same classes and grid children. Use one main landmark and one h1 at a time.
- **Planner** — keep visible h1 “Velobahn”. When routes exist, place `<h2 className="sr-only">Routes</h2>` before Show first or the list if the profile selector is absent. Change “Other options” to a visible sibling-level h2 in `ItineraryList`. Move the existing `.other-options h3` styling to `.other-options h2` unchanged. Change all three train-detail h4s to h3 and retarget `.leg-details h4` to h3. This also covers a route list without profiles.
- **Sheets** — retain h2 titles and h3 groups. Use h2 for the existing station title in `.station-sheet-head` above h3 “Departures”, with `margin: 0; font-weight: inherit` and the existing bold station name.
- **Trip** — render `<h1 className="sr-only">Trip</h1>` once at the start of trip mode, before the map, outside both live regions. It persists through pause and reroutes. Keep changing directions as ordinary readable content and preserve alert-dialog labels.

**Reason** — heading navigation reaches routes, alternate options and the active trip without adding visual rows or reading a changing distance as the page title.

## 8. Restore page zoom

In `app/layout.tsx` remove `maximumScale: 1` and its comment. Retain `width: "device-width"`, `initialScale: 1` and `viewportFit: "cover"`. Leave user scaling unrestricted. Preserve the 16px input, select and textarea sizing, safe-area offsets, internal panel scrolling and map pinch gestures. Verify 200% zoom from the planner outside the map, with the keyboard open and after closing it.

**Reason** — riders need to magnify text on Android, and the existing field sizing already addresses focus zoom on iPhone.

---

**Review evidence** — checked the existing screens and temporary CSS previews in Chrome mobile emulation at 440 × 956, light and dark, using the mock planner. Checked Settings, Leave at, saved-place actions, results, trip entry and End confirmation. Measured 44 × 44 map toggles and swap, 40px profile cells, 40px Save as actions and a 65.5 × 44 End button. With the measured question offset applied, the toggles cleared the confirmation by 10px in both themes. Real GPS transitions, VoiceOver, WebKit and physical-device zoom still need implementation checks. No app files changed.
