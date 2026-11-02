"use client";

import { useEffect, useId, useRef, useState } from "react";
import { geocode } from "@/lib/api-client";
import type { LatLon, Place } from "@/lib/contract";
import { HERE, isHere } from "@/lib/here";
import type { SavedPlaces, SavedSlot } from "@/lib/saved-places";

const MIN_CHARS = 3;
const DEBOUNCE_MS = 350;

interface Suggestion {
  key: string;
  place: Place;
  /** "Home" / "Work" for saved places. */
  badge?: string;
}

interface Props {
  label: string;
  placeholder: string;
  value: Place | null;
  onChange: (place: Place | null) => void;
  saved: SavedPlaces;
  onSave: (slot: SavedSlot, place: Place) => void;
  near?: LatLon;
}

const SLOT_LABEL: Record<SavedSlot, string> = { home: "Home", work: "Work" };

export function AddressInput({ label, placeholder, value, onChange, saved, onSave, near }: Props) {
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
  const savedSuggestions: Suggestion[] = (Object.keys(SLOT_LABEL) as SavedSlot[]).flatMap((slot) => {
    const place = saved[slot];
    if (!place) return [];
    const matches = !typedRef.current || needle === "" || SLOT_LABEL[slot].toLowerCase().startsWith(needle) || place.name.toLowerCase().includes(needle);
    return matches ? [{ key: `saved-${slot}`, place, badge: SLOT_LABEL[slot] }] : [];
  });
  const showHere = !isHere(value) && (!typedRef.current || needle === "" || "your location".includes(needle));
  const hereSuggestion: Suggestion[] = showHere ? [{ key: "here", place: HERE, badge: "📍" }] : [];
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

  const savedSlotOfValue = (Object.keys(SLOT_LABEL) as SavedSlot[]).find((slot) => saved[slot]?.id === value?.id);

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
      {value && !isHere(value) && (
        <div className="save-as">
          {savedSlotOfValue ? (
            <span>Saved as {SLOT_LABEL[savedSlotOfValue]}</span>
          ) : (
            <>
              Save as
              {(Object.keys(SLOT_LABEL) as SavedSlot[]).map((slot) => (
                <button key={slot} type="button" className="link" onClick={() => onSave(slot, value)}>
                  {SLOT_LABEL[slot]}
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
