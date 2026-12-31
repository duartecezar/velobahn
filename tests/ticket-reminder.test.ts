// The bike ticket's reminder in the planner (owner, 2026-12-03): from 3 days before the end, then
// after it, with "Yes, from today" and "Not now". Dates made up.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_SETTINGS, type Settings } from "../lib/settings";
import { componentHarness } from "./component-harness";

const berlin = (local: string) => Date.parse(`${local}+01:00`);
const ticket: Settings = { ...DEFAULT_SETTINGS, ticket: "AB", ticketFrom: "2026-12-03", ticketTo: "2027-01-02" };

/** The text a rendered tree shows. */
function textOf(node: any): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return textOf(node.props?.children);
}

function reminder(settings: Settings, nowMs: number) {
  const changed: Settings[] = [];
  const host = componentHarness("TicketReminder", "TicketReminder");
  const props = { settings, nowMs, onChange: (s: Settings) => changed.push(s) };
  return { host, changed, text: () => textOf(host.render(props)), render: () => host.render(props) };
}

test("nothing without dates, nor while the ticket has more than 3 days left", () => {
  assert.equal(reminder({ ...DEFAULT_SETTINGS, ticket: "AB" }, berlin("2027-01-01T09:00:00")).render(), null);
  assert.equal(reminder(ticket, berlin("2026-12-29T09:00:00")).render(), null);
});

test("3 days before the end: the date it ends, and a close button", () => {
  const r = reminder(ticket, berlin("2026-12-30T09:00:00"));
  assert.equal(r.text(), "Your bike ticket ends on Sat 2 Jan×");
  r.host.button("Close ticket reminder").onClick();
  assert.equal(r.render(), null);
});

test("after the end: bought a new one, from today; not now, no ticket", () => {
  const r = reminder(ticket, berlin("2027-01-04T08:00:00"));
  assert.match(r.text(), /^Your bike ticket ended on Sat 2 Jan\. Bought a new one\?/);
  r.host.button("Yes, from today").onClick();
  assert.deepEqual(r.changed.pop(), { ...ticket, ticketFrom: "2027-01-04", ticketTo: "2027-02-03" });
  r.host.button("Not now").onClick();
  assert.deepEqual(r.changed.pop(), { ...DEFAULT_SETTINGS, ticket: "none" });
  // Closed: nothing changes, and it goes away.
  r.host.button("Close ticket reminder").onClick();
  assert.equal(r.changed.length, 0);
  assert.equal(r.render(), null);
});
