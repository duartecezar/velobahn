"use client";

import { useEffect, useId, useRef, useState } from "react";
import { geocode } from "@/lib/api-client";
import type { LatLon, Place } from "@/lib/contract";
import { HERE, isHere } from "@/lib/here";
import type { SheetRequest } from "./SavedPlacesSheet";
import { allSaved, asPlace, findByPlace, iconOf, SLOTS, SLOT_NAME, type SavedPlaces, type SavedSlot } from "@/lib/saved-places";

const MIN_CHARS = 3;
const DEBOUNCE_MS = 350;

interface Suggestion {
  key: string;
  place: Place;
  /** The icon of a saved place. */
  badge?: string;
}

interface Props {
  label: string;
  placeholder: string;
  value: Place | null;
  onChange: (place: Place | null) => void;
  saved: SavedPlaces;
  onSave: (slot: SavedSlot, place: Place) => void;
  onOpenSheet: (request: SheetRequest) => void;
  /** The place chosen in the other field; choosing the same one twice makes no route. */
  other: Place | null;
  near?: LatLon;
}

export function AddressInput({ label, placeholder, value, onChange, saved, onSave, onOpenSheet, other, near }: Props) {
  const inputId = useId();
  const listId = useId();
  const [text, setText] = useState(value?.name ?? "");
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<Place[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(-1);
  // Skip the lookup when the text changed because a suggestion was picked.
  const typedRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Follow outside changes (swap, Home → Work, clear). When the value was dropped
  // because the user is editing the text, keep what they typed.
  useEffect(() => {
    if (value) setText(value.name);
    else if (!typedRef.current) setText("");
  }, [value]);

  useEffect(() => {
    if (!typedRef.current) return;
    const q = text.trim();
    if (q.length < MIN_CHARS) {
      setResults([]);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await geocode({ q, near }, controller.signal);
        setResults(res.places);
        setActive(res.places.length > 0 ? 0 : -1);
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          setResults([]);
          setError((err as Error).message);
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // `near` is only a bias; don't re-query when the map moves.
  }, [text]);

  const needle = text.trim().toLowerCase();
  // Only while typing: before that the choices are the one-tap buttons under the field.
  const typing = typedRef.current && needle !== "";
  const savedSuggestions: Suggestion[] = typing
    ? allSaved(saved).flatMap((entry) => {
        if (!entry.name.toLowerCase().includes(needle) && !entry.place.name.toLowerCase().includes(needle)) return [];
        const detail = entry.place.name === entry.name ? undefined : entry.place.name;
        return [{ key: `saved-${entry.id}`, place: { ...asPlace(entry), detail }, badge: iconOf(entry, saved) }];
      })
    : [];
  const hereSuggestion: Suggestion[] = typing && !isHere(value) && "your location".includes(needle) ? [{ key: "here", place: HERE, badge: "📍" }] : [];
  const suggestions: Suggestion[] = [
    ...hereSuggestion,
    ...savedSuggestions,
    ...results.map((place) => ({ key: place.id, place })),
  ];

  function pick(s: Suggestion) {
    typedRef.current = false;
    onChange(s.place);
    setText(s.place.name);
    setOpen(false);
    setResults([]);
  }

  function pickChip(place: Place) {
    pick({ key: place.id, place });
    inputRef.current?.blur();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!open || suggestions.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (i + 1) % suggestions.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
    } else if (e.key === "Enter" && active >= 0) {
      e.preventDefault();
      pick(suggestions[active]);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }

  const savedEntry = findByPlace(saved, value?.id);

  return (
    <div className="address">
      <label htmlFor={inputId}>{label}</label>
      <div className="address-field">
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          role="combobox"
          aria-expanded={open && suggestions.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          autoComplete="off"
          placeholder={placeholder}
          className={isHere(value) ? "here" : undefined}
          value={text}
          onChange={(e) => {
            typedRef.current = true;
            setText(e.target.value);
            setOpen(true);
            if (value) onChange(null);
          }}
          onFocus={(e) => {
            setOpen(true);
            // "Your location" is replaced as soon as the user types.
            const input = e.currentTarget;
            if (isHere(value)) setTimeout(() => input.select(), 0);
          }}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
        />
        {text && (
          <button
            type="button"
            className="clear"
            aria-label={`Clear ${label.toLowerCase()}`}
            onClick={() => {
              typedRef.current = false;
              setText("");
              setResults([]);
              onChange(null);
              inputRef.current?.focus();
            }}
          >
            <span aria-hidden="true">×</span>
          </button>
        )}
        {open && (suggestions.length > 0 || loading || error) && (
          <ul id={listId} role="listbox" className="suggestions">
            {suggestions.map((s, i) => (
              <li
                key={s.key}
                role="option"
                aria-selected={i === active}
                className={i === active ? "active" : undefined}
                // Keep focus in the input so its blur doesn't close the list before the click lands.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(s)}
              >
                {s.badge && <span className="badge">{s.badge}</span>}
                <span className="name">{s.place.name}</span>
                {s.place.detail && <span className="detail">{s.place.detail}</span>}
              </li>
            ))}
            {loading && <li className="status">Searching…</li>}
            {error && <li className="status error">{error}</li>}
          </ul>
        )}
      </div>
      <div className="place-chips-row">
        <div className="place-chips" role="group" aria-label={`Quick choices for ${label}`}>
          {[
            { key: "here", icon: "📍", name: HERE.name, place: HERE },
            ...allSaved(saved).map((entry) => ({ key: entry.id, icon: iconOf(entry, saved), name: entry.name, place: asPlace(entry) })),
          ].map((chip) => (
            <button
              key={chip.key}
              type="button"
              className="place-chip"
              aria-pressed={value?.id === chip.place.id}
              disabled={other?.id === chip.place.id}
              // Keep the tap on the button when the keyboard closes and the page moves.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pickChip(chip.place)}
            >
              <span aria-hidden="true">{chip.icon}</span> {chip.name}
            </button>
          ))}
        </div>
        {allSaved(saved).length > 0 && (
          <button type="button" className="place-chips-edit" aria-label="Edit saved places" title="Edit saved places" onClick={() => onOpenSheet({ kind: "all" })}>
            ✎
          </button>
        )}
      </div>
      {value && !isHere(value) && (
        <div className="save-as">
          {savedEntry ? (
            <>
              <span>Saved as {savedEntry.name}</span>
              <button type="button" className="link" onClick={() => onOpenSheet({ kind: "edit", id: savedEntry.id })}>
                Edit
              </button>
            </>
          ) : (
            <>
              Save as
              {SLOTS.map((slot) => (
                <button
                  key={slot}
                  type="button"
                  className="link"
                  onClick={() => {
                    // A wrong tap must not lose the address saved before.
                    if (!saved[slot] || window.confirm(`Replace ${SLOT_NAME[slot]} (${saved[slot].place.name})?`)) onSave(slot, value);
                  }}
                >
                  {SLOT_NAME[slot]}
                </button>
              ))}
              <button type="button" className="link" onClick={() => onOpenSheet({ kind: "new", place: value })}>
                Other…
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
