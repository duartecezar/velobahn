// Reading a shared Google Maps list, and adding it to ours. All places here are made up.
import assert from "node:assert/strict";
import { test } from "node:test";
import { listDataUrl, ListFormatError, listLinkUrl, parseGoogleList, parseListLink } from "../lib/google-list";
import { addToList, importedEntry, NO_SAVED_PLACES, putList } from "../lib/saved-places";

const ID = "AbCdEfGhIjKlMnOpQrStUv12";

/** One place in the shape Google sends: [_, [_, _, address, _, address, [_, _, lat, lon]], title, note]. */
const item = (title: string | null, address: string | null, lat: unknown, lon: unknown, note = "") => [
  null,
  [null, null, address, null, address, [null, null, lat, lon], ["0x0:0x1", "1"], "x"],
  title,
  note,
];

/** A whole answer: the ")]}'" line, then [[…, name at 4, places at 8, …, emoji at 17]]. */
function answer(places: unknown[], name: unknown = "Test list", emoji: unknown = "🧪"): string {
  const list: unknown[] = new Array(21).fill(null);
  list[4] = name;
  list[8] = places;
  list[12] = places.length;
  list[17] = emoji;
  return `)]}'\n${JSON.stringify([list, null, null])}`;
}

test("links: short links and list URLs are accepted, anything else is not", () => {
  assert.deepEqual(parseListLink("https://maps.app.goo.gl/AbC123xyz?g_st=i"), { short: "https://maps.app.goo.gl/AbC123xyz" });
  assert.deepEqual(parseListLink(`Look at my list: https://maps.app.goo.gl/AbC123xyz thanks`), { short: "https://maps.app.goo.gl/AbC123xyz" });
  // What Google's Share pastes: the list's name and owner, then the link.
  assert.deepEqual(parseListLink("Bars to try · Anna https://maps.app.goo.gl/AbC123xyz?g_st=ic"), { short: "https://maps.app.goo.gl/AbC123xyz" });
  // Without a scheme, over http, closing a sentence, or after another link: the list link, as https.
  assert.deepEqual(parseListLink("maps.app.goo.gl/AbC123xyz"), { short: "https://maps.app.goo.gl/AbC123xyz" });
  assert.deepEqual(parseListLink("http://maps.app.goo.gl/AbC123xyz."), { short: "https://maps.app.goo.gl/AbC123xyz" });
  assert.deepEqual(parseListLink("See https://example.com/x and (https://maps.app.goo.gl/AbC123xyz)"), { short: "https://maps.app.goo.gl/AbC123xyz" });
  assert.deepEqual(parseListLink(`https://www.google.com/maps/placelists/list/${ID}?shh=CAE`), { id: ID });
  assert.deepEqual(parseListLink(`https://www.google.com/maps/@/data=!3m1!4b1!4m2!11m1!2s${ID}!18m1!1e1`), { id: ID });
  for (const bad of [
    "",
    "not a link",
    "Bars to try · Anna",
    "https://maps.app.goo.gl.evil.example/AbC123xyz",
    "https://example.com/maps/placelists/list/" + ID,
    "https://www.google.com/search?q=maps",
    "https://www.google.com/maps/place/Test",
    "https://maps.app.goo.gl/AbC/more/path",
  ]) {
    assert.equal(parseListLink(bad), null, bad);
  }
});

test("only the link is sent on, and it reads back the same", () => {
  for (const pasted of ["Bars to try · Anna https://maps.app.goo.gl/AbC123xyz?g_st=ic", `https://www.google.com/maps/placelists/list/${ID}?shh=CAE`]) {
    const link = parseListLink(pasted)!;
    assert.ok(!listLinkUrl(link).includes("Anna"));
    assert.deepEqual(parseListLink(listLinkUrl(link)), link);
  }
});

test("the data URL only takes a real list id", () => {
  assert.ok(listDataUrl(ID).includes(`!1s${ID}!`));
  assert.throws(() => listDataUrl("abc!1sother"));
});

test("a list: name, emoji, and each place with title, address, position and note", () => {
  const list = parseGoogleList(
    answer([item("Teststraße 1", "Teststraße 1, 10115 Berlin, Germany", 52.53, 13.39, "Anna"), item("Café Beispiel", "Beispielweg 2, 10117 Berlin", 52.515, 13.4)]),
  );
  assert.equal(list.name, "Test list");
  assert.equal(list.emoji, "🧪");
  assert.equal(list.unreadable, 0);
  assert.deepEqual(list.places[0], { title: "Teststraße 1", address: "Teststraße 1, 10115 Berlin, Germany", lat: 52.53, lon: 13.39, note: "Anna" });
  assert.equal(list.places[1].note, undefined);
});

test("a place without a position is left out and counted; a list without an emoji or a name still reads", () => {
  const list = parseGoogleList(answer([item("Ok", "Ok 1, Berlin", 52.5, 13.4), item("No position", "Nowhere 2", null, null), item(null, null, 52.5, 13.4)], null, null));
  assert.equal(list.places.length, 1);
  assert.equal(list.unreadable, 2);
  assert.equal(list.emoji, undefined);
  assert.equal(list.name, "Imported list");
});

test("an empty list is fine; a changed format is an error, never half a list", () => {
  assert.equal(parseGoogleList(answer([])).places.length, 0);
  assert.throws(() => parseGoogleList("<html>sorry</html>"), ListFormatError);
  assert.throws(() => parseGoogleList(`)]}'\n{"a":1}`), ListFormatError);
  assert.throws(() => parseGoogleList(`)]}'\n[[1,2,3]]`), ListFormatError);
  // Places there, but none where they used to be.
  assert.throws(() => parseGoogleList(answer([["x"], ["y"]])), ListFormatError);
  // Coordinates out of range are not positions.
  assert.throws(() => parseGoogleList(answer([item("Far", "Far 1", 152.5, 13.4)])), ListFormatError);
});

test("an imported place: a short note becomes its name, the address shows in full", () => {
  const e = importedEntry({ title: "Teststraße 1", address: "Teststraße 1, 10115 Berlin, Germany", lat: 52.53, lon: 13.39, note: "Anna" }, "L");
  assert.equal(e.name, "Anna");
  assert.equal(e.listId, "L");
  assert.equal(e.place.name, "Teststraße 1");
  assert.equal(e.place.detail, "10115 Berlin, Germany");
  const long = importedEntry({ title: "Café Beispiel", address: "Beispielweg 2, 10117 Berlin", lat: 52.5, lon: 13.4, note: "Ring twice.\nKey is with the neighbour on the second floor." }, "L");
  assert.equal(long.name, "Café Beispiel");
  assert.equal(long.place.detail, "Beispielweg 2, 10117 Berlin");
});

test("adding to a list skips places already there (same address or within 30 m), not neighbours within the import", () => {
  let saved = putList(NO_SAVED_PLACES, { id: "L", name: "Test", icon: "⭐" });
  const first = addToList(saved, "L", [importedEntry({ title: "Teststraße 1", address: "Teststraße 1, 10115 Berlin", lat: 52.53, lon: 13.39 }, "L")]);
  assert.equal(first.added, 1);
  saved = first.saved;
  const again = addToList(saved, "L", [
    // Same address, other position.
    importedEntry({ title: "Teststraße 1", address: "Teststraße 1, 10115 Berlin", lat: 52.6, lon: 13.5 }, "L"),
    // About 15 m away.
    importedEntry({ title: "Next door", address: "Teststraße 3, 10115 Berlin", lat: 52.53013, lon: 13.39 }, "L"),
    // Two flats in one new building: both are new places.
    importedEntry({ title: "Beispielweg 2", address: "Beispielweg 2, 10117 Berlin", lat: 52.515, lon: 13.4, note: "Flat 1" }, "L"),
    importedEntry({ title: "Beispielweg 2", address: "Beispielweg 2, 10117 Berlin", lat: 52.515, lon: 13.4, note: "Flat 2" }, "L"),
  ]);
  assert.equal(again.added, 2);
  assert.equal(again.skipped, 2);
  assert.equal(again.saved.places.filter((e) => e.listId === "L").length, 3);
  // Places in other lists don't count as already there.
  const other = addToList(putList(saved, { id: "M", name: "Other", icon: "⭐" }), "M", [importedEntry({ title: "Teststraße 1", address: "Teststraße 1, 10115 Berlin", lat: 52.53, lon: 13.39 }, "M")]);
  assert.equal(other.added, 1);
});

test("malformed URL escapes are invalid list links, not exceptions", () => {
  for (const path of ["%", "%GG", "%E0%A4%A"]) {
    const bad = `https://www.google.com/maps/@/data=${path}`;
    assert.equal(parseListLink(bad), null);
    assert.deepEqual(parseListLink(`${bad} https://maps.app.goo.gl/AbC123xyz`), { short: "https://maps.app.goo.gl/AbC123xyz" });
  }
});
