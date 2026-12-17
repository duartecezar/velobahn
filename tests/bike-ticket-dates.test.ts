// The bike ticket's dates (owner, 2026-12-03): the monthly VBB bike ticket doesn't renew by itself.
// Valid from and to, in Berlin's calendar; a reminder before the end and after it; an ended ticket
// counts as none; a calendar file made on the phone. Dates and times made up.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addDays,
  berlinDate,
  ticketEndFrom,
  dayText,
  endedText,
  endsOnText,
  renewedFromToday,
  ticketIcs,
  ticketNote,
  ticketOnRoute,
  ticketStatus,
  validUntilText,
  withTicketDates,
  withoutTicket,
} from "../lib/bike-ticket";
import type { Itinerary } from "../lib/contract";
import { DEFAULT_SETTINGS, parseSettings, type Settings } from "../lib/settings";

/** A moment in Berlin's own time. */
const berlin = (local: string, offset = "+01:00") => Date.parse(`${local}${offset}`);
const ab = (from: string, to: string): Settings => ({ ...DEFAULT_SETTINGS, ticket: "AB", ticketFrom: from, ticketTo: to });

test("Berlin's calendar date, whatever the phone's time zone; days added across month ends and clock changes", () => {
  // 23:30 UTC on a summer evening is already the next day in Berlin; 00:30 Berlin in winter is the same day.
  assert.equal(berlinDate(Date.parse("2026-07-14T22:30:00Z")), "2026-07-15");
  assert.equal(berlinDate(berlin("2026-12-16T00:30:00")), "2026-12-16");
  assert.equal(berlinDate(berlin("2026-12-31T23:59:00")), "2026-12-31");
  // The nights the clocks change (29 March and 25 October 2026).
  assert.equal(berlinDate(Date.parse("2026-03-29T00:30:00Z")), "2026-03-29");
  assert.equal(berlinDate(Date.parse("2026-10-24T22:30:00Z")), "2026-10-25");
  assert.equal(addDays("2026-03-15", 30), "2026-04-14");
  assert.equal(addDays("2026-10-10", 30), "2026-11-09");
  assert.equal(addDays("2026-12-16", 30), "2027-01-15");
  assert.equal(addDays("2027-01-31", 30), "2027-03-02");
  assert.equal(addDays("2028-01-31", 30), "2028-03-01", "a leap year");
  assert.equal(dayText("2027-01-02"), "Sat 2 Jan");
  assert.equal(dayText("2026-12-16"), "Wed 16 Dec");
});

test("a monthly ticket runs to the day before the same date next month, clamped to the month's end", () => {
  // BVG and VBB: valid from 0:00 on its first day to 24:00 on its last, for a whole month from any day.
  assert.equal(ticketEndFrom("2026-12-16"), "2027-01-15");
  assert.equal(ticketEndFrom("2027-02-01"), "2027-02-28");
  assert.equal(ticketEndFrom("2028-02-01"), "2028-02-29", "a leap year");
  assert.equal(ticketEndFrom("2027-01-31"), "2027-02-27");
  assert.equal(ticketEndFrom("2028-01-31"), "2028-02-28", "a leap year");
  assert.equal(ticketEndFrom("2026-12-30"), "2027-01-29");
  assert.equal(ticketEndFrom("2026-03-31"), "2026-04-29");
  // "Yes, from today" and a new start in Settings follow the same rule.
  const s = { ...DEFAULT_SETTINGS, ticket: "AB" as const };
  assert.deepEqual(renewedFromToday(s, berlin("2027-01-31T08:00:00")), { ...s, ticketFrom: "2027-01-31", ticketTo: "2027-02-27" });
  assert.deepEqual(withTicketDates(s, { from: "2028-02-01" }, 0), { ...s, ticketFrom: "2028-02-01", ticketTo: "2028-02-29" });
  // Day one shows the whole month; the last day, 1 day left.
  assert.equal(validUntilText("2027-02-27", berlin("2027-01-31T09:00:00")), "Valid until Sat 27 Feb · 28 days left");
});

test("settings: the dates are optional and kept only when they make sense; old settings load as before", () => {
  // Stored before the dates: exactly as before.
  const old = { bike: "normal", speedKmh: 15, avoid: ["tram"], ticket: "ABC", elevators: "any" };
  assert.deepEqual(parseSettings(old), { bike: "normal", speedKmh: 15, avoid: ["tram"], ticket: "ABC", elevators: "any" });
  assert.deepEqual(parseSettings({ ...old, ticketFrom: "2026-12-16", ticketTo: "2027-01-15" }), {
    ...parseSettings(old),
    ticketFrom: "2026-12-16",
    ticketTo: "2027-01-15",
  });
  // Garbage, half a pair, the end before the start, an impossible date, no ticket: no dates.
  for (const dates of [
    { ticketFrom: 5, ticketTo: "2027-01-15" },
    { ticketFrom: "2026-12-16" },
    { ticketFrom: "2026-12-16", ticketTo: "2026-12-15" },
    { ticketFrom: "2026-02-30", ticketTo: "2026-03-30" },
    { ticketFrom: "16.12.2026", ticketTo: "15.01.2027" },
    { ticketFrom: "2026-12-16T00:00", ticketTo: "2027-01-15" },
  ]) {
    assert.deepEqual(parseSettings({ ...old, ...dates }), parseSettings(old), JSON.stringify(dates));
  }
  assert.deepEqual(parseSettings({ ...old, ticket: "none", ticketFrom: "2026-12-16", ticketTo: "2027-01-15" }), { ...parseSettings(old), ticket: "none" });
  // Setting them: the end follows a new start 30 days on, unless already later; clearing either clears both.
  const s = { ...DEFAULT_SETTINGS, ticket: "AB" as const };
  assert.deepEqual(withTicketDates(s, { from: "2026-12-16" }, berlin("2026-12-16T10:00:00")), { ...s, ticketFrom: "2026-12-16", ticketTo: "2027-01-15" });
  assert.deepEqual(withTicketDates(s, { to: "2027-01-10" }, berlin("2026-12-16T10:00:00")), { ...s, ticketFrom: "2026-12-16", ticketTo: "2027-01-10" });
  assert.deepEqual(withTicketDates(ab("2026-12-01", "2026-12-31"), { from: "2026-12-03" }, 0), ab("2026-12-03", "2026-12-31"));
  assert.deepEqual(withTicketDates(ab("2026-12-01", "2026-12-31"), { from: "2027-01-05" }, 0), ab("2027-01-05", "2027-02-04"));
  assert.deepEqual(withTicketDates(ab("2026-12-01", "2026-12-31"), { to: "2026-11-20" }, 0), ab("2026-12-01", "2026-12-31"), "never before the start");
  assert.deepEqual(withTicketDates(ab("2026-12-01", "2026-12-31"), { to: "" }, 0), s);
  // No ticket any more: no dates.
  assert.deepEqual(withoutTicket(ab("2026-12-01", "2026-12-31")), { ...DEFAULT_SETTINGS, ticket: "none" });
});

test("the reminder: nothing without dates; valid; from 3 days before the end; ended", () => {
  const s = ab("2026-12-03", "2027-01-02");
  const at = (day: string) => ticketStatus(s, berlin(`${day}T12:00:00`));
  assert.deepEqual(ticketStatus({ ...DEFAULT_SETTINGS, ticket: "AB" }, 0), { kind: "none" });
  assert.deepEqual(ticketStatus(DEFAULT_SETTINGS, 0), { kind: "none" });
  assert.deepEqual(at("2026-12-21"), { kind: "valid", to: "2027-01-02", daysLeft: 13 });
  assert.equal(at("2026-12-29").kind, "valid");
  assert.equal(at("2026-12-30").kind, "ending", "3 days before the end");
  assert.deepEqual(at("2027-01-02"), { kind: "ending", to: "2027-01-02", daysLeft: 1 });
  // Late on the last day, in Berlin: still valid; just after midnight: ended.
  assert.equal(ticketStatus(s, berlin("2027-01-02T23:59:00")).kind, "ending");
  assert.deepEqual(ticketStatus(s, berlin("2027-01-03T00:01:00")), { kind: "ended", to: "2027-01-02" });
  assert.equal(validUntilText("2027-01-02", berlin("2026-12-21T09:00:00")), "Valid until Sat 2 Jan · 13 days left");
  assert.equal(validUntilText("2027-01-02", berlin("2027-01-02T09:00:00")), "Valid until Sat 2 Jan · 1 day left");
  assert.equal(endsOnText("2027-01-02"), "Your bike ticket ends on Sat 2 Jan");
  assert.equal(endedText("2027-01-02"), "Your bike ticket ended on Sat 2 Jan. Bought a new one?");
  // "Yes, from today": 30 days from today, in Berlin.
  assert.deepEqual(renewedFromToday(s, berlin("2027-01-04T08:00:00")), ab("2027-01-04", "2027-02-03"));
});

const trainAt = (startTime: string): Pick<Itinerary, "legs" | "fareZone" | "startTime"> => ({
  startTime,
  fareZone: "AB",
  legs: [{ mode: "TRANSIT" } as Itinerary["legs"][number]],
});

test("on a route: an ended ticket counts as none; a trip after the end says so", () => {
  const s = ab("2026-12-03", "2027-01-02");
  // Today, valid: the ticket as set; ended: none.
  assert.equal(ticketOnRoute(s, berlin("2027-01-02T20:00:00")), "AB");
  assert.equal(ticketOnRoute(s, berlin("2027-01-03T08:00:00")), "none");
  assert.equal(ticketOnRoute({ ...DEFAULT_SETTINGS, ticket: "ABC" }, 0), "ABC", "without dates, as before");
  // A trip planned for after the end, while the ticket is still valid today.
  assert.deepEqual(ticketNote(trainAt("2027-01-03T07:30:00Z"), "AB", "2027-01-02"), {
    text: "🎫 Your bike ticket ends before this trip (Sat 2 Jan)",
    none: false,
  });
  // On its last day, in Berlin, even late: fine. 23:30 Berlin is 22:30 UTC.
  assert.equal(ticketNote(trainAt("2027-01-02T22:30:00Z"), "AB", "2027-01-02"), null);
  // Without dates, or with no ticket: as before.
  assert.equal(ticketNote(trainAt("2027-01-03T07:30:00Z"), "AB"), null);
  assert.equal(ticketNote(trainAt("2027-01-03T07:30:00Z"), "none", "2027-01-02")?.text, "🎫 Bike ticket required (zone AB)");
});

test("the calendar file: an all-day event on the last day, an alarm the day before", () => {
  const ics = ticketIcs("2027-01-02", Date.parse("2026-12-16T19:30:00Z"));
  const lines = ics.split("\r\n");
  assert.ok(ics.endsWith("\r\n"), "lines end in CRLF");
  assert.equal(lines[0], "BEGIN:VCALENDAR");
  for (const line of [
    "VERSION:2.0",
    "BEGIN:VEVENT",
    "UID:bike-ticket-20270102@velobahn.app",
    "DTSTAMP:20261216T193000Z",
    "DTSTART;VALUE=DATE:20270102",
    "DTEND;VALUE=DATE:20270103",
    "SUMMARY:Your bike ticket ends on Sat 2 Jan",
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    "TRIGGER:-PT15H",
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ]) {
    assert.ok(lines.includes(line), line);
  }
  assert.ok(lines.every((l) => l.length <= 75), "no line over 75 octets");
});
