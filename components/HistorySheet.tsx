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

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });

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

function Details({ trip }: { trip: TripRecord }) {
  const tookMin = (Date.parse(trip.endedAt) - Date.parse(trip.startedAt)) / 60_000;
  return (
    <dl className="history-details">
      <dt>Started</dt>
      <dd>
        {day(trip.startedAt)}, {formatClock(trip.startedAt)}
      </dd>
      <dt>{trip.arrived ? "Arrived" : "Ended"}</dt>
      <dd>
        {formatClock(trip.endedAt)}
        {!trip.arrived && " (before arriving)"}
      </dd>
      <dt>Took</dt>
      <dd>{formatMinutes(tookMin)}</dd>
      <dt>By bike</dt>
      <dd>{formatKm(trip.bikeM)}</dd>
      <dt>By train</dt>
      <dd>
        {trip.transitM > 0
          ? `${formatKm(trip.transitM)} · ${formatMinutes(trip.transitMin)}${trip.lines.length ? ` · ${trip.lines.join(", ")}` : ""}`
          : "–"}
      </dd>
      <dt>Time saved</dt>
      <dd>{trip.savedMin !== undefined ? `${formatMinutes(trip.savedMin)} against public transport and walking` : "Unknown"}</dd>
    </dl>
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

  function update(next: TripRecord[]) {
    setRecords(next);
    storeHistory(next);
  }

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
                  <button
                    type="button"
                    className="sheet-row history-row"
                    aria-expanded={open === trip.id}
                    onClick={() => setOpen(open === trip.id ? null : trip.id)}
                  >
                    <span className="sheet-text">
                      <span>
                        {trip.from} → {trip.to}
                      </span>
                      <span className="muted small">
                        {day(trip.startedAt)} · {formatClock(trip.startedAt)}–{formatClock(trip.endedAt)} · {formatKm(trip.bikeM)} bike
                        {trip.transitM > 0 && ` · ${formatKm(trip.transitM)} ${trip.lines.join(", ") || "train"}`}
                      </span>
                    </span>
                  </button>
                </SwipeRow>
                {open === trip.id && <Details trip={trip} />}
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
        <p className="muted small">Kept only on this device. Swipe a trip left to delete it.</p>
      </div>
    </dialog>
  );
}
