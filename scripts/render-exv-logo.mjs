#!/usr/bin/env node
/**
 * Draws the EXV logo's images from src/constants/exv-logo.json:
 *
 * - assets/images/exv/glow.webp: the steady light behind the letters. It is deep blue far out,
 *   bright saturated blue nearer, and white-hot right at their edges.
 * - assets/images/exv/sweep-<n>.webp: a brighter white light that runs across behind the
 *   letters, once for each step of its run. The opening screen (src/components/exv-logo.tsx)
 *   blends these in turn over the steady light and draws the letters sharp on top. Light has no
 *   fine detail, so these are drawn at half size and scaled up on the phone without losing any.
 * - assets/images/splash-icon.png: the whole logo for the phone's own splash screen, 1024 square
 *   and transparent. It is built the way the opening screen draws it at rest, so one hands over
 *   to the other without a change, and the letters keep inside the circle Android 12 and later
 *   show the image in.
 *
 * Run it again after changing the letters, colours or light:
 *
 *   node scripts/render-exv-logo.mjs [--preview <file.png> [--step <n>]]
 *
 * --preview also saves the logo on the opening screen's background, to look at; --step shows it
 * with the sweep at step n (1 to sweep.steps) instead of at rest. It needs Playwright and its
 * Chromium (`npx playwright install chromium`); the app doesn't use either.
 */
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const logo = JSON.parse(await readFile(path.join(root, 'src/constants/exv-logo.json'), 'utf8'));
/** The opening screen's background, for the preview (SPLASH_BACKGROUND in the app). */
const BACKGROUND = '#070B16';

const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const previewAt = option('--preview');
const previewStep = Number(option('--step') ?? 0);

// The letters, leaned by the slant. The app works these out the same way (exv-logo.tsx).
const H = logo.height;
const K = Math.tan((logo.slant * Math.PI) / 180);
const round = (v) => Math.round(v * 100) / 100;
const D = logo.outlines
  .map((piece) => `M${piece.map(([x, y]) => `${round(x + K * (H - y))} ${round(y)}`).join('L')}Z`)
  .join('');
const W = Math.ceil(Math.max(...logo.outlines.flat().map(([x, y]) => x + K * (H - y))));
const M = logo.margin;
const CW = W + 2 * M;
const CH = H + 2 * M;

/** `a` blended towards `b` by t (0–1), as #rrggbb. */
function mix(a, b, t) {
  const channels = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const from = channels(a);
  const to = channels(b);
  return `#${from.map((v, i) => Math.round(v + (to[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
}

const blur = (id, deviation) =>
  `<filter id="${id}" filterUnits="userSpaceOnUse" x="${-M}" y="${-M}" width="${CW}" height="${CH}" ` +
  `color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${deviation}"/></filter>`;

const vertical = (id, top, topOpacity, bottom, bottomOpacity) =>
  `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="${H}">` +
  `<stop offset="0" stop-color="${top}" stop-opacity="${topOpacity}"/>` +
  `<stop offset="1" stop-color="${bottom}" stop-opacity="${bottomOpacity}"/></linearGradient>`;

/**
 * Light from behind the letters: each layer is their outline (face and back) grown by `spread`
 * and blurred, so it spills out around every edge, the narrow layers whiter and the wide ones
 * deeper blue. The letters cover the middle; it shows around them and through their gaps.
 */
function light(layers) {
  const { x, y } = logo.depth;
  return layers
    .map((layer, i) => {
      const shape = `fill="${layer.color}" stroke="${layer.color}" stroke-width="${2 * layer.spread}" stroke-linejoin="round"`;
      return (
        `<defs>${blur(`b${i}`, layer.blur)}</defs><g filter="url(#b${i})" opacity="${layer.opacity}">` +
        `<path d="${D}" ${shape}/><path d="${D}" ${shape} transform="translate(${x} ${y})"/></g>`
      );
    })
    .join('');
}

/** The letters as the app draws them: their sides, back to front, then the face and its bevel. */
function letters() {
  const { x, y, steps, back, front } = logo.depth;
  const { face, bevel } = logo;
  let sides = '';
  for (let i = steps; i >= 1; i--) {
    const t = i / steps;
    sides += `<path d="${D}" fill="${mix(front, back, t)}" transform="translate(${round(x * t)} ${round(y * t)})"/>`;
  }
  return (
    `<defs><clipPath id="inside"><path d="${D}"/></clipPath>` +
    vertical('face', face.top, 1, face.bottom, 1) +
    vertical('bevel', bevel.top, bevel.topOpacity, bevel.bottom, bevel.bottomOpacity) +
    `</defs>${sides}<path d="${D}" fill="url(#face)"/>` +
    `<path d="${D}" fill="none" stroke="url(#bevel)" stroke-width="${2 * bevel.width}" stroke-linejoin="miter" clip-path="url(#inside)"/>`
  );
}

/** The thin light line just inside the letters' edges, where the light from behind catches them. */
function rim() {
  const r = logo.rim;
  return (
    `<defs><clipPath id="inside"><path d="${D}"/></clipPath>` +
    vertical('rim', r.top, r.topOpacity, r.bottom, r.bottomOpacity) +
    `</defs><path d="${D}" fill="none" stroke="url(#rim)" stroke-width="${2 * r.width}" stroke-linejoin="miter" clip-path="url(#inside)"/>`
  );
}

/** An SVG of the whole canvas (the letters and their margin), drawn at width × height. */
const canvasSvg = (body, width, height) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" ` +
  `viewBox="${-M} ${-M} ${CW} ${CH}">${body}</svg>`;

// The light images, small: the phone stretches them to the logo's size.
const scale = logo.glowScale;
const gw = Math.round(CW * scale);
const gh = Math.round(CH * scale);
/** How the light fades out over the last `fade` units at the canvas's borders, so it never ends on an edge. */
const fadeX = (logo.fade / CW) * gw;
const fadeY = (logo.fade / CH) * gh;

/**
 * The sweep at step n: a soft band of light, leaning with the letters, at its place in the run
 * from just left of the E to just right of the V. Returned as a gradient line (in image pixels)
 * and its stops, for the browser to mask the sweep light with.
 */
function sweepBand(n) {
  const { steps, width } = logo.sweep;
  const centre = -M + (CW * (n - 0.5)) / steps;
  // A point's place across the band: where its leaning line crosses the letters' middle.
  const across = (x, y) => x + K * (y - H / 2);
  const corners = [[-M, -M], [W + M, -M], [-M, H + M], [W + M, H + M]].map(([x, y]) => across(x, y));
  const from = Math.min(...corners);
  const to = Math.max(...corners);
  const run = (to - from) / (1 + K * K);
  const px = (x, y) => [(x + M) * scale, (y + M) * scale];
  const stops = Array.from({ length: 49 }, (_, i) => {
    const at = from + ((to - from) * i) / 48;
    return [i / 48, Math.exp(-(((at - centre) / width) ** 2))];
  });
  return { line: [...px(from, H / 2), ...px(from + run, H / 2 + K * run)], stops };
}

const PAGE = String.raw`
const smooth = (t) => t * t * (3 - 2 * t);
window.loadSvg = async (svg) => {
  const image = new Image();
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await image.decode();
  return image;
};
/** Keeps only what a gradient of alphas lets through (canvas pixels keep their colour). */
function mask(ctx, w, h, gradient) {
  ctx.globalCompositeOperation = 'destination-in';
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'source-over';
}
const alpha = (a) => 'rgba(0,0,0,' + a.toFixed(4) + ')';
/** Light drawn small, masked to its band (for a sweep) and faded out at its borders. */
window.drawLight = async ({ svg, w, h, fadeX, fadeY, band }) => {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(await loadSvg(svg), 0, 0, w, h);
  if (band) {
    const g = ctx.createLinearGradient(...band.line);
    for (const [offset, a] of band.stops) g.addColorStop(offset, alpha(a));
    mask(ctx, w, h, g);
  }
  for (const [size, fade, across] of [[w, fadeX, true], [h, fadeY, false]]) {
    const g = across ? ctx.createLinearGradient(0, 0, w, 0) : ctx.createLinearGradient(0, 0, 0, h);
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      g.addColorStop((t * fade) / size, alpha(smooth(t)));
      g.addColorStop(1 - (t * fade) / size, alpha(smooth(t)));
    }
    mask(ctx, w, h, g);
  }
  return canvas;
};
window.lightFile = async (light) => (await drawLight(light)).toDataURL('image/webp', 0.9);
/** Layers drawn in turn onto one canvas, each stretched to its box: light drawn small, or an SVG. */
window.compose = async ({ width, height, background, layers }) => {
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
    const source = layer.light ? await drawLight(layer.light) : await loadSvg(layer.svg);
    ctx.drawImage(source, layer.x, layer.y, layer.width, layer.height);
  }
  return canvas.toDataURL('image/png');
};
`;

const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent('<!doctype html><html><body></body></html>');
await page.addScriptTag({ content: PAGE });

const bytes = (url) => Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
const steady = { svg: canvasSvg(light(logo.glow), gw, gh), w: gw, h: gh, fadeX, fadeY };
const sweepSvg = canvasSvg(light(logo.sweep.layers), gw, gh);
const sweep = (n) => ({ ...steady, svg: sweepSvg, band: sweepBand(n) });

const glowDir = path.join(root, 'assets/images/exv');
await mkdir(glowDir, { recursive: true });
// Images from an earlier version of the logo (another number of steps) would be left behind.
for (const file of await readdir(glowDir)) if (file.endsWith('.webp')) await rm(path.join(glowDir, file));
let lightBytes = 0;
const save = async (name, light) => {
  const file = bytes(await page.evaluate((l) => window.lightFile(l), light));
  lightBytes += file.length;
  await writeFile(path.join(glowDir, name), file);
};
await save('glow.webp', steady);
for (let n = 1; n <= logo.sweep.steps; n++) await save(`sweep-${n}.webp`, sweep(n));

/** The logo as the opening screen shows it: the small light stretched, the letters drawn sharp. */
function logoLayers(width, x, y, step = 0) {
  const height = (width * CH) / CW;
  const box = { x, y, width, height };
  const sharp = (body) => ({ svg: canvasSvg(body, Math.round(width), Math.round(height)), ...box });
  return [
    { light: steady, ...box },
    ...(step > 0 ? [{ light: sweep(step), ...box }] : []),
    sharp(letters()),
    sharp(rim()),
  ];
}

const compose = async (options) => bytes(await page.evaluate((o) => window.compose(o), options));

// The phone's splash: the canvas spans the square's width, so the letters keep well inside the
// circle that Android 12 and later cut the image to.
const side = 1024;
const splash = await compose({ width: side, height: side, layers: logoLayers(side, 0, (side - (side * CH) / CW) / 2) });
await writeFile(path.join(root, 'assets/images/splash-icon.png'), splash);

if (previewAt) {
  const pw = 1170;
  const ph = Math.round((pw * CH) / CW);
  await writeFile(previewAt, await compose({ width: pw, height: ph, background: BACKGROUND, layers: logoLayers(pw, 0, 0, previewStep) }));
}

await browser.close();
console.log(
  `Letters ${W} × ${H} on a ${CW} × ${CH} canvas (letters ${((100 * W) / CW).toFixed(1)}% of its width). ` +
    `Drew the light (${gw}×${gh}: glow and ${logo.sweep.steps} sweep steps, ${Math.round(lightBytes / 1024)} KB in all) ` +
    `and the ${side}×${side} splash image (${Math.round(splash.length / 1024)} KB).`,
);
