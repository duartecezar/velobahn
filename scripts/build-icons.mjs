// The app icons (v0.6.0), rendered from the SVG sources in
// .impeccable/design-decisions/2026-12-18-app-icon/. Run by hand after the art changes:
//   node scripts/build-icons.mjs
// Uses sharp, which Next.js already installs for its image optimisation. Every PNG is opaque
// (no alpha channel): iOS fills transparency with black, and a maskable icon must fill its square.
import { mkdirSync, writeFileSync, copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const SOURCE = new URL("../.impeccable/design-decisions/2026-12-18-app-icon/", import.meta.url);
const APP = new URL("../app/", import.meta.url);
const ICONS = new URL("../public/icons/", import.meta.url);
/** The tile's colour (the bike route's indigo), under any edge the renderer leaves soft. */
const BACKGROUND = "#4357f0";

/** One SVG at one size, as an opaque PNG; `rgba` keeps an alpha channel (all opaque), as an .ico's
 *  PNG entries must have. */
function render(svg, size, { rgba = false } = {}) {
  // At 72 dpi an SVG renders at its own size (1024, or 32 for the favicon), and every size here is
  // that or smaller, so resizing only ever goes down.
  const image = sharp(fileURLToPath(new URL(svg, SOURCE)), { density: 72 })
    .resize(size, size)
    .flatten({ background: BACKGROUND })
    .removeAlpha();
  return (rgba ? image.ensureAlpha(1) : image).png({ compressionLevel: 9 }).toBuffer();
}

/** An .ico holding PNG images, each entry as the format describes (Windows Vista and later read PNG entries). */
function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, png }, i) => {
    const at = 6 + 16 * i;
    header.writeUInt8(size >= 256 ? 0 : size, at);
    header.writeUInt8(size >= 256 ? 0 : size, at + 1);
    header.writeUInt8(0, at + 2);
    header.writeUInt8(0, at + 3);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(png.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images.map((image) => image.png)]);
}

mkdirSync(ICONS, { recursive: true });
// The manifest's icons (app/manifest.ts).
writeFileSync(new URL("icon-192.png", ICONS), await render("icon.svg", 192));
writeFileSync(new URL("icon-512.png", ICONS), await render("icon.svg", 512));
writeFileSync(new URL("icon-maskable-512.png", ICONS), await render("icon-maskable.svg", 512));
// The Home Screen icon on iPhone: Next.js links app/apple-icon.png as apple-touch-icon.
writeFileSync(new URL("apple-icon.png", APP), await render("icon.svg", 180));
// The browser tab: the SVG where it is read (app/icon.svg), and an .ico of 32 and 16 px elsewhere.
copyFileSync(new URL("favicon.svg", SOURCE), new URL("icon.svg", APP));
writeFileSync(new URL("favicon.ico", APP), ico([
  { size: 32, png: await render("favicon.svg", 32, { rgba: true }) },
  { size: 16, png: await render("favicon.svg", 16, { rgba: true }) },
]));
console.log("icons written: public/icons/*.png, app/apple-icon.png, app/icon.svg, app/favicon.ico");
