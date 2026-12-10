/**
 * Geometry for the SCV logo (scripts/render-scv-logo.mjs): signed distance functions for the
 * letters' rounded shapes, their outlines (marching squares), and the exact distance from every
 * point to the letters, which the glow is drawn from. Logo units, y down.
 */

// ---------- signed distance functions (negative inside) ----------
export const circle = (x, y, cx, cy, r) => Math.hypot(x - cx, y - cy) - r;

/** Exact distance to the convex hull of two circles (a, ra) and (b, rb): a "comma" piece. */
export function hull2(x, y, ax, ay, ra, bx, by, rb) {
  const dx = bx - ax;
  const dy = by - ay;
  const h = Math.hypot(dx, dy);
  const vx = dx / h;
  const vy = dy / h;
  let qx = Math.abs((x - ax) * vy - (y - ay) * vx);
  const qy = (x - ax) * vx + (y - ay) * vy;
  const b = (ra - rb) / h;
  const a = Math.sqrt(1 - b * b);
  const k = -b * qx + a * qy;
  if (k < 0) return Math.hypot(qx, qy) - ra;
  if (k > a * h) return Math.hypot(qx, qy - h) - rb;
  return qx * a + qy * b - ra;
}

/** Exact distance to a capsule: the segment a-b thickened by r. */
export function capsule(x, y, ax, ay, bx, by, r) {
  const px = x - ax;
  const py = y - ay;
  const ex = bx - ax;
  const ey = by - ay;
  const t = Math.max(0, Math.min(1, (px * ex + py * ey) / (ex * ex + ey * ey)));
  return Math.hypot(px - ex * t, py - ey * t) - r;
}

/** Exact distance to a triangle. */
export function triangle(x, y, p0, p1, p2) {
  const e0x = p1[0] - p0[0], e0y = p1[1] - p0[1];
  const e1x = p2[0] - p1[0], e1y = p2[1] - p1[1];
  const e2x = p0[0] - p2[0], e2y = p0[1] - p2[1];
  const v0x = x - p0[0], v0y = y - p0[1];
  const v1x = x - p1[0], v1y = y - p1[1];
  const v2x = x - p2[0], v2y = y - p2[1];
  const cl = (t) => Math.max(0, Math.min(1, t));
  const t0 = cl((v0x * e0x + v0y * e0y) / (e0x * e0x + e0y * e0y));
  const t1 = cl((v1x * e1x + v1y * e1y) / (e1x * e1x + e1y * e1y));
  const t2 = cl((v2x * e2x + v2y * e2y) / (e2x * e2x + e2y * e2y));
  const q0x = v0x - e0x * t0, q0y = v0y - e0y * t0;
  const q1x = v1x - e1x * t1, q1y = v1y - e1y * t1;
  const q2x = v2x - e2x * t2, q2y = v2y - e2y * t2;
  const s = Math.sign(e0x * e2y - e0y * e2x);
  const dd = Math.min(q0x * q0x + q0y * q0y, q1x * q1x + q1y * q1y, q2x * q2x + q2y * q2y);
  const ss = Math.min(s * (v0x * e0y - v0y * e0x), s * (v1x * e1y - v1y * e1x), s * (v2x * e2y - v2y * e2x));
  return -Math.sqrt(dd) * Math.sign(ss);
}

/** Smooth minimum and maximum: union and intersection with rounded joins of about k. */
export function smin(a, b, k) {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - (h * h * k) / 4;
}
export const smax = (a, b, k) => -smin(-a, -b, k);

// ---------- contours: marching squares on a sampled field ----------
/**
 * Traces the zero line of `sdf` over the box [x0, x1] x [y0, y1] with grid step `step`, and
 * returns closed polygons (arrays of [x, y]), simplified to within `tolerance`.
 */
export function contours(sdf, [x0, y0, x1, y1], step, tolerance) {
  const nx = Math.ceil((x1 - x0) / step) + 1;
  const ny = Math.ceil((y1 - y0) / step) + 1;
  const v = new Float64Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) v[j * nx + i] = sdf(x0 + i * step, y0 + j * step);
  // Edge ids: horizontal edge (i, j)-(i+1, j) = 2 * (j * nx + i); vertical (i, j)-(i, j+1) = that + 1.
  const point = (id) => {
    const cell = id >> 1;
    const i = cell % nx;
    const j = (cell - i) / nx;
    const a = v[j * nx + i];
    if (id & 1) {
      const b = v[(j + 1) * nx + i];
      const t = a / (a - b);
      return [x0 + i * step, y0 + (j + t) * step];
    }
    const b = v[j * nx + i + 1];
    const t = a / (a - b);
    return [x0 + (i + t) * step, y0 + j * step];
  };
  const next = new Map();
  const link = (a, b) => next.set(a, b);
  for (let j = 0; j < ny - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const tl = v[j * nx + i] < 0, tr = v[j * nx + i + 1] < 0;
      const bl = v[(j + 1) * nx + i] < 0, br = v[(j + 1) * nx + i + 1] < 0;
      const top = 2 * (j * nx + i), left = top + 1;
      const bottom = 2 * ((j + 1) * nx + i), right = 2 * (j * nx + i + 1) + 1;
      const code = (tl ? 8 : 0) | (tr ? 4 : 0) | (br ? 2 : 0) | (bl ? 1 : 0);
      // Links follow the outline with the inside on the left (counter-clockwise in y-down space).
      switch (code) {
        case 1: link(bottom, left); break;
        case 2: link(right, bottom); break;
        case 3: link(right, left); break;
        case 4: link(top, right); break;
        case 5: {
          const centre = (v[j * nx + i] + v[j * nx + i + 1] + v[(j + 1) * nx + i] + v[(j + 1) * nx + i + 1]) / 4 < 0;
          if (centre) { link(top, left); link(bottom, right); } else { link(top, right); link(bottom, left); }
          break;
        }
        case 6: link(top, bottom); break;
        case 7: link(top, left); break;
        case 8: link(left, top); break;
        case 9: link(bottom, top); break;
        case 10: {
          const centre = (v[j * nx + i] + v[j * nx + i + 1] + v[(j + 1) * nx + i] + v[(j + 1) * nx + i + 1]) / 4 < 0;
          if (centre) { link(left, bottom); link(right, top); } else { link(left, top); link(right, bottom); }
          break;
        }
        case 11: link(right, top); break;
        case 12: link(left, right); break;
        case 13: link(bottom, right); break;
        case 14: link(left, bottom); break;
        default: break;
      }
    }
  }
  const loops = [];
  const seen = new Set();
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const ids = [];
    let id = start;
    while (id !== undefined && !seen.has(id)) {
      seen.add(id);
      ids.push(id);
      id = next.get(id);
    }
    if (ids.length > 8) loops.push(simplify(ids.map(point), tolerance));
  }
  return loops;
}

/** Douglas-Peucker on a closed loop. */
function simplify(points, tolerance) {
  // Split the loop at its two farthest-apart points, simplify both halves.
  let far = 0;
  let best = -1;
  for (let i = 0; i < points.length; i++) {
    const d = Math.hypot(points[i][0] - points[0][0], points[i][1] - points[0][1]);
    if (d > best) { best = d; far = i; }
  }
  const half = (from, to) => {
    const run = [];
    for (let i = from; ; i = (i + 1) % points.length) {
      run.push(points[i]);
      if (i === to) break;
    }
    return dp(run, tolerance);
  };
  const a = half(0, far);
  const b = half(far, 0);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}
function dp(points, tolerance) {
  if (points.length < 3) return points;
  const [ax, ay] = points[0];
  const [bx, by] = points[points.length - 1];
  const ex = bx - ax, ey = by - ay;
  const len = Math.hypot(ex, ey) || 1;
  let worst = 0;
  let at = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const d = Math.abs((points[i][0] - ax) * ey - (points[i][1] - ay) * ex) / len;
    if (d > worst) { worst = d; at = i; }
  }
  if (worst <= tolerance) return [points[0], points[points.length - 1]];
  const left = dp(points.slice(0, at + 1), tolerance);
  const right = dp(points.slice(at), tolerance);
  return [...left.slice(0, -1), ...right];
}

export const pathOf = (loops, digits = 2) =>
  loops
    .map((loop) => `M${loop.map(([x, y]) => `${+x.toFixed(digits)} ${+y.toFixed(digits)}`).join('L')}Z`)
    .join('');

// ---------- distance to the shape: exact Euclidean distance transform ----------
function edt1d(f, n, d, v, z) {
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
  }
}

/**
 * Distance (in logo units) from each sample of a w x h grid to the nearest point inside the
 * shape; 0 inside. `inside(i, j)` says whether sample (i, j) is inside.
 */
export function distanceField(w, h, inside, samplesPerUnit) {
  const INF = 1e20;
  const g = new Float64Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) g[j * w + i] = inside(i, j) ? 0 : INF;
  const n = Math.max(w, h);
  const f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  for (let i = 0; i < w; i++) {
    for (let j = 0; j < h; j++) f[j] = g[j * w + i];
    edt1d(f, h, d, v, z);
    for (let j = 0; j < h; j++) g[j * w + i] = d[j];
  }
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) f[i] = g[j * w + i];
    edt1d(f, w, d, v, z);
    for (let i = 0; i < w; i++) g[j * w + i] = d[i];
  }
  for (let k = 0; k < g.length; k++) g[k] = g[k] === 0 ? 0 : Math.max(0, (Math.sqrt(g[k]) - 0.5) / samplesPerUnit);
  return g;
}
