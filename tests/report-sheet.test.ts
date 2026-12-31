// "Report a problem" on the phone (v0.8.0): "Attach this search" is off each time; the search goes
// only when ticked; the words under the box; the day's limit and a failure said plainly.
import assert from "node:assert/strict";
import { test } from "node:test";
import { REPORT_ATTACH_LABEL, REPORT_ERRORS, REPORT_PRIVACY, REPORT_SENT, type ReportBody, type ReportSearch } from "../lib/report";
import { APP_VERSION } from "../lib/version";
import { componentHarness } from "./component-harness";

const SEARCH: ReportSearch = {
  from: "S Westend",
  to: "Mauerpark",
  routes: [{ profiles: ["fastest"], startTime: "2027-01-12T07:00:00Z", endTime: "2027-01-12T07:30:00Z", legs: [{ mode: "SUBURBAN", line: "S41", from: "S Westend", to: "S+U Gesundbrunnen", durationSec: 1080 }] }],
};

function sheet(search: ReportSearch | null, answer: "limited" | "failed" | null = null) {
  const sent: ReportBody[] = [];
  const host = componentHarness("ReportSheet", "ReportSheet", {
    "./Sheet": { Sheet: "Sheet" },
    "@/lib/api-client": { sendReport: async (body: ReportBody) => (sent.push(body), answer) },
  });
  const props = { search, onClose() {} };
  host.render(props);
  const text = () => {
    const all: string[] = [];
    const walk = (n: any): void => {
      if (n == null || typeof n === "boolean") return;
      if (typeof n !== "object") return void all.push(String(n));
      if (Array.isArray(n)) return n.forEach(walk);
      walk(n.props?.children);
    };
    walk(host.render(props));
    return all.join(" ");
  };
  const type = (value: string) => (host.find("textarea").onChange({ target: { value } }), host.render(props));
  const submit = async () => {
    await host.find("form").onSubmit({ preventDefault() {} });
    host.render(props);
  };
  return { host, props, sent, text, type, submit };
}

test("the box to attach the search is off when the sheet opens; sent without it, the report has no search", async () => {
  const s = sheet(SEARCH);
  const box = s.host.find("input");
  assert.equal(box.type, "checkbox");
  assert.equal(box.checked, false);
  assert.match(s.text(), new RegExp(REPORT_ATTACH_LABEL.replace(/[()]/g, "\\$&")));
  assert.match(s.text(), /Stored in Frankfurt \(EU\) for 180 days/);
  assert.ok(s.text().includes(REPORT_PRIVACY));
  assert.equal(s.host.button("Send").disabled, true, "nothing to send yet");
  s.type("  The S41 card shows no platform.  ");
  assert.equal(s.host.button("Send").disabled, false);
  await s.submit();
  assert.deepEqual(s.sent, [{ text: "The S41 card shows no platform.", version: APP_VERSION }]);
  assert.match(s.text(), new RegExp(REPORT_SENT.replace(".", "\\.")));
});

test("ticked, the report carries the search as shown", async () => {
  const s = sheet(SEARCH);
  s.type("Wrong times.");
  s.host.find("input").onChange({ target: { checked: true } });
  s.host.render(s.props);
  await s.submit();
  assert.deepEqual(s.sent, [{ text: "Wrong times.", version: APP_VERSION, search: SEARCH }]);
});

test("without a search on the screen there is no box to tick", () => {
  const s = sheet(null);
  assert.ok(!s.host.find("input"));
  assert.doesNotMatch(s.text(), /Attach this search/);
});

test("the day's limit and a failure are said, and the text stays to try again", async () => {
  for (const answer of ["limited", "failed"] as const) {
    const s = sheet(null, answer);
    s.type("x");
    await s.submit();
    assert.ok(s.text().includes(REPORT_ERRORS[answer]), answer);
    assert.equal(s.host.find("textarea").value, "x");
  }
  assert.equal(REPORT_ERRORS.limited, "Too many reports today. Try again tomorrow.");
});
