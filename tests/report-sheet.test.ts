// "Report a problem" on the phone (v0.8.0; v0.9.0, D4 and D5): "Attach this search" is off each time,
// with the two names and the routes it adds said before ticking; the search goes only when ticked;
// what is kept is said in both cases. While sending nothing can change and Cancel says Close; a
// failure gives everything back; a sent report says so once, with focus on Done.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { REPORT_ATTACH_LABEL, REPORT_ERRORS, REPORT_HELP, REPORT_PRIVACY, REPORT_SENT, type ReportBody, type ReportSearch } from "../lib/report";
import { APP_VERSION } from "../lib/version";
import { componentHarness } from "./component-harness";

const route = { profiles: ["fastest"], startTime: "2027-01-12T07:00:00Z", endTime: "2027-01-12T07:30:00Z", legs: [{ mode: "SUBURBAN", line: "S41", from: "S Westend", to: "S+U Gesundbrunnen", durationSec: 1080 }] };
const SEARCH: ReportSearch = { from: "S Westend", to: "Mauerpark", routes: [route] };
const EIGHT: ReportSearch = { ...SEARCH, routes: Array.from({ length: 8 }, () => route) };

type Answer = "limited" | "failed" | null;

/** The sheet, with a server whose answers the test gives one by one (a delayed mock). */
function sheet(t: TestContext, search: ReportSearch | null, o: { online?: boolean } = {}) {
  const sent: ReportBody[] = [];
  const answers: ((a: Answer) => void)[] = [];
  const old = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { onLine: o.online ?? true } });
  t.after(() => (old ? Object.defineProperty(globalThis, "navigator", old) : Reflect.deleteProperty(globalThis, "navigator")));
  const host = componentHarness("ReportSheet", "ReportSheet", {
    "./Sheet": { Sheet: "Sheet" },
    "@/lib/api-client": { sendReport: (body: ReportBody) => (sent.push(body), new Promise<Answer>((resolve) => answers.push(resolve))) },
  });
  const props = { search, onClose() {} };
  let tree = host.render(props);
  const all = (match: (n: any) => boolean) => {
    const found: any[] = [];
    const walk = (n: any): void => {
      if (!n || typeof n !== "object") return;
      if (Array.isArray(n)) return n.forEach(walk);
      if (match(n)) found.push(n);
      walk(n.props?.children);
    };
    walk(tree);
    return found;
  };
  const text = () => {
    const out: string[] = [];
    const walk = (n: any): void => {
      if (n == null || typeof n === "boolean") return;
      if (typeof n !== "object") return void out.push(String(n));
      if (Array.isArray(n)) return n.forEach(walk);
      walk(n.props?.children);
    };
    walk(tree);
    return out.join(" ");
  };
  const render = () => (tree = host.render(props));
  const type = (value: string) => (host.find("textarea").onChange({ target: { value } }), render());
  const tick = (checked: boolean) => (host.find("input").onChange({ target: { checked } }), render());
  /** Taps Send: the request starts, and its answer waits for `answer`. */
  const send = () => {
    const done = host.find("form").onSubmit({ preventDefault() {} });
    render();
    return done as Promise<void>;
  };
  const answer = async (a: Answer, pending: Promise<void>) => {
    answers.shift()!(a);
    await pending;
    render();
  };
  const head = () => all((n) => n.type === "button" && n.props["data-autofocus"] !== undefined)[0].props;
  const status = () => all((n) => n.props?.role === "status");
  const alerts = () => all((n) => n.props?.role === "alert");
  const byId = (id: string) => all((n) => n.props?.id === id)[0]?.props.children;
  return { host, sent, text, type, tick, send, answer, head, status, alerts, byId, render };
}

test("D4: before a search, no word about attaching; what is kept and the help are there", (t) => {
  const s = sheet(t, null);
  assert.ok(!s.host.find("input"));
  assert.doesNotMatch(s.text(), /Attach|attach|Includes|→|tick/);
  assert.ok(s.text().includes(REPORT_PRIVACY));
  assert.ok(s.text().includes(REPORT_HELP));
  assert.ok(s.text().includes("0 / 1000"));
});

test("D4: the text's help and count describe the field; the count follows its actual length; no announcement per character", (t) => {
  const s = sheet(t, null);
  const area = s.host.find("textarea");
  assert.equal(area.maxLength, 1000);
  assert.equal(area.rows, 6);
  assert.deepEqual(area["aria-describedby"].split(" ").map(s.byId), [REPORT_HELP, "0 / 1000"]);
  s.type("  The S41 card shows no platform.  ");
  assert.equal(s.byId("report-count"), "35 / 1000", "spaces count: the field's own length");
  assert.equal(s.status()[0].props.children, "", "typing says nothing");
  assert.equal(s.alerts().length, 0);
});

test("D4: with results, the unticked box says the two names and the number of routes before ticking, and describes the checkbox", (t) => {
  const s = sheet(t, EIGHT);
  const box = s.host.find("input");
  assert.equal(box.type, "checkbox");
  assert.equal(box.checked, false);
  assert.ok(s.text().includes(REPORT_ATTACH_LABEL));
  assert.deepEqual(box["aria-describedby"].split(" ").map(s.byId), ["S Westend → Mauerpark", "Includes these place names and 8 routes with times and leg details."]);
  assert.ok(s.text().includes(REPORT_PRIVACY));
});

test("unticked, the report has no search; ticked, it carries the search as shown; a new sheet starts unticked", async (t) => {
  const s = sheet(t, SEARCH);
  assert.equal(s.host.button("Send").disabled, true, "nothing to send yet");
  s.type("   ");
  assert.equal(s.host.button("Send").disabled, true, "whitespace only");
  s.type("  The S41 card shows no platform.  ");
  assert.equal(s.host.button("Send").disabled, false);
  await s.answer(null, s.send());
  assert.deepEqual(s.sent, [{ text: "The S41 card shows no platform.", version: APP_VERSION }]);

  const ticked = sheet(t, SEARCH);
  ticked.type("Wrong times.");
  ticked.tick(true);
  await ticked.answer(null, ticked.send());
  assert.deepEqual(ticked.sent, [{ text: "Wrong times.", version: APP_VERSION, search: SEARCH }]);
  assert.equal(sheet(t, SEARCH).host.find("input").checked, false, "reopened: off again");
});

test("D5: opens on Cancel, the keyboard waits; while sending nothing changes, Cancel says Close, and one tap sends once", async (t) => {
  const s = sheet(t, SEARCH);
  assert.equal(s.head().children, "Cancel");
  assert.equal(s.host.find("textarea").autoFocus, undefined, "the field isn't focused for the rider");
  s.type("Wrong times.");
  s.tick(true);
  const pending = s.send();
  assert.equal(s.head().children, "Close");
  assert.equal(s.host.find("textarea").readOnly, true);
  assert.equal(s.host.find("input").disabled, true);
  assert.equal(s.host.button("Sending…").disabled, true);
  assert.equal(s.status()[0].props.children, "Sending…");
  void s.host.find("form").onSubmit({ preventDefault() {} });
  assert.equal(s.sent.length, 1, "no second report while the first is on its way");
  await s.answer(null, pending);
  assert.equal(s.sent.length, 1);
});

test("D5: a failure gives the text and the choice back, with one alert; offline says so; the day's limit too; then a retry is sent", async (t) => {
  for (const [answer, online, words] of [
    ["failed", true, REPORT_ERRORS.failed],
    ["failed", false, REPORT_ERRORS.offline],
    ["limited", true, REPORT_ERRORS.limited],
  ] as const) {
    const s = sheet(t, SEARCH, { online });
    s.type("Wrong times.");
    s.tick(true);
    await s.answer(answer, s.send());
    assert.deepEqual(s.alerts().map((a) => a.props.children), [words], `${answer} online=${online}`);
    assert.equal(s.host.find("textarea").value, "Wrong times.");
    assert.equal(s.host.find("textarea").readOnly, false);
    assert.equal(s.host.find("input").checked, true, "the choice kept");
    assert.equal(s.host.find("input").disabled, false);
    assert.equal(s.head().children, "Cancel");
    assert.equal(s.host.button("Send").disabled, false);
    await s.answer(null, s.send());
    assert.equal(s.sent.length, 2, "the retry is sent");
    assert.equal(s.alerts().length, 0);
  }
});

test("D5: sent, the thanks stay in the one status that was there from the start; focus moves to Done; it doesn't close by itself", async (t) => {
  const s = sheet(t, null);
  const status = s.status();
  assert.equal(status.length, 1, "one status region, there before anything happens");
  let focused = 0;
  const head = s.head();
  head.ref.current = { focus: () => void focused++ };
  s.type("x");
  await s.answer(null, s.send());
  assert.equal(s.head().children, "Done");
  assert.equal(focused, 1, "focus on Done once the form is gone");
  assert.ok(!s.host.find("textarea"));
  assert.deepEqual(s.status().map((n) => n.props.children), [REPORT_SENT], "said once, in the same region");
  assert.ok(!s.text().includes("Sending…"));
  s.render();
  assert.equal(focused, 1, "not moved again");
  assert.equal(REPORT_ERRORS.limited, "Too many reports today. Try again tomorrow.");
});

// Review of v0.9.0, finding 5: sending never drops keyboard focus to the page.
function focusable(t: TestContext) {
  const doc = { activeElement: null as unknown, body: { name: "body" } };
  doc.activeElement = doc.body;
  const saved = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: doc });
  t.after(() => (saved ? Object.defineProperty(globalThis, "document", saved) : Reflect.deleteProperty(globalThis, "document")));
  const element = (name: string) => {
    const el = { name, focus: () => void (doc.activeElement = el) };
    return el;
  };
  return { doc, element };
}

function wire(s: ReturnType<typeof sheet>, f: ReturnType<typeof focusable>) {
  const close = f.element("close");
  const send = f.element("send");
  s.head().ref.current = close;
  s.host.button("Send").ref.current = send;
  return { close, send };
}

for (const [answer, online] of [["failed", false], ["failed", true], ["limited", true]] as const) {
  test(`review 5: Send focused: sending moves focus to Close, and the failure (${answer}${online ? "" : ", offline"}) gives it back to Send for Enter`, async (t) => {
    const f = focusable(t);
    const s = sheet(t, SEARCH, { online });
    const { close, send } = wire(s, f);
    s.type("Wrong times.");
    send.focus();
    const pending = s.send();
    assert.equal(f.doc.activeElement, close, "not dropped to the page while Send is disabled");
    await s.answer(answer, pending);
    assert.equal(f.doc.activeElement, send);
    assert.equal(s.alerts().length, 1);
    assert.equal(s.host.find("textarea").value, "Wrong times.");
  });
}

test("review 5: focus fallen to the page during the request comes back to Send on failure", async (t) => {
  const f = focusable(t);
  const s = sheet(t, SEARCH);
  const { send } = wire(s, f);
  s.type("x");
  send.focus();
  const pending = s.send();
  f.doc.activeElement = f.doc.body;
  await s.answer("failed", pending);
  assert.equal(f.doc.activeElement, send);
});

test("review 5: focus put elsewhere in the form on purpose stays there after a failure", async (t) => {
  const f = focusable(t);
  const s = sheet(t, SEARCH);
  const { send } = wire(s, f);
  s.type("x");
  send.focus();
  const pending = s.send();
  const box = f.element("checkbox");
  box.focus();
  await s.answer("failed", pending);
  assert.equal(f.doc.activeElement, box);
});

test("review 5: success still moves focus to Done", async (t) => {
  const f = focusable(t);
  const s = sheet(t, null);
  const { close, send } = wire(s, f);
  s.type("x");
  send.focus();
  await s.answer(null, s.send());
  assert.equal(f.doc.activeElement, close, "the same header button, now Done");
  assert.equal(s.head().children, "Done");
});

test("review 7: the checkbox is named by 'Attach this search' alone, and described by the places and routes", (t) => {
  const s = sheet(t, EIGHT);
  const box = s.host.find("input");
  assert.equal(s.byId(box["aria-labelledby"]), REPORT_ATTACH_LABEL);
  assert.equal(box["aria-describedby"], "report-places report-includes");
});
