"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { importList } from "@/lib/api-client";
import type { LatLon, Place } from "@/lib/contract";
import { listLinkUrl, NO_LIST_LINK, parseListLink, type ImportedList } from "@/lib/google-list";
import {
  activeSlots,
  addToList,
  allSaved,
  DEFAULT_ICON,
  iconOf,
  importedEntry,
  isSlot,
  newId,
  OPTIONAL_SLOTS,
  putList,
  putPlace,
  removeList,
  removePlace,
  showSlot,
  SLOT_ICON,
  SLOT_NAME,
  type SavedList,
  type SavedPlace,
  type SavedPlaces,
  type OptionalSlot,
  type SavedSlot,
} from "@/lib/saved-places";
import { AddressInput } from "./AddressInput";

/** Emoji draw in the device's own style, so these look like iPhone icons on an iPhone. The smiley button opens the rest. */
const SUGGESTED_ICONS = ["⭐", "❤️", "🏠", "💼", "☕", "🛒", "🍽️", "🏢", "🏫", "🏋️", "🌳", "🚲", "🧽", "🛠️", "🏥"];
const EMOJI_URL = "/emoji.json";
const NEW_LIST = "new";
const NAME_MAX = 40;
/** How far a finger moves before the direction is decided. */
const SWIPE_START_PX = 8;
/** Dragged this share of the row's width, letting go asks: left to delete, right to copy the address. */
const SWIPE_ACT_SHARE = 0.5;
/** How long "Copied" stays. */
const COPIED_MS = 1500;

/** What the sheet opens on. */
export type SheetRequest = { kind: "all" } | { kind: "new"; place?: Place; slot?: SavedSlot } | { kind: "edit"; id: string };

type View = SheetRequest | { kind: "list"; id?: string } | { kind: "import"; listId?: string };

interface Props {
  request: SheetRequest;
  saved: SavedPlaces;
  /** Biases the address search towards what the map is showing. */
  near?: LatLon;
  onChange: (next: SavedPlaces) => void;
  onClose: () => void;
}

export function SavedPlacesSheet({ request, saved, near, onChange, onClose }: Props) {
  const [view, setView] = useState<View>(request);
  const [openLists, setOpenLists] = useState<ReadonlySet<string>>(new Set());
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
      {view.kind === "all" && (
        <AllPlaces
          saved={saved}
          openLists={openLists}
          onToggleList={(id) => setOpenLists(toggled(openLists, id))}
          onDelete={(id) => onChange(removePlace(saved, id))}
          onShowSlot={(slot, shown) => onChange(showSlot(saved, slot, shown))}
          onOpen={setView}
          onClose={onClose}
        />
      )}
      {(view.kind === "new" || editing) && (
        <PlaceForm
          key={editing?.id ?? "new"}
          saved={saved}
          entry={editing}
          slot={view.kind === "new" ? view.slot : undefined}
          initialPlace={view.kind === "new" ? view.place : undefined}
          near={near}
          onSave={(next, listId) => {
            onChange(next);
            // Show where the place went.
            if (listId && !openLists.has(listId)) setOpenLists(toggled(openLists, listId));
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
          onImport={editingList ? () => setView({ kind: "import", listId: editingList.id }) : undefined}
          onCancel={back}
        />
      )}
      {view.kind === "import" && (
        <ImportForm
          saved={saved}
          list={saved.lists.find((l) => l.id === view.listId)}
          onSave={(next, listId) => {
            onChange(next);
            if (!openLists.has(listId)) setOpenLists(toggled(openLists, listId));
            setView({ kind: "all" });
          }}
          onCancel={() => setView(view.listId ? { kind: "list", id: view.listId } : { kind: "all" })}
        />
      )}
    </dialog>
  );
}

/** The text a pasted address should be. */
function addressText(place: Place): string {
  return place.detail ? `${place.name}, ${place.detail}` : place.name;
}

/** Older browsers without the clipboard API. iPhones select only through a range on an editable field. */
function copyTheOldWay(text: string): boolean {
  const before = document.activeElement as HTMLElement | null;
  const field = document.createElement("textarea");
  field.value = text;
  field.contentEditable = "true";
  field.className = "sr-only";
  // Inside the open dialog: the rest of the page doesn't accept a selection while it is open.
  (document.querySelector("dialog[open]") ?? document.body).append(field);
  try {
    const range = document.createRange();
    range.selectNodeContents(field);
    const selection = getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    field.setSelectionRange(0, text.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    field.remove();
    getSelection()?.removeAllRanges();
    before?.focus({ preventScroll: true });
  }
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return copyTheOldWay(text);
  }
}

/**
 * Copies right away, with nothing awaited before the clipboard is asked: an iPhone only
 * allows it while the finger's release is being handled (or a few seconds after a tap).
 * The fallback can't run after a refusal, as by then that moment is over.
 */
function copyNow(text: string): Promise<boolean> {
  if (!navigator.clipboard?.writeText) return Promise.resolve(copyTheOldWay(text));
  return navigator.clipboard.writeText(text).then(
    () => true,
    () => false,
  );
}

function toggled(set: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(set);
  if (!next.delete(id)) next.add(id);
  return next;
}

function Header({ title, cancel, onCancel, canSave }: { title: string; cancel: string; onCancel: () => void; canSave?: boolean }) {
  // Cancel comes first: the dialog focuses its first control, and a text field there would open the phone's keyboard.
  return (
    <header className="sheet-head">
      <button type="button" className="link" onClick={onCancel}>
        {cancel}
      </button>
      <h2>{title}</h2>
      {canSave === undefined ? (
        <span />
      ) : (
        <button type="submit" className="link sheet-done" disabled={!canSave}>
          Save
        </button>
      )}
    </header>
  );
}

function AllPlaces({
  saved,
  openLists,
  onToggleList,
  onDelete,
  onShowSlot,
  onOpen,
  onClose,
}: {
  saved: SavedPlaces;
  openLists: ReadonlySet<string>;
  onToggleList: (id: string) => void;
  onDelete: (id: string) => void;
  onShowSlot: (slot: OptionalSlot, shown: boolean) => void;
  onOpen: (view: View) => void;
  onClose: () => void;
}) {
  // One row at a time asks a question.
  const [asking, setAsking] = useState<{ id: string; what: Asking } | null>(null);
  const row = (entry: SavedPlace) => (
    <li key={entry.id}>
      <SwipeRow
        copyText={addressText(entry.place)}
        asking={asking?.id === entry.id ? asking.what : null}
        onAsking={(what) => setAsking(what ? { id: entry.id, what } : null)}
        onDelete={() => {
          setAsking(null);
          onDelete(entry.id);
        }}
      >
        <button type="button" className="sheet-row" onClick={() => onOpen({ kind: "edit", id: entry.id })}>
          <span className="sheet-icon" aria-hidden="true">{iconOf(entry, saved)}</span>
          <span className="sheet-text">
            <span>{entry.name}</span>
            <span className="muted small">{entry.place.name}</span>
          </span>
        </button>
      </SwipeRow>
    </li>
  );
  const inList = (id?: string) => saved.places.filter((e) => e.listId === id);

  return (
    <div className="sheet-body">
      <Header title="Saved places" cancel="Close" onCancel={onClose} />
      <ul className="sheet-rows">
        {activeSlots(saved).map((slot) =>
          saved[slot] ? (
            row(saved[slot])
          ) : (
            <li key={slot}>
              <button type="button" className="sheet-row" onClick={() => onOpen({ kind: "new", slot })}>
                <span className="sheet-icon" aria-hidden="true">{iconOf({ id: slot }, saved)}</span>
                <span className="sheet-text">
                  <span>{SLOT_NAME[slot]}</span>
                  <span className="muted small">Not set</span>
                </span>
              </button>
            </li>
          ),
        )}
        {inList(undefined).map(row)}
      </ul>
      {/* More fixed places, off until wanted; switching one off keeps its address for later. */}
      <div className="slot-toggles" role="group" aria-label="More fixed places">
        <span className="slot-toggles-title muted small">More fixed places</span>
        <div className="slot-toggles-chips">
          {OPTIONAL_SLOTS.map((slot) => {
            const shown = saved.shownSlots?.includes(slot) ?? false;
            return (
              <button key={slot} type="button" className="place-chip" aria-pressed={shown} onClick={() => onShowSlot(slot, !shown)}>
                <span aria-hidden="true">{SLOT_ICON[slot]}</span> {SLOT_NAME[slot]}
              </button>
            );
          })}
        </div>
      </div>
      {saved.lists.map((list) => {
        const open = openLists.has(list.id);
        const places = inList(list.id);
        return (
          <section key={list.id}>
            <div className="sheet-list-head">
              <button type="button" aria-expanded={open} onClick={() => onToggleList(list.id)}>
                <span className="sheet-chevron" aria-hidden="true">›</span>
                <span aria-hidden="true">{list.icon}</span> {list.name}
                <span className="muted small">{places.length}</span>
              </button>
              <button type="button" className="link muted small" onClick={() => onOpen({ kind: "list", id: list.id })} aria-label={`Edit the list ${list.name}`}>
                Edit
              </button>
            </div>
            {open && <ul className="sheet-rows">{places.map(row)}</ul>}
          </section>
        );
      })}
      <div className="sheet-actions">
        <button type="button" className="link" onClick={() => onOpen({ kind: "new" })}>
          New place
        </button>
        <button type="button" className="link" onClick={() => onOpen({ kind: "list" })}>
          New list
        </button>
        <button type="button" className="link" onClick={() => onOpen({ kind: "import" })}>
          Import list
        </button>
      </div>
      <p className="muted small">Saved only in this browser.</p>
    </div>
  );
}

export type Asking = "delete" | "copy";

/**
 * Swipe left to delete, as in Gmail: the row follows the finger over a red panel, springs
 * back if let go early, and asks before deleting if dragged far enough. Swipe right the same
 * way to copy the address, with no question. An iPhone may not count the end of a swipe
 * as a tap for its clipboard (copying worked once or twice, then failed): if it refuses,
 * the address shows with a Copy button, and a tap on that always counts. Up and down stays
 * with the browser (touch-action: pan-y in the CSS), so scrolling the sheet never moves a row.
 */
export function SwipeRow({
  copyText: text,
  deleteQuestion = "Delete this saved place?",
  asking,
  onAsking,
  onDelete,
  children,
}: {
  /** Without one, the row only swipes left, to delete. */
  copyText?: string;
  deleteQuestion?: string;
  asking: Asking | null;
  onAsking: (what: Asking | null) => void;
  onDelete: () => void;
  children: React.ReactNode;
}) {
  const confirming = asking !== null;
  const rootRef = useRef<HTMLDivElement>(null);
  const noRef = useRef<HTMLButtonElement>(null);
  const copyRef = useRef<HTMLButtonElement>(null);
  const dragRef = useRef<{ pointer: number; x: number; y: number; swiping: boolean; right: boolean; dx: number } | null>(null);
  // A swipe ends with a click on the row in some browsers; it must not open the place.
  const swipedRef = useRef(false);
  // A swipe right let go with a finger: copied in the touchend that follows the pointerup.
  const copyOnTouchEndRef = useRef(false);
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);

  useEffect(() => {
    if (asking === "delete") noRef.current?.focus();
    if (asking === "copy") copyRef.current?.focus();
  }, [asking]);

  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(null), COPIED_MS);
    return () => clearTimeout(id);
  }, [copied]);

  // Set directly, without a React render for every finger movement.
  const slideTo = (dx: number) => rootRef.current?.style.setProperty("--swipe-x", `${dx}px`);

  function endDrag(act: boolean, byTouch = false) {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag?.swiping) return;
    delete rootRef.current?.dataset.dragging;
    slideTo(0);
    if (!act) return;
    if (drag.dx < 0) onAsking("delete");
    // iPhones give the clipboard to touchend, the touch event that comes right after.
    else if (byTouch) copyOnTouchEndRef.current = true;
    else copyBySwipe();
  }

  /** Straight from the swipe; refused, the row asks for a tap on Copy instead, without an error. */
  function copyBySwipe() {
    if (text === undefined) return;
    void copyNow(text).then((done) => (done ? setCopied("yes") : onAsking("copy")));
  }

  function copy() {
    onAsking(null);
    if (text === undefined) return;
    void copyText(text).then((done) => setCopied(done ? "yes" : "no"));
  }

  return (
    <div
      ref={rootRef}
      className="swipe-row"
      data-confirm={asking ?? undefined}
      onPointerDown={(e) => {
        swipedRef.current = false;
        copyOnTouchEndRef.current = false;
        if (confirming || e.button !== 0) return;
        dragRef.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY, swiping: false, right: false, dx: 0 };
      }}
      onPointerMove={(e) => {
        const drag = dragRef.current;
        if (!drag || e.pointerId !== drag.pointer) return;
        const dx = e.clientX - drag.x;
        const dy = e.clientY - drag.y;
        if (!drag.swiping) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_START_PX) return;
          // The direction is decided here, once: anything but sideways is not a swipe.
          if (Math.abs(dy) >= Math.abs(dx) || (dx > 0 && text === undefined)) {
            dragRef.current = null;
            return;
          }
          drag.swiping = true;
          drag.right = dx > 0;
          swipedRef.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          e.currentTarget.dataset.dragging = "";
        }
        drag.dx = drag.right ? Math.max(0, dx - SWIPE_START_PX) : Math.min(0, dx + SWIPE_START_PX);
        slideTo(drag.dx);
      }}
      onPointerUp={(e) => {
        const drag = dragRef.current;
        if (drag?.pointer === e.pointerId) {
          endDrag(Math.abs(drag.dx) >= e.currentTarget.clientWidth * SWIPE_ACT_SHARE, e.pointerType === "touch");
        }
      }}
      onTouchEnd={() => {
        if (!copyOnTouchEndRef.current) return;
        copyOnTouchEndRef.current = false;
        copyBySwipe();
      }}
      onPointerCancel={() => endDrag(false)}
      onClickCapture={(e) => {
        if (!swipedRef.current) return;
        swipedRef.current = false;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {text !== undefined && (
        <div className="swipe-panel-copy" aria-hidden={asking !== "copy"}>
          {asking === "copy" ? (
            <div className="swipe-confirm" role="group" aria-label="Copy the address">
              <span>{text}</span>
              <button type="button" onClick={() => onAsking(null)}>
                Cancel
              </button>
              <button type="button" ref={copyRef} className="swipe-yes" onClick={copy}>
                Copy
              </button>
            </div>
          ) : (
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <rect x="9" y="9" width="11" height="11" rx="2" />
                <path d="M15 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3" />
              </g>
            </svg>
          )}
        </div>
      )}
      <div className="swipe-panel" aria-hidden={asking !== "delete"}>
        {asking === "delete" ? (
          <div className="swipe-confirm" role="group" aria-label="Confirm delete">
            <span>{deleteQuestion}</span>
            <button type="button" ref={noRef} onClick={() => onAsking(null)}>
              No
            </button>
            <button type="button" className="swipe-yes" onClick={onDelete}>
              Yes
            </button>
          </div>
        ) : (
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </div>
      <div className="swipe-front" inert={confirming}>
        {children}
      </div>
      {copied && (
        <div className={copied === "yes" ? "swipe-copied" : "swipe-copied failed"} role="status">
          {copied === "yes" ? "Copied" : "Couldn't copy"}
        </div>
      )}
    </div>
  );
}

function PlaceForm({
  saved,
  entry,
  slot,
  initialPlace,
  near,
  onSave,
  onCancel,
}: {
  saved: SavedPlaces;
  entry?: SavedPlace;
  /** A fixed place (Home, Work, School, Gym), when not set yet. */
  slot?: SavedSlot;
  initialPlace?: Place;
  near?: LatLon;
  onSave: (next: SavedPlaces, listId?: string) => void;
  onCancel: () => void;
}) {
  const id = entry?.id ?? slot;
  const fixedName = id !== undefined && isSlot(id);
  const [place, setPlace] = useState<Place | null>(entry?.place ?? initialPlace ?? null);
  const [name, setName] = useState(entry?.name ?? initialPlace?.name ?? "");
  const [icon, setIcon] = useState(entry?.icon);
  const [listId, setListId] = useState(entry?.listId ?? "");
  const [listName, setListName] = useState("");
  // A name that is just the address follows a new address.
  const addressName = useRef(place?.name);
  const list = saved.lists.find((l) => l.id === listId);
  const shown = iconOf({ id: id ?? "", icon, listId: list?.id }, saved);
  const ready = place !== null && (fixedName || name.trim() !== "") && (listId !== NEW_LIST || listName.trim() !== "");

  function changeAddress(next: Place | null) {
    setPlace(next);
    if (!next) return;
    if (name.trim() === "" || name === addressName.current) setName(next.name);
    addressName.current = next.name;
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready || !place) return;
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
        id: id ?? newId(),
        name: name.trim(),
        place,
        ...(own ? { icon: own } : {}),
        ...(inList ? { listId: inList } : {}),
      }),
      inList,
    );
  }

  return (
    <form className="sheet-body" onSubmit={submit}>
      <Header title={entry ? `Edit ${fixedName ? entry.name : "place"}` : fixedName ? `Set ${SLOT_NAME[slot!]}` : "Save place"} cancel="Cancel" onCancel={onCancel} canSave={ready} />
      <AddressInput label="Address" placeholder="Address or station" value={place} onChange={changeAddress} near={near} />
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
  onImport,
  onCancel,
}: {
  saved: SavedPlaces;
  list?: SavedList;
  onSave: (next: SavedPlaces) => void;
  /** Only for a list that exists: a new one is made by "Import list". */
  onImport?: () => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(list?.name ?? "");
  const [icon, setIcon] = useState(list?.icon ?? DEFAULT_ICON);
  const [asking, setAsking] = useState(false);
  const places = list ? saved.places.filter((e) => e.listId === list.id).length : 0;

  function save() {
    onSave(putList(saved, { id: list?.id ?? newId(), name: name.trim(), icon }));
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (name.trim() === "") return;
    // A new icon replaces the ones chosen for single places: say so first.
    if (places > 0 && icon !== list?.icon) setAsking(true);
    else save();
  }

  return (
    <form className="sheet-body" onSubmit={submit}>
      <Header title={list ? "Edit list" : "New list"} cancel="Cancel" onCancel={onCancel} canSave={name.trim() !== ""} />
      <label className="sheet-field">
        Name
        <input required value={name} maxLength={NAME_MAX} onChange={(e) => setName(e.target.value)} />
      </label>
      <IconPicker value={icon} onChange={setIcon} />
      {asking && (
        <div className="swipe-confirm list-icon-confirm" role="group" aria-label="Confirm icon change">
          <span>
            Change the icon of {places === 1 ? "the 1 place" : `all ${places} places`} in this list to {icon}?
          </span>
          <button
            type="button"
            autoFocus
            onClick={() => {
              setAsking(false);
              if (list) setIcon(list.icon);
            }}
          >
            No
          </button>
          <button type="button" className="swipe-yes" onClick={save}>
            Yes
          </button>
        </div>
      )}
      {onImport && (
        <button type="button" className="sheet-import" onClick={onImport}>
          Import from Google Maps
        </button>
      )}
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

type ImportState =
  | { kind: "idle" }
  | { kind: "reading" }
  | { kind: "failed"; message: string }
  | { kind: "read"; list: ImportedList };

/**
 * Import a shared Google Maps list, into a list of ours or as a new one. Our server reads it
 * (two requests to Google); nothing is saved until the preview is confirmed, and then all at once.
 */
function ImportForm({
  saved,
  list,
  onSave,
  onCancel,
}: {
  saved: SavedPlaces;
  /** The list to import into; none makes a new list from Google's. */
  list?: SavedList;
  onSave: (next: SavedPlaces, listId: string) => void;
  onCancel: () => void;
}) {
  const [link, setLink] = useState("");
  const [state, setState] = useState<ImportState>({ kind: "idle" });
  const [useGoogleIcon, setUseGoogleIcon] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);

  const listId = useMemo(() => list?.id ?? newId(), [list]);
  const read = state.kind === "read" ? state.list : null;
  const plan = useMemo(() => {
    if (!read) return null;
    const base = list ? saved : putList(saved, { id: listId, name: read.name.slice(0, NAME_MAX), icon: read.emoji ?? DEFAULT_ICON });
    return addToList(base, listId, read.places.map((p) => importedEntry(p, listId)));
  }, [read, list, saved, listId]);
  // Google's icon differs from the list's own: asked, as for any new list icon.
  const otherIcon = list && read?.emoji && read.emoji !== list.icon ? read.emoji : null;

  async function find(e: React.FormEvent) {
    e.preventDefault();
    if (!link.trim() || state.kind === "reading") return;
    // Google's Share text has the list's name before the link: only the link is sent.
    const found = parseListLink(link);
    if (!found) {
      setState({ kind: "failed", message: NO_LIST_LINK });
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setState({ kind: "reading" });
    try {
      const { list: read } = await importList(listLinkUrl(found), controller.signal);
      setState({ kind: "read", list: read });
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      setState({ kind: "failed", message: (err as Error).message || "Couldn't read the list. Nothing was saved." });
    }
  }

  function confirm() {
    if (!plan) return;
    const next = otherIcon && useGoogleIcon && list ? putList(plan.saved, { ...list, icon: otherIcon }) : plan.saved;
    onSave(next, listId);
  }

  const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
  return (
    <form className="sheet-body" onSubmit={find} noValidate>
      <Header title={list ? `Import into ${list.name}` : "Import list"} cancel="Cancel" onCancel={onCancel} />
      <label className="sheet-field">
        Link of a shared Google Maps list
        <input
          type="text"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="https://maps.app.goo.gl/…"
          value={link}
          onChange={(e) => {
            setLink(e.target.value);
            if (state.kind !== "reading") setState({ kind: "idle" });
          }}
        />
        <span className="muted small">In Google Maps, open the list, tap Share and copy the link.</span>
      </label>
      {state.kind !== "read" && (
        <button type="submit" className="primary" disabled={!link.trim() || state.kind === "reading"}>
          {state.kind === "reading" ? "Reading the list…" : "Find list"}
        </button>
      )}
      {state.kind === "failed" && (
        <p className="error small" role="alert">
          {state.message}
        </p>
      )}
      {read && plan && (
        <div className="import-preview" role="group" aria-label="Import preview">
          <p className="import-title">
            <span aria-hidden="true">{read.emoji ?? DEFAULT_ICON}</span> <b>{read.name}</b>
          </p>
          <p>
            {count(read.places.length, "place")} with name, address and position.
            {plan.skipped > 0 && ` ${count(plan.skipped, "place")} already in ${list ? "this list" : "it"}, skipped.`}
            {read.unreadable > 0 && ` ${count(read.unreadable, "place")} without a position left out.`}
          </p>
          {otherIcon && list && (
            <div className="import-icon" role="group" aria-label="List icon">
              <span>List icon:</span>
              <button type="button" className="place-chip" aria-pressed={!useGoogleIcon} onClick={() => setUseGoogleIcon(false)}>
                Keep {list.icon}
              </button>
              <button type="button" className="place-chip" aria-pressed={useGoogleIcon} onClick={() => setUseGoogleIcon(true)}>
                Use {otherIcon}
              </button>
            </div>
          )}
          <button type="button" className="primary" disabled={plan.added === 0} onClick={confirm}>
            {plan.added === 0 ? "Nothing new to import" : `Import ${count(plan.added, "place")}`}
          </button>
        </div>
      )}
    </form>
  );
}

function IconPicker({ value, onChange }: { value: string; onChange: (icon: string) => void }) {
  const [browsing, setBrowsing] = useState(false);
  const other = !SUGGESTED_ICONS.includes(value);

  return (
    <div className="sheet-field">
      <span>
        Icon{" "}
        {other && <span className="icon-current">{value}</span>}
      </span>
      <div className="icon-grid" role="group" aria-label="Icons">
        {SUGGESTED_ICONS.map((icon) => (
          <button
            key={icon}
            type="button"
            aria-pressed={icon === value}
            onClick={() => {
              setBrowsing(false);
              onChange(icon);
            }}
          >
            {icon}
          </button>
        ))}
        <button type="button" className="icon-more" aria-label="All emoji" aria-expanded={browsing} onClick={() => setBrowsing(!browsing)}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="1.8" />
            <circle cx="9" cy="10" r="1.3" fill="currentColor" />
            <circle cx="15" cy="10" r="1.3" fill="currentColor" />
            <path d="M8 14.5c.9 1.6 2.3 2.4 4 2.4s3.1-.8 4-2.4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      {browsing && (
        <EmojiBrowser
          onPick={(icon) => {
            setBrowsing(false);
            onChange(icon);
          }}
        />
      )}
    </div>
  );
}

interface EmojiGroup {
  name: string;
  emoji: string[];
}

/** Every emoji, as on the phone's emoji keyboard: a website can't open that keyboard itself. */
function EmojiBrowser({ onPick }: { onPick: (icon: string) => void }) {
  const [groups, setGroups] = useState<EmojiGroup[] | null>(null);
  const [failed, setFailed] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(EMOJI_URL, { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<EmojiGroup[]>;
      })
      .then(setGroups)
      .catch((err: Error) => {
        if (err.name !== "AbortError") setFailed(true);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    rootRef.current?.scrollIntoView({ block: "nearest" });
  }, [groups]);

  if (failed) return <p className="error small">Couldn&apos;t load the emoji. Tap the icon to close this, then try again.</p>;
  if (!groups) return <p className="muted small">Loading…</p>;

  return (
    <div className="emoji-browser" ref={rootRef}>
      <div className="emoji-tabs">
        {groups.map((group, i) => (
          <button
            key={group.name}
            type="button"
            aria-label={group.name}
            onClick={() => {
              const section = scrollRef.current?.children[i] as HTMLElement | undefined;
              if (section && scrollRef.current) scrollRef.current.scrollTop = section.offsetTop;
            }}
          >
            {group.emoji[0]}
          </button>
        ))}
      </div>
      <div
        className="emoji-scroll"
        ref={scrollRef}
        // One listener for about 1,700 buttons.
        onClick={(e) => {
          const button = (e.target as HTMLElement).closest("button");
          if (button?.textContent) onPick(button.textContent);
        }}
      >
        {groups.map((group) => (
          <section key={group.name} aria-label={group.name}>
            <h3 className="muted small">{group.name}</h3>
            <div className="emoji-grid">
              {group.emoji.map((emoji) => (
                <button key={emoji} type="button">
                  {emoji}
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
