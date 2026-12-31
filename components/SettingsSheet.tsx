"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { installHintShown, phoneNow, type OpenTarget } from "@/lib/pwa";
import {
  BIKE_TICKETS,
  BIKE_TYPES,
  DEFAULT_SPEED_KMH,
  ELEVATOR_MODES,
  MAX_SPEED_KMH,
  MIN_SPEED_KMH,
  speedText,
  spokenAlertsOn,
  stepSpeed,
  TRAIN_TYPES,
  withAvoided,
  withBike,
  withElevatorMode,
  withSpokenAlerts,
  type ElevatorMode,
  type Settings,
  usageCountsOn,
  withUsageCounts,
} from "@/lib/settings";
import { addReminderToCalendar, ticketStatus, validUntilText, withoutTicket, withTicketDates } from "@/lib/bike-ticket";
import { canSpeak, speak } from "@/lib/speech";
import { nextStationText } from "@/lib/spoken-alerts";
import { BackupSettings } from "./Backup";
import { SyncSettings } from "./SyncSettings";
import { syncOffered } from "@/lib/sync-auth";
import { appSync } from "@/lib/sync-app";
import { USAGE_SWITCH_LABEL, USAGE_TEXTS } from "@/lib/usage-counts";
import { TicketPush } from "./TicketPush";
import { MoveData } from "./MoveData";
import { Sheet } from "./Sheet";
import { onRadioKey, radioTabIndex } from "./radio";

/** What each elevator mode does, under its choice (docs/decisions.md P6). */
const ELEVATOR_TEXT: Record<ElevatorMode, string> = {
  required: "Routes through a station with stairs only are left out. If every route has one, the best is shown with a warning.",
  preferred: "Routes through a station with stairs only go lower in the list, unless they are at least 10 min faster.",
  any: "Stations aren't checked for elevators.",
};

/** No sync client (no database, or the server's render): nothing to follow. */
const noSync = () => () => {};

/**
 * The bike and its speed, the elevators, the types of train to leave out, the bike ticket and the
 * spoken alerts (lib/settings.ts); each change is kept at once. A backup of this phone's data
 * (components/Backup.tsx), then, on the app's two addresses, moving the data from the old one to
 * the new one (components/MoveData.tsx).
 */
export function SettingsSheet({
  settings,
  focus = null,
  onChange,
  onClose,
  onCopied,
  onAdded,
  onReport,
  offered = syncOffered,
}: {
  settings: Settings;
  /** Opened at My bike ticket (its notification). */
  focus?: OpenTarget | null;
  onChange: (next: Settings) => void;
  onClose: () => void;
  onCopied: () => void;
  onAdded: () => void;
  /** Opens "Report a problem" (v0.8.0), with the button that did, for focus to come back to. */
  onReport?: (opener: HTMLElement) => void;
  /** Whether this build has its database: without it, no usage counts and no reports. */
  offered?: boolean;
}) {
  // No voice in this browser: no switch either.
  const [speaks] = useState(canSpeak);
  // Sync on (syncing or paused included): the Backup group says what sync keeps (D3). Followed as
  // it changes, so turning sync on here changes it at once.
  const sync = offered ? appSync() : null;
  const syncOn = useSyncExternalStore(sync?.subscribe ?? noSync, () => (sync ? sync.status().kind !== "off" : false), () => false);
  // Switching off the last type of train: why it stays on.
  const [lastOn, setLastOn] = useState(false);
  const fallback = DEFAULT_SPEED_KMH[settings.bike];
  // An iPhone in the browser: how to add the app, and that it keeps its own data (v0.6).
  const [installHint] = useState(() => installHintShown(phoneNow()));
  // Opened at My bike ticket (its notification): the heading takes focus, clear of the sticky header
  // (the sheet's scroll padding), in one jump; the next Tab is the checked ticket (D7).
  useEffect(() => {
    if (focus !== "ticket") return;
    const heading = document.getElementById("settings-ticket");
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: "start", behavior: "instant" });
  }, [focus]);
  return (
    <Sheet label="Settings" onClose={onClose}>
      <div className="sheet-body">
        <header className="sheet-head">
          <button type="button" className="link" onClick={onClose}>
            Done
          </button>
          <h2>Settings</h2>
          <span />
        </header>

        <section className="settings-group" aria-labelledby="settings-bike">
          <h3 id="settings-bike">Your bike</h3>
          <div className="settings-choices" role="radiogroup" aria-labelledby="settings-bike">
            {BIKE_TYPES.map((b, i) => (
              <button
                key={b.id}
                type="button"
                role="radio"
                aria-checked={settings.bike === b.id}
                tabIndex={radioTabIndex(settings.bike === b.id, i, BIKE_TYPES.some((x) => x.id === settings.bike))}
                onKeyDown={onRadioKey}
                className={settings.bike === b.id ? "on" : undefined}
                onClick={() => onChange(withBike(settings, b.id))}
              >
                {b.label}
              </button>
            ))}
          </div>
          <div className="settings-speed">
            <span id="settings-speed">Average speed</span>
            <button
              type="button"
              aria-label="Slower"
              disabled={settings.speedKmh <= MIN_SPEED_KMH}
              onClick={() => onChange({ ...settings, speedKmh: stepSpeed(settings.speedKmh, -1) })}
            >
              −
            </button>
            <output aria-labelledby="settings-speed" aria-live="polite">
              {speedText(settings.speedKmh)}
            </output>
            <button
              type="button"
              aria-label="Faster"
              disabled={settings.speedKmh >= MAX_SPEED_KMH}
              onClick={() => onChange({ ...settings, speedKmh: stepSpeed(settings.speedKmh, 1) })}
            >
              +
            </button>
          </div>
          {settings.speedKmh !== fallback && (
            <button type="button" className="link settings-reset" onClick={() => onChange({ ...settings, speedKmh: fallback })}>
              Reset to default ({speedText(fallback)})
            </button>
          )}
          <p className="muted small">Times are estimates based on an average speed.</p>
        </section>

        <section className="settings-group" aria-labelledby="settings-elevators">
          <h3 id="settings-elevators">Elevators</h3>
          <div className="segmented" role="radiogroup" aria-labelledby="settings-elevators">
            {ELEVATOR_MODES.map((m, i) => (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={settings.elevators === m.id}
                tabIndex={radioTabIndex(settings.elevators === m.id, i, ELEVATOR_MODES.some((x) => x.id === settings.elevators))}
                onKeyDown={onRadioKey}
                className={settings.elevators === m.id ? "on" : undefined}
                onClick={() => onChange(withElevatorMode(settings, m.id))}
              >
                {m.label}
              </button>
            ))}
          </div>
          <p className="muted small">
            {ELEVATOR_TEXT[settings.elevators]} Elevators come from OpenStreetMap; whether one works now comes from DB, for S-Bahn and regional stations.
            {!settings.elevatorsByHand && ` Set for ${settings.bike === "ebike" ? "an e-bike" : "a normal bike"}.`}
          </p>
        </section>

        <section className="settings-group" aria-labelledby="settings-trains">
          <h3 id="settings-trains">Trains</h3>
          <p className="muted small">Routes use only the types switched on.</p>
          {TRAIN_TYPES.map((t) => (
            <label key={t.id} className="settings-toggle">
              <span>{t.label}</span>
              <input
                type="checkbox"
                role="switch"
                checked={!settings.avoid.includes(t.id)}
                onChange={(e) => {
                  const next = withAvoided(settings, t.id, !e.target.checked);
                  setLastOn(next === null);
                  if (next) onChange(next);
                }}
              />
            </label>
          ))}
          {lastOn && (
            <p className="settings-note" role="status">
              At least one type of train stays on. To ride without trains, choose Bike only in the planner.
            </p>
          )}
        </section>

        <section className="settings-group" aria-labelledby="settings-ticket">
          <h3 id="settings-ticket" tabIndex={-1}>
            My bike ticket
          </h3>
          <div className="segmented" role="radiogroup" aria-labelledby="settings-ticket">
            {BIKE_TICKETS.map((t, i) => (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={settings.ticket === t.id}
                tabIndex={radioTabIndex(settings.ticket === t.id, i, BIKE_TICKETS.some((x) => x.id === settings.ticket))}
                onKeyDown={onRadioKey}
                className={settings.ticket === t.id ? "on" : undefined}
                onClick={() => onChange(t.id === "none" ? withoutTicket(settings) : { ...settings, ticket: t.id })}
              >
                {t.label}
              </button>
            ))}
          </div>
          {settings.ticket !== "none" && <TicketDates settings={settings} onChange={onChange} />}
          <p className="muted small">
            Routes say when your bike ticket isn&apos;t enough for their zones. The Deutschlandticket doesn&apos;t include a bike.
          </p>
        </section>

        {speaks && (
          <section className="settings-group" aria-labelledby="settings-spoken">
            <h3 id="settings-spoken">Spoken alerts</h3>
            <label className="settings-toggle">
              <span>Say when to get off the train</span>
              <input
                type="checkbox"
                role="switch"
                checked={spokenAlertsOn(settings)}
                onChange={(e) => onChange(withSpokenAlerts(settings, e.target.checked))}
              />
            </label>
            <div className="settings-test">
              {/* A tap: the phone lets the page speak; the silent switch and the volume can be checked here. */}
              <button type="button" className="pill" onClick={() => speak(nextStationText("Ostkreuz"))}>
                Test
              </button>
              <p className="muted small">&quot;Get off at the next station&quot; as the train leaves the stop before, &quot;Get off now&quot; on arriving.</p>
            </div>
          </section>
        )}

        {offered && (
          <section className="settings-group" aria-labelledby="settings-usage">
            <h3 id="settings-usage">Usage counts</h3>
            <label className="settings-toggle">
              <span>{USAGE_SWITCH_LABEL}</span>
              <input
                type="checkbox"
                role="switch"
                aria-describedby="usage-adds usage-always"
                checked={usageCountsOn(settings)}
                onChange={(e) => onChange(withUsageCounts(settings, e.target.checked))}
              />
            </label>
            {/* What it adds, what is counted anyway (both describe the switch), then how totals are kept. */}
            <div className="usage-text">
              <p id="usage-adds">{USAGE_TEXTS[0]}</p>
              <p id="usage-always">{USAGE_TEXTS[1]}</p>
              <p>{USAGE_TEXTS[2]}</p>
            </div>
          </section>
        )}

        {installHint && (
          <div className="install-hint" role="note">
            <p>{INSTALL_STEPS_TEXT}</p>
            <p>{offered ? `${INSTALL_DATA_TEXT} ${INSTALL_SYNC_TEXT}` : INSTALL_DATA_TEXT}</p>
          </div>
        )}
        <SyncSettings />
        <BackupSettings settings={settings} onChange={onChange} onAdded={onAdded} syncOn={syncOn} />

        <MoveData onCopied={onCopied} onAdded={onAdded} />
        {offered && onReport && (
          <button type="button" className="link report-link" onClick={(e) => onReport(e.currentTarget)}>
            Report a problem
          </button>
        )}
      </div>
    </Sheet>
  );
}

/** The iPhone's install hint (v0.6; D7 of v0.9.1): information, not a warning. */
export const INSTALL_STEPS_TEXT = "Tap Share, then Add to Home Screen.";
export const INSTALL_DATA_TEXT = "The Home Screen app keeps its data separate from Safari. Save a backup here and restore it there.";
export const INSTALL_SYNC_TEXT = "You can also use sync.";

/**
 * The bike ticket's dates (owner, 2026-12-03), optional: the monthly one doesn't renew by itself.
 * From today to a month on unless changed, to match the printed ticket; Berlin dates (lib/bike-ticket.ts).
 */
function TicketDates({ settings, onChange }: { settings: Settings; onChange: (next: Settings) => void }) {
  const now = Date.now();
  const status = ticketStatus(settings, now);
  const change = (dates: { from?: string; to?: string }) => onChange(withTicketDates(settings, dates, Date.now()));
  return (
    <div className="ticket-dates">
      {/* Both optional; side by side where the row has room, else one over the other (D7). */}
      <div className="ticket-dates-range">
        <div className="ticket-dates-fields">
          <label className="ticket-date">
            <span>Valid from</span>
            <input type="date" value={settings.ticketFrom ?? ""} onChange={(e) => change({ from: e.target.value })} />
          </label>
          <label className="ticket-date">
            <span>Valid until</span>
            <input type="date" value={settings.ticketTo ?? ""} min={settings.ticketFrom} onChange={(e) => change({ to: e.target.value })} />
          </label>
        </div>
      </div>
      {(status.kind === "valid" || status.kind === "ending") && <p className="muted small">{validUntilText(status.to, now)}</p>}
      {settings.ticketTo && (
        <button type="button" className="pill" onClick={() => addReminderToCalendar(settings.ticketTo!)}>
          Add a reminder to my calendar
        </button>
      )}
      {settings.ticketTo && <TicketPush ticketTo={settings.ticketTo} />}
    </div>
  );
}
