"use client";

import { onRadioKey, radioTabIndex } from "./radio";

export type TimeMode = "now" | "depart" | "arrive";

interface Props {
  mode: TimeMode;
  /** Local date-time in <input type="datetime-local"> format. */
  value: string;
  onModeChange: (mode: TimeMode) => void;
  onValueChange: (value: string) => void;
}

const OPTIONS: { mode: TimeMode; label: string }[] = [
  { mode: "now", label: "Leave now" },
  { mode: "depart", label: "Leave at" },
  { mode: "arrive", label: "Arrive by" },
];

export function TimeControl({ mode, value, onModeChange, onValueChange }: Props) {
  return (
    <fieldset className="time">
      <legend id="time-when" className="sr-only">
        When
      </legend>
      <div className="segmented" role="radiogroup" aria-labelledby="time-when">
        {OPTIONS.map((o, i) => (
          <button
            key={o.mode}
            type="button"
            role="radio"
            aria-checked={mode === o.mode}
            tabIndex={radioTabIndex(mode === o.mode, i, true)}
            onKeyDown={onRadioKey}
            className={mode === o.mode ? "on" : undefined}
            onClick={() => onModeChange(o.mode)}
          >
            {o.label}
          </button>
        ))}
      </div>
      {mode !== "now" && (
        <input
          type="datetime-local"
          aria-label={mode === "arrive" ? "Arrival time" : "Departure time"}
          value={value}
          onChange={(e) => onValueChange(e.target.value)}
          required
        />
      )}
    </fieldset>
  );
}
