import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiRequestError, bikeRoute, elevatorStatus, geocode, importList, stationDepartures } from "../lib/api-client";

test("cancelled station and bike requests do not start a fetch", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response("{}"));
  const controller = new AbortController();
  controller.abort();
  const at = { lat: 52.5, lon: 13.4 };
  assert.equal(await stationDepartures(at, controller.signal), null);
  assert.equal(await bikeRoute(at, at, controller.signal), null);
  assert.equal(fetch.mock.callCount(), 0);
});

test("GET and list import retain API errors, network errors and cancellation", async (t) => {
  const controller = new AbortController();
  const requests = [
    () => geocode({ q: "Alexanderplatz" }, controller.signal),
    () => importList("https://maps.app.goo.gl/example", controller.signal),
  ];
  for (const request of requests) {
    t.mock.method(globalThis, "fetch", async () => Response.json(
      { error: { code: "rate_limited", message: "Try tomorrow" } }, { status: 429 },
    ));
    await assert.rejects(request, { code: "rate_limited", message: "Try tomorrow" });
    t.mock.method(globalThis, "fetch", async () => new Response("gateway", { status: 502 }));
    await assert.rejects(request, { code: "internal", message: "Request failed (502)" });
    t.mock.method(globalThis, "fetch", async () => { throw new TypeError("offline"); });
    await assert.rejects(request, (error: unknown) => error instanceof ApiRequestError && error.code === "network");
    const aborted = new DOMException("Cancelled", "AbortError");
    t.mock.method(globalThis, "fetch", async () => { throw aborted; });
    await assert.rejects(request, (error: unknown) => error === aborted);
  }
});

test("station and bike requests abort in flight and keep their deadlines: 8 s, and 30 s for a way round (BUG-075)", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let signal: AbortSignal | null | undefined;
  t.mock.method(globalThis, "fetch", (_url: string, init: RequestInit) => {
    signal = init.signal;
    return new Promise<Response>((_resolve, reject) => {
      signal!.addEventListener("abort", () => reject(new DOMException("Cancelled", "AbortError")), { once: true });
    });
  });
  const at = { lat: 52.5, lon: 13.4 };
  for (const [request, deadlineMs] of [
    [(parent: AbortSignal) => stationDepartures(at, parent), 8000],
    [(parent: AbortSignal) => bikeRoute(at, at, parent), 30_000],
  ] as const) {
    const controller = new AbortController();
    const cancelled = request(controller.signal);
    controller.abort();
    assert.equal(signal?.aborted, true);
    assert.equal(await cancelled, null);
    const timed = request(new AbortController().signal);
    t.mock.timers.tick(deadlineMs - 1);
    assert.equal(signal?.aborted, false);
    t.mock.timers.tick(1);
    assert.equal(signal?.aborted, true);
    assert.equal(await timed, null);
  }
});

test("cancelling while a response body is being read stays a cancellation", async (t) => {
  const aborted = new DOMException("Cancelled", "AbortError");
  t.mock.method(globalThis, "fetch", async () => {
    const response = new Response(null);
    t.mock.method(response, "json", async () => { throw aborted; });
    return response;
  });
  await assert.rejects(() => geocode({ q: "Alexanderplatz" }), (error: unknown) => error === aborted);
  await assert.rejects(() => importList("https://maps.app.goo.gl/example"), (error: unknown) => error === aborted);
});

test("a trip's elevator check: the stations when FaSta answered; nothing otherwise, never an error", async (t) => {
  const legs = [{ mode: "TRANSIT" as const, transitMode: "SUBURBAN", from: { name: "S Musterhausen", lat: 52.5, lon: 13.1 }, to: { name: "S Feldhalt", lat: 52.5, lon: 13.2 } }];
  const out = { kind: "alight", station: "S Feldhalt", lat: 52.5, lon: 13.2, access: "stairs", outOfService: [{ lat: 52.5, lon: 13.2 }] };
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ live: true, stations: [out, { kind: "alight", station: 3 }] }));
  assert.deepEqual(await elevatorStatus(legs), [out]);
  const [url, init] = fetch.mock.calls[0].arguments as [string, RequestInit];
  assert.deepEqual([url, init.method, JSON.parse(init.body as string)], ["/api/elevator-status", "POST", { legs }]);
  for (const answer of [
    async () => Response.json({ live: false, stations: [] }),
    async () => new Response("gateway", { status: 502 }),
    async () => { throw new TypeError("offline"); },
  ]) {
    t.mock.method(globalThis, "fetch", answer);
    assert.equal(await elevatorStatus(legs), null);
  }
  assert.equal(await elevatorStatus([]), null);
});


test("elevator checks forward cancellation, including an already cancelled caller", async (t) => {
  const legs = [{ mode: "TRANSIT" as const, from: { name: "Musterhausen", lat: 52.5, lon: 13.1 }, to: { name: "Feldhalt", lat: 52.5, lon: 13.2 } }];
  for (const already of [false, true]) {
    let requestSignal: AbortSignal | undefined;
    t.mock.method(globalThis, "fetch", (_url: unknown, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
      requestSignal = init.signal as AbortSignal;
      const abort = () => reject(new DOMException("Cancelled", "AbortError"));
      if (requestSignal.aborted) abort();
      else requestSignal.addEventListener("abort", abort, { once: true });
    }));
    const controller = new AbortController();
    if (already) controller.abort();
    const pending = elevatorStatus(legs, controller.signal);
    controller.abort();
    assert.equal(requestSignal?.aborted, true);
    assert.equal(await pending, null);
  }
});
