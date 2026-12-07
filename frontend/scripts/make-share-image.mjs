// The picture WhatsApp, iMessage and others show when a ViewPal link is
// shared (og:image in index.html): 1200x630, the icon and a line of text.
//   node scripts/make-share-image.mjs
// Writes public/share-image.png; commit what it makes.
import sharp from "sharp";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const svg = readFileSync(path.join(root, "resources/icon.svg"));

const GREEN = "#223a33";
const CREAM = "#f8f6f2";
const GOLD = "#b08d57";
const W = 1200;
const H = 630;
const LOGO = 300;

const mask = Buffer.from(`<svg width="${LOGO}" height="${LOGO}"><rect width="${LOGO}" height="${LOGO}" rx="66" ry="66"/></svg>`);
const logo = await sharp(svg, { density: 300 })
  .resize(LOGO, LOGO)
  .flatten({ background: GREEN })
  .composite([{ input: mask, blend: "dest-in" }])
  .png()
  .toBuffer();

const text = Buffer.from(`<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
  <style>
    .name { font: 800 104px 'Segoe UI', 'Helvetica Neue', Arial, sans-serif; fill: ${GREEN}; }
    .line { font: 600 40px 'Segoe UI', 'Helvetica Neue', Arial, sans-serif; fill: ${GREEN}; }
    .small { font: 600 32px 'Segoe UI', 'Helvetica Neue', Arial, sans-serif; fill: ${GOLD}; }
  </style>
  <text x="470" y="270" class="name">ViewPal</text>
  <text x="474" y="340" class="line">Save homes, book viewings,</text>
  <text x="474" y="392" class="line">share your position with agents.</text>
  <text x="474" y="460" class="small">viewpal.app</text>
</svg>`);

await sharp({ create: { width: W, height: H, channels: 3, background: CREAM } })
  .composite([
    { input: logo, left: 110, top: (H - LOGO) / 2 },
    { input: text, left: 0, top: 0 },
  ])
  .removeAlpha()
  .png()
  .toFile(path.join(root, "public/share-image.png"));

console.log("public/share-image.png written");
