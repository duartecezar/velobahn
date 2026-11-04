"use client";

import { useEffect, useRef, useState } from "react";
import type { Place } from "@/lib/contract";
import {
  allSaved,
  DEFAULT_ICON,
  iconOf,
  lastEmoji,
  newId,
  putList,
  putPlace,
  removeList,
  removePlace,
  SLOTS,
  SLOT_NAME,
  type SavedList,
  type SavedPlace,
  type SavedPlaces,
} from "@/lib/saved-places";

/** Emoji draw in the device's own style, so these look like iPhone icons on an iPhone. */
const SUGGESTED_ICONS = ["🏠", "💼", "🏢", "🧽", "🧹", "🛠️", "🏫", "🏥", "🛒", "☕", "🍽️", "🏋️", "🌳", "🚲", "❤️", "⭐"];
const NEW_LIST = "new";
const NAME_MAX = 40;

/** What the sheet opens on. */
export type SheetRequest = { kind: "all" } | { kind: "new"; place: Place } | { kind: "edit"; id: string };

type View = SheetRequest | { kind: "list"; id?: string };

interface Props {
  request: SheetRequest;
  saved: SavedPlaces;
  onChange: (next: SavedPlaces) => void;
  onClose: () => void;
}

export function SavedPlacesSheet({ request, saved, onChange, onClose }: Props) {
  const [view, setView] = useState<View>(request);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);

  // A form opened from the list goes back to it; one opened from the planner closes.
  const back = () => (request.kind === "all" ? setView({ kind: "all" }) : onClose());
  const editing = view.kind === "edit" ? allSaved(saved).find((e) => e.id === view.id) : undefined;
  const editingList = view.kind === "list" ? saved.lists.find((l) => l.id === view.id) : undefined;

  return (
    <dialog
      ref={dialogRef}
      className="sheet"
      aria-label="Saved places"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      {view.kind === "all" && <AllPlaces saved={saved} onOpen={setView} onClose={onClose} />}
      {(view.kind === "new" || editing) && (
        <PlaceForm
          key={editing?.id ?? "new"}
          saved={saved}
          entry={editing}
          place={view.kind === "new" ? view.place : editing!.place}
          onSave={(next) => {
            onChange(next);
            back();
          }}
          onCancel={back}
        />
      )}
      {view.kind === "list" && (
        <ListForm
          key={editingList?.id ?? "new"}
          saved={saved}
          list={editingList}
          onSave={(next) => {
            onChange(next);
            back();
          }}
          onCancel={back}
        />
      )}
    </dialog>
  );
}

function Header({ title, cancel, onCancel, done }: { title: string; cancel: string; onCancel: () => void; done?: boolean }) {
  // Cancel comes first: the dialog focuses its first control, and a text field there would open the phone's keyboard.
  return (
    <header className="sheet-head">
      <button type="button" className="link" onClick={onCancel}>
        {cancel}
      </button>
      <h2>{title}</h2>
      {done ? <button type="submit" className="link sheet-done">Save</button> : <span />}
    </header>
  );
}

function AllPlaces({ saved, onOpen, onClose }: { saved: SavedPlaces; onOpen: (view: View) => void; onClose: () => void }) {
  const row = (entry: SavedPlace) => (
    <li key={entry.id}>
      <button type="button" className="sheet-row" onClick={() => onOpen({ kind: "edit", id: entry.id })}>
        <span className="sheet-icon" aria-hidden="true">{iconOf(entry, saved)}</span>
        <span className="sheet-text">
          <span>{entry.name}</span>
          <span className="muted small">{entry.place.name}</span>
        </span>
      </button>
    </li>
  );
  const unset = SLOTS.filter((slot) => !saved[slot]);
  const inList = (id?: string) => saved.places.filter((e) => e.listId === id);

  return (
    <div className="sheet-body">
      <Header title="Saved places" cancel="Close" onCancel={onClose} />
      <ul className="sheet-rows">
        {SLOTS.map((slot) => saved[slot] && row(saved[slot]))}
        {inList(undefined).map(row)}
      </ul>
      {saved.lists.map((list) => (
        <section key={list.id}>
          <button type="button" className="sheet-list-head" onClick={() => onOpen({ kind: "list", id: list.id })}>
            <span aria-hidden="true">{list.icon}</span> {list.name}
            <span className="muted small">Edit</span>
          </button>
          <ul className="sheet-rows">{inList(list.id).map(row)}</ul>
        </section>
      ))}
      <p className="muted small">
        To save a place, look it up in From or To and tap Save.
        {unset.length > 0 && ` ${unset.map((slot) => SLOT_NAME[slot]).join(" and ")} not set yet.`}
      </p>
      <button type="button" className="link" onClick={() => onOpen({ kind: "list" })}>
        New list
      </button>
      <p className="muted small">Saved only in this browser.</p>
    </div>
  );
}

function PlaceForm({
  saved,
  entry,
  place,
  onSave,
  onCancel,
}: {
  saved: SavedPlaces;
  entry?: SavedPlace;
  place: Place;
  onSave: (next: SavedPlaces) => void;
  onCancel: () => void;
}) {
  const fixedName = entry?.id === "home" || entry?.id === "work";
  const [name, setName] = useState(entry?.name ?? place.name);
  const [icon, setIcon] = useState(entry?.icon);
  const [listId, setListId] = useState(entry?.listId ?? "");
  const [listName, setListName] = useState("");
  const list = saved.lists.find((l) => l.id === listId);
  const shown = icon ?? (entry && !list ? iconOf({ ...entry, listId: undefined }, saved) : (list?.icon ?? DEFAULT_ICON));
  const ready = name.trim() !== "" && (listId !== NEW_LIST || listName.trim() !== "");

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return;
    let next = saved;
    let inList: string | undefined = list?.id;
    // A new list takes this place's icon, and the place then follows the list.
    if (listId === NEW_LIST) {
      inList = newId();
      next = putList(next, { id: inList, name: listName.trim(), icon: shown });
    }
    const own = listId === NEW_LIST ? undefined : icon;
    onSave(
      putPlace(next, {
        id: entry?.id ?? newId(),
        name: name.trim(),
        place,
        ...(own ? { icon: own } : {}),
        ...(inList ? { listId: inList } : {}),
      }),
    );
  }

  return (
    <form className="sheet-body" onSubmit={submit}>
      <Header title={entry ? "Edit place" : "Save place"} cancel="Cancel" onCancel={onCancel} done />
      <p className="muted small">{place.name}</p>
      {!fixedName && (
        <label className="sheet-field">
          Name
          <input required value={name} maxLength={NAME_MAX} onChange={(e) => setName(e.target.value)} />
        </label>
      )}
      <IconPicker value={shown} onChange={setIcon} />
      {list && icon && (
        <button type="button" className="link" onClick={() => setIcon(undefined)}>
          Use the icon of {list.name} ({list.icon})
        </button>
      )}
      {!fixedName && (
        <label className="sheet-field">
          List
          <select value={listId} onChange={(e) => setListId(e.target.value)}>
            <option value="">No list</option>
            {saved.lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.icon} {l.name}
              </option>
            ))}
            <option value={NEW_LIST}>New list…</option>
          </select>
        </label>
      )}
      {listId === NEW_LIST && (
        <label className="sheet-field">
          List name
          <input required value={listName} maxLength={NAME_MAX} onChange={(e) => setListName(e.target.value)} />
        </label>
      )}
      {entry && (
        <button
          type="button"
          className="sheet-delete"
          onClick={() => {
            if (window.confirm(`Delete ${entry.name}?`)) onSave(removePlace(saved, entry.id));
          }}
        >
          Delete place
        </button>
      )}
    </form>
  );
}

function ListForm({
  saved,
  list,
  onSave,
  onCancel,
}: {
  saved: SavedPlaces;
  list?: SavedList;
  onSave: (next: SavedPlaces) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(list?.name ?? "");
  const [icon, setIcon] = useState(list?.icon ?? DEFAULT_ICON);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (name.trim() === "") return;
    onSave(putList(saved, { id: list?.id ?? newId(), name: name.trim(), icon }));
  }

  return (
    <form className="sheet-body" onSubmit={submit}>
      <Header title={list ? "Edit list" : "New list"} cancel="Cancel" onCancel={onCancel} done />
      <label className="sheet-field">
        Name
        <input required value={name} maxLength={NAME_MAX} onChange={(e) => setName(e.target.value)} />
      </label>
      <IconPicker value={icon} onChange={setIcon} />
      <p className="muted small">Places in this list use this icon unless they have their own.</p>
      {list && (
        <button
          type="button"
          className="sheet-delete"
          onClick={() => {
            if (window.confirm(`Delete the list ${list.name}? Its places stay saved.`)) onSave(removeList(saved, list.id));
          }}
        >
          Delete list
        </button>
      )}
    </form>
  );
}

function IconPicker({ value, onChange }: { value: string; onChange: (icon: string) => void }) {
  const [notEmoji, setNotEmoji] = useState(false);

  return (
    <div className="sheet-field">
      Icon
      <div className="icon-grid" role="group" aria-label="Suggested icons">
        {SUGGESTED_ICONS.map((icon) => (
          <button
            key={icon}
            type="button"
            aria-pressed={icon === value}
            onClick={() => {
              setNotEmoji(false);
              onChange(icon);
            }}
          >
            {icon}
          </button>
        ))}
      </div>
      <label className="sheet-field">
        <span className="muted small">Or any emoji: on an iPhone, tap the 😀 or 🌐 key on the keyboard</span>
        <input
          className="icon-input"
          value={SUGGESTED_ICONS.includes(value) ? "" : value}
          autoComplete="off"
          aria-invalid={notEmoji}
          onChange={(e) => {
            // One emoji only: a new one replaces the old one, and anything else is ignored.
            const emoji = lastEmoji(e.target.value);
            setNotEmoji(!emoji && e.target.value !== "");
            if (emoji) onChange(emoji);
          }}
        />
      </label>
      {notEmoji && <span className="error small">Only an emoji works here.</span>}
    </div>
  );
}
