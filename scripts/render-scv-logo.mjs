/**
 * Draws the SCV logo of the opening screen: rounded, solid S, C and V shapes, flat and dark,
 * with blue light behind them that spills out around every edge.
 *
 *   S  two "comma" pieces (each the hull of a large and a small circle) split by a diagonal gap
 *   C  a disc with a round-ended slot cut in from the right
 *   V  a rounded triangle pointing down, its top edge dipping slightly
 *
 * It writes:
 *   src/constants/scv-logo.json    the letters' outline and the canvas, for src/components/scv-logo.tsx
 *   assets/images/scv/glow-wide.webp   the soft wide light
 *   assets/images/scv/glow-edge.webp   the bright light hugging the edges
 *   assets/images/scv/sweep-N.webp     a brighter blue at each step of its run across, left to right
 *   assets/images/splash-icon.png      the phone's own splash: the logo, at rest
 *
 * The light is worked out from the exact distance to the letters, so it is brightest right at
 * their edges and fades out evenly (about 1/e every 23 units, letters 200 tall), like a
 * backlight. Only the blue of the reference (Google's AI Studio "AIS" logo) is used.
 *
 * Run: node scripts/render-scv-logo.mjs [--preview out.png [--step n]]
 * It needs Playwright's Chromium (to encode the images); the app uses neither.
 */
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as G from './logo-geometry.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---------------------------------------------------------------------------------------------
// The design. Logo units: the letters are 200 tall.
// ---------------------------------------------------------------------------------------------
const H = 200;
/** Nearest distance between neighbouring letters. */
const GAP = 13;
/** Room for the light around the letters, and the band at the border where it fades to nothing. */
const MARGIN = 80;
const FADE = 24;
/** The letters' face: the opening screen's background, so they read as dark cut-outs. */
// The letters' colour: the app canvas (`color.bg` in src/theme/tokens.ts), so they read as cut-outs.
const FILL = '#060B14';
/** The blue of the light, and a lighter blue for the brighter light that runs across. */
const BLUE = '#3A7DF2';
const BRIGHT_BLUE = '#5C97FF';
/** Each layer: strength at the edge, how fast it fades (units for 1/e) and pixels per unit. */
const WIDE = { amount: 0.5, sigma: 23, scale: 0.5 };
const EDGE = { amount: 0.42, sigma: 7, scale: 1 };
/** The run across: steps, the band's softness (units) and lean, and the light in it. */
const SWEEP = { steps: 7, sigma: 40, lean: 0.27, amount: 0.5, fade: 9, scale: 0.75 };
/** Samples per unit for the distance to the letters. */
const SAMPLES = 3;

function letterS({ w = 196, big = 52, small = 22 } = {}) {
  return (x, y) => Math.min(G.hull2(x, y, big, big, big, w - small, small, small), G.hull2(x, y, w - big, H - big, big, small, H - small, small));
}
function letterC({ slot = 23, inner = 68, round = 19 } = {}) {
  const R = H / 2;
  return (x, y) => G.smax(G.circle(x, y, R, R, R), -G.capsule(x, y, inner + slot, R, 3 * R, R, slot), round);
}
function letterV({ corner = 44, slope = 0.617, dip = 10, dipRadius = 156, round = 16 } = {}) {
  const half = (H - 2 * corner) * slope;
  const cx = corner + half;
  const tl = [corner, corner];
  const tr = [corner + 2 * half, corner];
  const bottom = [cx, H - corner];
  return (x, y) => G.smax(G.triangle(x, y, tl, tr, bottom) - corner, -G.circle(x, y, cx, dip - dipRadius, dipRadius), round);
}

// ---------------------------------------------------------------------------------------------
// Outlines and layout
// ---------------------------------------------------------------------------------------------
const letters = [letterS(), letterC(), letterV()].map((sdf) => {
  const loops = G.contours(sdf, [-4, -4, 260, H + 4], 0.25, 0.04);
  const xs = loops.flat().map(([x]) => x);
  return { sdf, loops, left: Math.min(...xs), right: Math.max(...xs), dx: 0 };
});
letters[0].dx = -letters[0].left;
for (let n = 1; n < letters.length; n++) {
  const a = letters[n - 1];
  const b = letters[n];
  const points = b.loops.flat();
  const gapAt = (dx) => Math.min(...points.map(([x, y]) => a.sdf(x + dx - a.dx, y)));
  let lo = a.dx + a.right - b.left - 60;
  let hi = a.dx + a.right - b.left + 60;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (gapAt(mid) < GAP) lo = mid;
    else hi = mid;
  }
  b.dx = hi;
}
const W = letters.at(-1).dx + letters.at(-1).right;
const CW = Math.ceil(W + 2 * MARGIN);
const CH = H + 2 * MARGIN;
const OX = (CW - W) / 2;
const OY = MARGIN;
const PATH = G.pathOf(letters.flatMap((l) => l.loops.map((loop) => loop.map(([x, y]) => [x + l.dx + OX, y + OY]))));
const inside = (x, y) => {
  for (const l of letters) {
    const lx = x - OX - l.dx;
    if (lx < l.left - 1 || lx > l.right + 1) continue;
    if (l.sdf(lx, y - OY) < 0) return true;
  }
  return false;
};

// ---------------------------------------------------------------------------------------------
// The light: exact distance to the letters, sampled SAMPLES per unit
// ---------------------------------------------------------------------------------------------
const gw = CW * SAMPLES;
const gh = CH * SAMPLES;
const dist = G.distanceField(gw, gh, (i, j) => inside((i + 0.5) / SAMPLES, (j + 0.5) / SAMPLES), SAMPLES);
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const smooth = (t) => (t >= 1 ? 1 : t <= 0 ? 0 : t * t * (3 - 2 * t));

/** One layer of light as RGBA pixels, `scale` pixels per unit; `band(x, y)` shapes it (0–1). */
function light({ amount, sigma, scale }, color, band = () => 1) {
  const w = Math.round(CW * scale);
  const h = Math.round(CH * scale);
  const [r, g, b] = rgb(color);
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Average the samples under this pixel.
      const i0 = Math.floor((x * gw) / w);
      const i1 = Math.max(i0 + 1, Math.floor(((x + 1) * gw) / w));
      const j0 = Math.floor((y * gh) / h);
      const j1 = Math.max(j0 + 1, Math.floor(((y + 1) * gh) / h));
      let sum = 0;
      for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) sum += Math.exp(-dist[j * gw + i] / sigma);
      const ux = (x + 0.5) / scale;
      const uy = (y + 0.5) / scale;
      const border = smooth(Math.min(ux, CW - ux, uy, CH - uy) / FADE);
      const a = (amount * sum * border * band(ux, uy)) / ((i1 - i0) * (j1 - j0));
      const k = (y * w + x) * 4;
      px[k] = r;
      px[k + 1] = g;
      px[k + 2] = b;
      px[k + 3] = Math.round(Math.min(1, a) * 255);
    }
  }
  return { w, h, data: Buffer.from(px.buffer).toString('base64') };
}

/** Where the run's band is at step n (1…steps): it leans, and crosses from before the S to past the V. */
function band(n) {
  const from = OX - 70;
  const to = OX + W + 70;
  const centre = from + ((to - from) * (n - 0.5)) / SWEEP.steps;
  return (x, y) => {
    const u = x + (y - CH / 2) * SWEEP.lean - centre;
    return Math.exp(-(u * u) / (2 * SWEEP.sigma * SWEEP.sigma));
  };
}

const layers = {
  'glow-wide.webp': light(WIDE, BLUE),
  'glow-edge.webp': light(EDGE, BLUE),
};
for (let n = 1; n <= SWEEP.steps; n++) {
  layers[`sweep-${n}.webp`] = light({ amount: SWEEP.amount, sigma: SWEEP.fade, scale: SWEEP.scale }, BRIGHT_BLUE, band(n));
}

// ---------------------------------------------------------------------------------------------
// Encode (Chromium's canvas) and write
// ---------------------------------------------------------------------------------------------
const browser = await chromium.launch();
const page = await browser.newPage();
await page.addScriptTag({
  content: `
window.bitmap = (l) => createImageBitmap(new ImageData(Uint8ClampedArray.from(atob(l.data), (c) => c.charCodeAt(0)), l.w, l.h));
window.encode = async (l) => {
  const c = document.createElement('canvas');
  c.width = l.w; c.height = l.h;
  c.getContext('2d').drawImage(await bitmap(l), 0, 0);
  return c.toDataURL('image/webp', 0.9);
};
/** The logo as the app draws it: background, light, then the letters on top. */
window.compose = async ({ width, height, background, x, y, w, h, layers, path, canvas, fill }) => {
  const c = document.createElement('canvas');
  c.width = width; c.height = height;
  const g = c.getContext('2d');
  if (background) { g.fillStyle = background; g.fillRect(0, 0, width, height); }
  g.imageSmoothingQuality = 'high';
  for (const l of layers) {
    g.globalAlpha = l.opacity ?? 1;
    g.drawImage(await bitmap(l), x, y, w, h);
  }
  g.globalAlpha = 1;
  g.translate(x, y);
  g.scale(w / canvas[0], h / canvas[1]);
  g.fillStyle = fill;
  g.fill(new Path2D(path));
  return c.toDataURL('image/png');
};`,
});
const dataOf = (url) => Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
const at = (flag) => {
  const i = process.argv.indexOf(flag);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const preview = at('--preview');

if (preview) {
  // The logo on the opening screen's background, at 2 pixels per unit; --step n shows the run at step n.
  const step = Number(at('--step') ?? 0);
  const shown = [layers['glow-wide.webp'], layers['glow-edge.webp'], ...(step ? [layers[`sweep-${step}.webp`]] : [])];
  const png = await page.evaluate((a) => window.compose(a), {
    width: CW * 2, height: CH * 2, background: FILL, x: 0, y: 0, w: CW * 2, h: CH * 2, layers: shown, path: PATH, canvas: [CW, CH], fill: FILL,
  });
  await writeFile(preview, dataOf(png));
  console.log(`Preview: ${preview}`);
} else {
  const dir = path.join(root, 'assets/images/scv');
  await mkdir(dir, { recursive: true });
  for (const name of await readdir(dir)) if (name.endsWith('.webp')) await rm(path.join(dir, name));
  let bytes = 0;
  for (const [name, layer] of Object.entries(layers)) {
    const file = dataOf(await page.evaluate((l) => window.encode(l), layer));
    bytes += file.length;
    await writeFile(path.join(dir, name), file);
  }
  // The phone's splash: the logo at rest, full light, across a 1024 px square.
  const size = 1024;
  const h = Math.round((size * CH) / CW);
  const splash = await page.evaluate((a) => window.compose(a), {
    width: size, height: size, x: 0, y: Math.round((size - h) / 2), w: size, h, layers: [layers['glow-wide.webp'], layers['glow-edge.webp']], path: PATH, canvas: [CW, CH], fill: FILL,
  });
  await writeFile(path.join(root, 'assets/images/splash-icon.png'), dataOf(splash));
  const json = {
    note: 'Written by scripts/render-scv-logo.mjs: edit the design there and run it again.',
    height: H,
    width: Math.round(W * 100) / 100,
    canvas: [CW, CH],
    path: PATH,
    sweepSteps: SWEEP.steps,
  };
  await writeFile(path.join(root, 'src/constants/scv-logo.json'), `${JSON.stringify(json, null, 2)}\n`);
  console.log(
    `Letters ${W.toFixed(1)} x ${H} on a ${CW} x ${CH} canvas (letters ${((100 * W) / CW).toFixed(1)}% of its width); ` +
      `${Object.keys(layers).length} light images, ${(bytes / 1024).toFixed(0)} KB; outline ${PATH.length} characters.`,
  );
}
await browser.close();
