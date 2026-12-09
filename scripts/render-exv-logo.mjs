#!/usr/bin/env node
/**
 * Draws the EXV logo's images from src/constants/exv-logo.json:
 *
 * - assets/images/exv/glow-<n>.webp: the soft rainbow glow behind the letters, once for each
 *   step of its colour flow. The opening screen (src/components/exv-logo.tsx) blends them in
 *   turn and draws the letters themselves on top. A glow has no sharp detail, so these are
 *   drawn small (about 20 KB each) and scaled up on the phone without losing anything.
 * - assets/images/splash-icon.png: the whole logo for the phone's own splash screen,
 *   1024 square and transparent. It is built the way the opening screen draws it, so one
 *   hands over to the other without a change, and the letters keep inside the circle
 *   Android 12 and later show the image in.
 *
 * Run it again after changing the letters, colours or glow:
 *
 *   node scripts/render-exv-logo.mjs [--preview <file.png>]
 *
 * --preview also saves the logo on the opening screen's background, to look at.
 * It needs Playwright and its Chromium (`npx playwright install chromium`); the app
 * doesn't use either.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const logo = JSON.parse(await readFile(path.join(root, 'src/constants/exv-logo.json'), 'utf8'));
const { width: W, height: H, stroke: T, path: D, margin: M, glowScale, phases, palette } = logo;
const CW = W + 2 * M;
const CH = H + 2 * M;
/** The opening screen's background, for the preview (SPLASH_BACKGROUND in the app). */
const BACKGROUND = '#070B16';

const args = process.argv.slice(2);
const previewAt = args.includes('--preview') ? args[args.indexOf('--preview') + 1] : undefined;

function hex(color) {
  const n = parseInt(color.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** The rainbow at `p` (0–1, wrapping round), blending each colour into the next. */
function rainbow(p) {
  const f = (((p % 1) + 1) % 1) * palette.length;
  const i = Math.floor(f);
  const t = f - i;
  const a = hex(palette[i]);
  const b = hex(palette[(i + 1) % palette.length]);
  return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * t)).join(',')})`;
}

/**
 * The glow's colours for one step of the flow: the rainbow runs once across the logo, tilted
 * a little, starting from blue at the E. Each step moves it on by one colour, so in turn the
 * colours drift from left to right.
 */
function gradient(id, step) {
  const tilt = Math.tan((12 * Math.PI) / 180) * (CW / 2);
  const stops = Array.from({ length: 49 }, (_, i) => {
    const p = i / 48;
    return `<stop offset="${p.toFixed(4)}" stop-color="${rainbow(p - logo.start - step / phases)}"/>`;
  }).join('');
  return (
    `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${-M}" y1="${H / 2 - tilt}" ` +
    `x2="${W + M}" y2="${H / 2 + tilt}">${stops}</linearGradient>`
  );
}

function blur(id, deviation) {
  return (
    `<filter id="${id}" filterUnits="userSpaceOnUse" x="${-M}" y="${-M}" width="${CW}" height="${CH}" ` +
    `color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${deviation}"/></filter>`
  );
}

const stroke = (width, paint, extra = '') =>
  `<path d="${D}" fill="none" stroke="${paint}" stroke-width="${width}" stroke-linecap="round" ` +
  `stroke-linejoin="round" ${extra}/>`;

/** The glow: a wide soft halo, a brighter glow and a hot edge hugging the letters. */
function glow(step) {
  return (
    `<defs>${gradient('g', step)}${blur('halo', 22)}${blur('mid', 8)}${blur('edge', 2.6)}</defs>` +
    stroke(T + 22, 'url(#g)', 'opacity="0.62" filter="url(#halo)"') +
    stroke(T + 9, 'url(#g)', 'opacity="0.9" filter="url(#mid)"') +
    stroke(T + 5, 'url(#g)', 'filter="url(#edge)"')
  );
}

/** The letters as the app draws them: a thin light rim over the glow's edge, then dark letters. */
function letters() {
  return (
    `<defs><linearGradient id="fill" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="${H}">` +
    `<stop offset="0" stop-color="${logo.fillTop}"/><stop offset="1" stop-color="${logo.fillBottom}"/>` +
    `</linearGradient></defs>` +
    stroke(T + 2 * logo.rim, '#FFFFFF', 'stroke-opacity="0.42"') +
    stroke(T, 'url(#fill)')
  );
}

/** An SVG of the whole glow canvas (the letters and their margin), drawn at width × height. */
const canvasSvg = (body, width, height) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" ` +
  `viewBox="${-M} ${-M} ${CW} ${CH}">${body}</svg>`;

const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent('<!doctype html><html><body></body></html>');

/**
 * Draws layers onto a canvas in the browser and returns the encoded file. Each layer is an
 * SVG drawn at its own size and stretched to the canvas box, as the app does with the glow.
 */
async function paint({ width, height, layers, background, type, quality }) {
  const url = await page.evaluate(
    async ({ width, height, layers, background, type, quality }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      if (background) {
        ctx.fillStyle = background;
        ctx.fillRect(0, 0, width, height);
      }
      for (const layer of layers) {
        const image = new Image();
        image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(layer.svg)}`;
        await image.decode();
        ctx.drawImage(image, layer.x, layer.y, layer.width, layer.height);
      }
      return canvas.toDataURL(type, quality);
    },
    { width, height, layers, background, type, quality },
  );
  return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
}

// The glow images, small: the phone stretches them to the logo's size.
const glowDir = path.join(root, 'assets/images/exv');
await mkdir(glowDir, { recursive: true });
const gw = Math.round(CW * glowScale);
const gh = Math.round(CH * glowScale);
const glowLayer = (step, x, y, width, height) => ({ svg: canvasSvg(glow(step), gw, gh), x, y, width, height });
let glowBytes = 0;
for (let step = 0; step < phases; step++) {
  const file = await paint({
    width: gw,
    height: gh,
    layers: [glowLayer(step, 0, 0, gw, gh)],
    type: 'image/webp',
    quality: 0.9,
  });
  glowBytes += file.length;
  await writeFile(path.join(glowDir, `glow-${step}.webp`), file);
}

/** The logo as the opening screen shows it: the small glow stretched, the letters drawn sharp. */
function logoLayers(width, x, y) {
  const height = (width * CH) / CW;
  return [
    glowLayer(0, x, y, width, height),
    { svg: canvasSvg(letters(), Math.round(width), Math.round(height)), x, y, width, height },
  ];
}

// The phone's splash: the glow canvas spans the square's width, so the letters keep well inside
// the circle that Android 12 and later cut the image to.
const side = 1024;
const splashTop = (side - (side * CH) / CW) / 2;
const splash = await paint({ width: side, height: side, layers: logoLayers(side, 0, splashTop), type: 'image/png' });
await writeFile(path.join(root, 'assets/images/splash-icon.png'), splash);

if (previewAt) {
  const pw = 1170;
  const ph = Math.round((pw * CH) / CW);
  const preview = await paint({ width: pw, height: ph, layers: logoLayers(pw, 0, 0), background: BACKGROUND, type: 'image/png' });
  await writeFile(previewAt, preview);
}

await browser.close();
console.log(
  `Drew ${phases} glow images (${gw}×${gh}, ${Math.round(glowBytes / 1024)} KB in all) ` +
    `and the ${side}×${side} splash image (${Math.round(splash.length / 1024)} KB).`,
);
