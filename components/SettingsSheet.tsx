"use client";

import { useState } from "react";
import {
  BIKE_TICKETS,
  BIKE_TYPES,
  DEFAULT_SPEED_KMH,
  MAX_SPEED_KMH,
  MIN_SPEED_KMH,
  speedText,
  stepSpeed,
  TRAIN_TYPES,
  withAvoided,
  withBike,
  type Settings,
} from "@/lib/settings";
import { Sheet } from "./Sheet";

/** The bike and its speed, and the types of train to leave out (lib/settings.ts); each change is kept at once. */
export function SettingsSheet({ settings, onChange, onClose }: { settings: Settings; onChange: (next: Settings) => void; onClose: () => void }) {
  // Switching off the last type of train: why it stays on.
  const [lastOn, setLastOn] = useState(false);
  const fallback = DEFAULT_SPEED_KMH[settings.bike];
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
            {BIKE_TYPES.map((b) => (
              <button
                key={b.id}
                type="button"
                role="radio"
                aria-checked={settings.bike === b.id}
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
          <h3 id="settings-ticket">My bike ticket</h3>
          <div className="segmented" role="radiogroup" aria-labelledby="settings-ticket">
            {BIKE_TICKETS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={settings.ticket === t.id}
                className={settings.ticket === t.id ? "on" : undefined}
                onClick={() => onChange({ ...settings, ticket: t.id })}
              >
                {t.label}
              </button>
            ))}
          </div>
          <p className="muted small">
            Routes say when your bike ticket isn&apos;t enough for their zones. The Deutschlandticket doesn&apos;t include a bike.
          </p>
        </section>
      </div>
    </Sheet>
  );
}
