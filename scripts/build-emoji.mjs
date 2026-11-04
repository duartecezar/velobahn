// Builds public/emoji.json: every emoji by group, for the icon picker in the saved
// places sheet (components/SavedPlacesSheet.tsx). A website can't open the phone's emoji
// keyboard, so the app shows them itself; each device draws them in its own style.
// Data: Unicode emoji-test.txt (© Unicode, Inc., Unicode License).
//
// Run by hand when a new emoji version is widely supported; the app never calls Unicode:
//   node scripts/build-emoji.mjs            # one request
//   node scripts/build-emoji.mjs saved.txt  # reuse a saved file

import { readFile, writeFile } from "node:fs/promises";

// Not the newest: a phone a few years old still has to draw every emoji in the list.
const SOURCE = "https://unicode.org/Public/emoji/15.1/emoji-test.txt";
const SKIN_TONE = /[\u{1F3FB}-\u{1F3FF}]/u;

const path = process.argv[2];
const text = path ? await readFile(path, "utf8") : await (await fetch(SOURCE)).text();

const groups = [];
for (const line of text.split("\n")) {
  const group = line.match(/^# group: (.+)$/);
  if (group) groups.push({ name: group[1], emoji: [] });
  const entry = line.match(/; fully-qualified\s+# (\S+)/);
  // One sign for each emoji, without the skin tone variants.
  if (entry && !SKIN_TONE.test(entry[1])) groups.at(-1).emoji.push(entry[1]);
}

const out = new URL("../public/emoji.json", import.meta.url);
const kept = groups.filter((g) => g.name !== "Component" && g.emoji.length > 0);
const json = JSON.stringify(kept);
await writeFile(out, json + "\n");
console.log(kept.map((g) => `${g.name}: ${g.emoji.length}`).join(", "), `(${(json.length / 1024).toFixed(0)} KB)`);
