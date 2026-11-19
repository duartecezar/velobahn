"use client";

import { useEffect, useRef, useState } from "react";
import { formatClock } from "@/lib/format";
import {
  formatKm,
  formatMinutes,
  loadHistory,
  monthStart,
  storeHistory,
  totalsSince,
  weekStart,
  type Totals,
  type TripRecord,
} from "@/lib/history";
import { SwipeRow, type Asking } from "./SavedPlacesSheet";
import { TrackThumb } from "./TrackThumb";
import { TripMap } from "./TripMap";

const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
const longDay = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
const tookMin = (trip: TripRecord) => (Date.parse(trip.endedAt) - Date.parse(trip.startedAt)) / 60_000;

function TotalsCard({ title, totals }: { title: string; totals: Totals }) {
  return (
    <section className="history-totals" aria-label={title}>
      <h3>{title}</h3>
      <dl>
        <dt>By bike</dt>
        <dd>{formatKm(totals.bikeM)}</dd>
        <dt>By train</dt>
        <dd>{formatKm(totals.transitM)}</dd>
        <dt>Trips</dt>
        <dd>{totals.trips}</dd>
        <dt>Time saved</dt>
        <dd>{totals.savedKnown > 0 ? formatMinutes(totals.savedMin) : "–"}</dd>
      </dl>
    </section>
  );
}

/** One trip on its own: the map of the way taken, then its numbers, and Delete. */
function TripDetail({ trip, onBack, onDelete }: { trip: TripRecord; onBack: () => void; onDelete: () => void }) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <header className="sheet-head">
        <button type="button" className="history-back" aria-label="Back to the history" onClick={onBack}>
          ←
        </button>
        <h2>Trip</h2>
        <span />
      </header>
      {trip.track ? (
        <TripMap track={trip.track} />
      ) : (
        <p className="history-map none muted small">
          No map for this trip. Traces are kept for trips from 19 November 2026 on, the newest 100.
        </p>
      )}
      <div className="history-summary">
        <div>
          <b>{longDay(trip.startedAt)}</b>
          <span className="muted">
            {formatClock(trip.startedAt)} – {formatClock(trip.endedAt)}
            {!trip.arrived && " (ended before arriving)"}
          </span>
        </div>
        <div>
          <b>{formatKm(trip.bikeM + trip.transitM)}</b>
          <span className="muted">distance</span>
        </div>
        <div>
          <b>{formatMinutes(tookMin(trip))}</b>
          <span className="muted">time</span>
        </div>
      </div>
      <dl className="history-details">
        <dt>By bike</dt>
        <dd>{formatKm(trip.bikeM)}</dd>
        <dt>By train</dt>
        <dd>{trip.transitM > 0 ? `${formatKm(trip.transitM)} · ${formatMinutes(trip.transitMin)}` : "–"}</dd>
        <dt>Lines</dt>
        <dd>{trip.lines.length > 0 ? trip.lines.join(", ") : "–"}</dd>
        <dt>Time saved</dt>
        <dd>{trip.savedMin !== undefined ? `${formatMinutes(trip.savedMin)} against public transport and walking` : "Unknown"}</dd>
      </dl>
      {asking ? (
        <div className="history-confirm" role="group" aria-label="Confirm delete">
          <span>Delete this trip?</span>
          <button type="button" autoFocus onClick={() => setAsking(false)}>
            No
          </button>
          <button type="button" className="swipe-yes" onClick={onDelete}>
            Yes
          </button>
        </div>
      ) : (
        <button type="button" className="sheet-delete" onClick={() => setAsking(true)}>
          Delete trip
        </button>
      )}
    </>
  );
}

/**
 * The trips ridden on this device: the week's and the month's totals, then every trip,
 * newest first. Kept only in this browser (lib/history.ts).
 */
export function HistorySheet({ onClose }: { onClose: () => void }) {
  const [records, setRecords] = useState<TripRecord[]>(() => loadHistory());
  const [open, setOpen] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ id: string; what: Asking } | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const now = Date.now();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);

  // What could be written: when storage is full, the oldest traces have gone.
  function update(next: TripRecord[]) {
    setRecords(storeHistory(next));
  }

  const opened = records.find((r) => r.id === open);

  return (
    <dialog
      ref={dialogRef}
      className="sheet"
      aria-label="History"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="sheet-body">
        {opened ? (
          <TripDetail
            trip={opened}
            onBack={() => setOpen(null)}
            onDelete={() => {
              setOpen(null);
              update(records.filter((r) => r.id !== opened.id));
            }}
          />
        ) : (
          <>
            <header className="sheet-head">
              <button type="button" className="link" onClick={onClose}>
                Close
              </button>
              <h2>History</h2>
              <span />
            </header>
            <div className="history-totals-row">
              <TotalsCard title="This week" totals={totalsSince(records, weekStart(now))} />
              <TotalsCard title="This month" totals={totalsSince(records, monthStart(now))} />
            </div>
            {records.length === 0 ? (
              <p className="muted small">No trips yet. A trip ridden with Start appears here when you arrive or end it.</p>
            ) : (
              <ul className="sheet-rows">
                {records.map((trip) => (
                  <li key={trip.id}>
                    <SwipeRow
                      deleteQuestion="Delete this trip?"
                      asking={asking?.id === trip.id ? asking.what : null}
                      onAsking={(what) => setAsking(what ? { id: trip.id, what } : null)}
                      onDelete={() => {
                        setAsking(null);
                        update(records.filter((r) => r.id !== trip.id));
                      }}
                    >
                      <button type="button" className="sheet-row history-row" onClick={() => setOpen(trip.id)}>
                        <span className="sheet-text">
                          <span>
                            <b>{day(trip.startedAt)}</b>
                            <span className="muted">
                              {" "}
                              · {formatClock(trip.startedAt)} – {formatClock(trip.endedAt)}
                            </span>
                          </span>
                          <span className="history-where">
                            {trip.from} → {trip.to}
                          </span>
                          <span className="muted small">
                            {formatKm(trip.bikeM + trip.transitM)} · {formatMinutes(tookMin(trip))}
                            {trip.lines.length > 0 && ` · ${trip.lines.join(", ")}`}
                          </span>
                        </span>
                        <TrackThumb track={trip.track} />
                      </button>
                    </SwipeRow>
                  </li>
                ))}
              </ul>
            )}
            {records.length > 0 && (
              <button
                type="button"
                className="sheet-delete"
                onClick={() => {
                  if (window.confirm(`Delete all ${records.length} trips from the history? This can't be undone.`)) update([]);
                }}
              >
                Delete all history
              </button>
            )}
            <p className="muted small">
              Kept only on this device, with the way each trip took, and never sent anywhere. Tap a trip for its map; swipe it left to
              delete it.
            </p>
          </>
        )}
      </div>
    </dialog>
  );
}
