// Share images (1200x630) for the public guide pages' Open Graph and Twitter
// tags. Run once after changing the wording: node scripts/make-og.mjs
// Writes public/og/<page>.png; commit what it makes.
import sharp from "sharp";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const icon = readFileSync(path.join(root, "resources/icon.svg"));

const PAGES = [
  {
    file: "house-viewing-checklist",
    eyebrow: "FREE GUIDE · UK",
    lines: ["The house viewing", "checklist"],
    sub: "What to check, and what to ask the agent",
  },
  {
    file: "cost-of-buying-calculator",
    eyebrow: "FREE CALCULATOR · ENGLAND",
    lines: ["The true cost of", "buying a home"],
    sub: "Stamp duty, fees and your monthly mortgage",
  },
];

for (const page of PAGES) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
    <rect width="1200" height="630" fill="#f8f6f2"/>
    <rect x="0" y="560" width="1200" height="70" fill="#223a33"/>
    <text x="80" y="150" font-family="Arial, Helvetica, sans-serif" font-size="28" font-weight="700" letter-spacing="4" fill="#8a6a3a">${page.eyebrow}</text>
    ${page.lines
      .map(
        (line, i) =>
          `<text x="80" y="${250 + i * 90}" font-family="Arial, Helvetica, sans-serif" font-size="80" font-weight="700" fill="#223a33">${line}</text>`
      )
      .join("")}
    <text x="80" y="${250 + page.lines.length * 90 + 10}" font-family="Arial, Helvetica, sans-serif" font-size="34" fill="#4b5563">${page.sub}</text>
    <text x="80" y="606" font-family="Arial, Helvetica, sans-serif" font-size="30" font-weight="700" fill="#f8f6f2">viewpal.app</text>
  </svg>`;
  const logo = await sharp(icon).resize(150, 150).png().toBuffer();
  await sharp(Buffer.from(svg))
    .composite([{ input: logo, left: 970, top: 80 }])
    .png()
    .toFile(path.join(root, "public/og", `${page.file}.png`));
  console.log(`public/og/${page.file}.png`);
}
