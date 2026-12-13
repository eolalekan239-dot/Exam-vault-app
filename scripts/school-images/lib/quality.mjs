// How a candidate photo looks: brightness, contrast and sharpness, measured on a small copy.
//
// Uses jimp-compact, which comes with the app's build tools (`npm ci` installs it). Without it the
// photo checks are skipped and candidates are ranked on their title, size and shape alone.
import { http, rank, wikimediaThumb } from './common.mjs';

let jimp; // undefined: not loaded yet; null: not installed
async function loadJimp() {
  if (jimp === undefined) {
    try {
      jimp = (await import('jimp-compact')).default;
    } catch {
      jimp = null;
    }
  }
  return jimp;
}

export async function photoChecksAvailable() {
  return !!(await loadJimp());
}

/** Never download more than this for one check. */
const MAX_BYTES = 8 * 1024 * 1024;
/** The copy the checks run on. The thresholds below were set at this width. */
const CHECK_WIDTH = 256;

/** The address to measure: a 500 px copy (one of Wikimedia's standard sizes) where the source makes one, else the photo itself. */
function measureUrl(candidate) {
  if (candidate.source === 'wikimedia') return wikimediaThumb(candidate.url, candidate.width, 500);
  return candidate.thumb_url || candidate.url;
}

/**
 * Brightness (0–255, the average light of the photo), contrast (how far it spreads from that) and
 * sharpness (the variance of its edges: low on blurry photos), plus the size of the image read.
 */
export async function measure(candidate) {
  const Jimp = await loadJimp();
  if (!Jimp) return null;
  // The small copy first; if its server refuses (Openverse's thumbnails sometimes do), the photo.
  let url = measureUrl(candidate);
  let bytes;
  try {
    bytes = await http(url, { as: 'bytes', timeout: 25_000, retries: 1 });
  } catch (error) {
    if (!candidate.url || candidate.url === url) throw error;
    url = candidate.url;
    bytes = await http(url, { as: 'bytes', timeout: 30_000, retries: 1 });
  }
  if (bytes.length > MAX_BYTES) return null;
  const image = await Jimp.read(Buffer.from(bytes));
  const readWidth = image.bitmap.width;
  const readHeight = image.bitmap.height;
  image.resize(CHECK_WIDTH, Jimp.AUTO);
  const { data, width, height } = image.bitmap;
  const gray = new Float32Array(width * height);
  let sum = 0;
  for (let i = 0, p = 0; p < gray.length; i += 4, p++) {
    const y = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    gray[p] = y;
    sum += y;
  }
  const brightness = sum / gray.length;
  let spread = 0;
  for (const y of gray) spread += (y - brightness) ** 2;
  let edgeSum = 0;
  let edgeSquares = 0;
  let n = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const p = y * width + x;
      const edge = 4 * gray[p] - gray[p - 1] - gray[p + 1] - gray[p - width] - gray[p + width];
      edgeSum += edge;
      edgeSquares += edge * edge;
      n++;
    }
  }
  const edgeMean = edgeSum / n;
  return {
    brightness: Math.round(brightness),
    contrast: Math.round(Math.sqrt(spread / gray.length)),
    sharpness: Math.round(edgeSquares / n - edgeMean * edgeMean),
    readWidth,
    readHeight,
    readFull: url === candidate.url,
  };
}

// Set on School Vault's starter photos (all sharp and bright) and blurred copies of them: sharp
// photos measure 450 to 3,500, blurred ones 100 to 330; good photos are 115 to 175 bright.
const BLURRY = 250;
const SOFT = 450;
const SHARP = 700;

/** Adds the photo checks to a candidate's score and reasons, and keeps them in `checks`. */
export function applyChecks(candidate, m) {
  if (!m) return candidate;
  // A photo read in full tells its real size, when the source didn't (school websites).
  if (m.readFull && (!candidate.width || !candidate.height)) {
    candidate.width = m.readWidth;
    candidate.height = m.readHeight;
    rank(candidate);
  }
  const notes = [];
  let change = 0;
  if (m.brightness < 70) {
    change -= 5;
    notes.push('too dark');
  } else if (m.brightness < 100) {
    change -= 2;
    notes.push('a little dark');
  } else if (m.brightness > 215) {
    change -= 3;
    notes.push('washed out');
  } else if (m.brightness <= 195) {
    change += 2;
    notes.push('bright');
  }
  if (m.contrast < 30) {
    change -= 3;
    notes.push('flat, low contrast');
  }
  if (m.sharpness < BLURRY) {
    change -= 6;
    notes.push('blurry');
  } else if (m.sharpness < SOFT) {
    change -= 2;
    notes.push('a little soft');
  } else if (m.sharpness >= SHARP) {
    change += 2;
    notes.push('sharp');
  }
  candidate.score += change;
  candidate.reasons = [...(candidate.reasons || []), ...notes];
  candidate.checks = { brightness: m.brightness, contrast: m.contrast, sharpness: m.sharpness, notes };
  return candidate;
}
