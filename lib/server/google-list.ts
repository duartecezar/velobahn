import "server-only";

import { listDataUrl, listIdFromUrl, parseGoogleList, type ImportedList, type ListLink } from "@/lib/google-list";
import { USER_AGENT } from "@/lib/server/app";

const TIMEOUT_MS = 10_000;
/** Each import costs two requests to Google (the short link, then the list); always started by a tap. */
const IMPORT_DAILY_LIMIT = 50;

const counter = { day: "", count: 0 };

export class ImportLimitError extends Error {}
/** The link doesn't lead to a list, or the list isn't shared. */
export class ListNotFoundError extends Error {}
/** Google didn't answer as expected: blocked, down or changed. */
export class GoogleError extends Error {}

async function google(url: string): Promise<Response> {
  try {
    return await fetch(url, {
      headers: { "User-Agent": USER_AGENT },
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    throw new GoogleError("Google didn't answer");
  }
}

/** The list id behind a maps.app.goo.gl link: its redirect points at the list. */
async function resolveShortLink(short: string): Promise<string> {
  const res = await google(short);
  const location = res.headers.get("location");
  if (res.status === 404 || !location) throw new ListNotFoundError("This link leads nowhere");
  let target: URL;
  try {
    target = new URL(location);
  } catch {
    throw new ListNotFoundError("This link doesn't lead to a list");
  }
  const id = listIdFromUrl(target);
  if (!id) throw new ListNotFoundError("This link doesn't lead to a list");
  return id;
}

/**
 * A shared Google Maps list, read for the user who pasted its link. Nothing of it is kept or
 * logged here: the places go straight back to the phone, which stores them.
 */
export async function importGoogleList(link: ListLink): Promise<ImportedList> {
  const today = new Date().toISOString().slice(0, 10);
  if (counter.day !== today) Object.assign(counter, { day: today, count: 0 });
  if (counter.count >= IMPORT_DAILY_LIMIT) throw new ImportLimitError("Daily import limit reached");
  counter.count += 1;
  console.info(`[google-list] import #${counter.count} today`);

  const id = "id" in link ? link.id : await resolveShortLink(link.short);
  const res = await google(listDataUrl(id));
  if (res.status === 404) throw new ListNotFoundError("List not found");
  if (!res.ok) throw new GoogleError(`Google answered ${res.status}`);
  return parseGoogleList(await res.text());
}
