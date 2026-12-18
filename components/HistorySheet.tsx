"use client";

import { appSync } from "@/lib/sync-app";
import { removedTrips } from "@/lib/sync-merge";
import { addTombstones } from "@/lib/sync-state";
import { BackupReminder } from "./Backup";
import { Sheet } from "./Sheet";

import { useEffect, useMemo, useRef, useState } from "react";
import { reverseGeocode } from "@/lib/api-client";
import { formatClock } from "@/lib/format";
import {
  formatKm,
  formatMinutes,
  loadHistory,
  markWork,
  markWorkAll,
  monthStart,
  movingMin,
  storeHistory,
  totalsSince,
  weekStart,
  withAddresses,
  type Totals,
  type TripRecord,
} from "@/lib/history";
import { allSaved, loadSavedPlaces } from "@/lib/saved-places";
import type { Settings } from "@/lib/settings";
import { exportLookup, findAddresses, type Found } from "@/lib/trip-addresses";
import { EXPORT_PERIODS, tripsCsv, tripsInPeriod, type ExportPeriod } from "@/lib/trips-csv";
import { shareOrDownload } from "@/lib/share-csv";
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

/**
 * Export CSV: a period, its trips to mark as work trips or not (saved on the trips, as the switch
 * in a trip's detail), which trips, then the file, made here on the phone. Street addresses still
 * missing for the period's trips are found first (lib/trip-addresses.ts).
 */
function ExportPanel({
  records,
  onWork,
  onAddresses,
  onClose,
}: {
  records: TripRecord[];
  onWork: (ids: ReadonlySet<string>, work: boolean) => void;
  onAddresses: (found: ReadonlyMap<string, Found>) => void;
  onClose: () => void;
}) {
  const [period, setPeriod] = useState<ExportPeriod>("this-month");
  const [workOnly, setWorkOnly] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [finding, setFinding] = useState<{ done: number; of: number } | null>(null);
  const saved = useMemo(() => allSaved(loadSavedPlaces()), []);
  const [lookup] = useState(() => exportLookup(reverseGeocode));
  const trips = tripsInPeriod(records, period, Date.now());
  const latest = useRef({ trips, onAddresses });
  latest.current = { trips, onAddresses };

  // Before Export, not on it: sharing a file must follow the tap at once, with no wait in between.
  useEffect(() => {
    let stopped = false;
    const controller = new AbortController();
    void findAddresses(latest.current.trips, saved, lookup, (done, of) => {
      if (!stopped) setFinding(of > 0 && done < of ? { done, of } : null);
    }, controller.signal).then((found) => {
      // Keep answers already paid for even when the rider has selected another period.
      if (found.size > 0) latest.current.onAddresses(found);
      if (!stopped) setFinding(null);
    });
    return () => {
      stopped = true;
      controller.abort();
    };
  }, [period, saved, lookup]);

  const work = trips.filter((t) => t.work === true).length;
  return (
    <section className="history-export" aria-label="Export CSV">
      <label className="sheet-field">
        Period
        <select
          value={period}
          onChange={(e) => {
            setPeriod(e.target.value as ExportPeriod);
            setNote(null);
          }}
        >
          {EXPORT_PERIODS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
      {trips.length > 0 && (
        <div className="export-trips">
          <div className="export-trips-head">
            <span className="muted small">
              {trips.length} {trips.length === 1 ? "trip" : "trips"} · {work} work
            </span>
            <button type="button" className="link" onClick={() => onWork(new Set(trips.map((t) => t.id)), true)}>
              All work
            </button>
            <button type="button" className="link" onClick={() => onWork(new Set(trips.map((t) => t.id)), false)}>
              None
            </button>
          </div>
          <ul>
            {trips.map((trip) => (
              <li key={trip.id}>
                <label className="export-trip">
                  <input
                    type="checkbox"
                    checked={trip.work === true}
                    onChange={(e) => onWork(new Set([trip.id]), e.target.checked)}
                    aria-label={`Work trip: ${day(trip.startedAt)}, ${trip.from} to ${trip.to}`}
                  />
                  <span className="export-trip-text">
                    <span>
                      <b>{day(trip.startedAt)}</b>
                      <span className="muted"> · {formatClock(trip.startedAt)}</span>
                    </span>
                    <span className="history-where">
                      {trip.from} → {trip.to}
                    </span>
                  </span>
                  <span className="muted small">{formatKm(trip.bikeM + trip.transitM)}</span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
      <label className="sheet-field">
        Trips
        <select
          value={workOnly ? "work" : "all"}
          onChange={(e) => {
            setWorkOnly(e.target.value === "work");
            setNote(null);
          }}
        >
          <option value="all">All trips</option>
          <option value="work">Work trips only</option>
        </select>
      </label>
      <p className="muted small">
        From and To are street addresses; the names of your saved places go to Notes. For a trip without its addresses, the start and end
        of its way are sent once to find them, and the addresses are kept with the trip on this device.
      </p>
      <div className="history-export-actions">
        <button type="button" className="link" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="history-open"
          disabled={busy || finding !== null}
          onClick={() => {
            const csv = tripsCsv(records, { period, workOnly, nowMs: Date.now(), savedNames: new Set(saved.map((e) => e.name)) });
            if (!csv) {
              setNote(workOnly ? "No work trips in this period." : "No trips in this period.");
              return;
            }
            setBusy(true);
            setNote(null);
            void shareOrDownload(csv)
              .then((how) => {
                if (how !== "cancelled") setNote(`${csv.trips} ${csv.trips === 1 ? "trip" : "trips"} in ${csv.name}.`);
              })
              .catch(() => setNote("Couldn't export the file. Please try again."))
              .finally(() => setBusy(false));
          }}
        >
          {finding ? `Finding addresses… ${finding.done}/${finding.of}` : "Export"}
        </button>
      </div>
      {note && (
        <p className="muted small" role="status">
          {note}
        </p>
      )}
    </section>
  );
}

/** One trip on its own: the map of the way taken, then its numbers, whether it was for work, and Delete. */
function TripDetail({
  trip,
  onBack,
  onDelete,
  onWork,
}: {
  trip: TripRecord;
  onBack: () => void;
  onDelete: () => void;
  onWork: (work: boolean) => void;
}) {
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
          <b>{formatMinutes(movingMin(trip))}</b>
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
      <label className="history-work">
        <span>
          <b>Work trip</b>
          <span className="muted small">For the CSV export: export work trips only.</span>
        </span>
        <input type="checkbox" role="switch" checked={trip.work === true} onChange={(e) => onWork(e.target.checked)} />
      </label>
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
 * newest first. Kept only in this browser (lib/history.ts): from 5 trips, a line to save a backup.
 */
export function HistorySheet({ settings, onChange, onClose }: { settings: Settings; onChange: (next: Settings) => void; onClose: () => void }) {
  const [records, setRecords] = useState<TripRecord[]>(() => loadHistory());
  const [open, setOpen] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ id: string; what: Asking } | null>(null);
  const [exporting, setExporting] = useState(false);
  const now = Date.now();

  // What could be written: when storage is full, the oldest traces have gone.
  function update(next: TripRecord[]) {
    // Deleted by the rider, for sync: gone from the other phones too. Not those storage drops when full.
    addTombstones(localStorage, removedTrips(records, next), Date.now());
    setRecords(storeHistory(next));
    appSync()?.changedHere();
  }

  const opened = records.find((r) => r.id === open);

  return (
    <Sheet label="History" onClose={onClose}>
      <div className="sheet-body">
        {opened ? (
          <TripDetail
            trip={opened}
            onBack={() => setOpen(null)}
            onDelete={() => {
              setOpen(null);
              update(records.filter((r) => r.id !== opened.id));
            }}
            onWork={(work) => update(markWork(records, opened.id, work))}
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
            <BackupReminder settings={settings} trips={records.length} onChange={onChange} />
            <div className="history-totals-row">
              <TotalsCard title="This week" totals={totalsSince(records, weekStart(now))} />
              <TotalsCard title="This month" totals={totalsSince(records, monthStart(now))} />
            </div>
            {records.length > 0 &&
              (exporting ? (
                <ExportPanel
                  records={records}
                  onWork={(ids, work) => update(markWorkAll(records, ids, work))}
                  onAddresses={(found) => {
                    setRecords((current) => storeHistory(withAddresses(current, found)));
                    appSync()?.changedHere();
                  }}
                  onClose={() => setExporting(false)}
                />
              ) : (
                <button type="button" className="history-open history-export-open" onClick={() => setExporting(true)}>
                  Export CSV
                </button>
              ))}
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
                            {formatKm(trip.bikeM + trip.transitM)} · {formatMinutes(movingMin(trip))}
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
              Kept only on this device, with the way each trip took, and never sent anywhere, except a trip&apos;s start and end, once, to find
              their street addresses for the CSV. An exported file is made here, and goes only where you send it. Tap a trip for its map;
              swipe it left to delete it.
            </p>
          </>
        )}
      </div>
    </Sheet>
  );
}
