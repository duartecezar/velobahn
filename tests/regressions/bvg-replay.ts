// A recorded BVG departure board (v6.bvg.transport.rest, remarks=true, between public stations,
// tests/regressions/fixtures/bvg-board-*.json.gz) answered to our server's trainStatus(), as the
// trip's checks ask it: the stop lookup answers with the board's station, the board with the recording.
import "../server-loader.mjs";
import type { TestContext } from "node:test";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import type { TrainCheck } from "../../lib/train-status";

const { trainStatus } = await import("../../lib/server/bvg");

export interface BoardQuery {
  station: string;
  line: string;
  /** The planned departure, as Transitous gives it. */
  time: string;
  headsign?: string;
  product: string;
}

/** Our check of one train against the recorded board, and the BVG requests it made. */
export async function checkOnBoard(t: TestContext, fixture: string, q: BoardQuery): Promise<{ check: TrainCheck; urls: URL[] }> {
  const board = gunzipSync(readFileSync(new URL(`./fixtures/${fixture}.json.gz`, import.meta.url))).toString("utf8");
  const urls: URL[] = [];
  t.mock.method(console, "info", () => {});
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const url = new URL(String(input));
    urls.push(url);
    if (url.pathname === "/locations/nearby") {
      return Response.json([{ type: "stop", id: "900000000", name: q.station, distance: 5, products: { [q.product]: true } }]);
    }
    return new Response(board, { headers: { "Content-Type": "application/json" } });
  });
  const check = await trainStatus({ lat: 52.5, lon: 13.3, ...q }, "check");
  return { check, urls };
}
