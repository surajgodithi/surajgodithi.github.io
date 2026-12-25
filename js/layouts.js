// Where every dot goes in each section. A layout is { pos, col }:
//   pos  Float32Array  x, y, diameter  (px, relative to the section's .fig box)
//   col  Uint8Array    r, g, b, a
// Every layout is sorted the same way (columns left to right, then top to bottom), so dot number
// k sits in roughly the same part of the picture each time and the clouds flow instead of scramble.

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const gauss = (r) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(6.28318 * r());
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

// points: array of [x, y, size, [r,g,b], alpha]. Returns the shared ordering.
export function flowOrder(points) {
  const n = points.length;
  const strips = 44;
  const byX = Array.from({ length: n }, (_, i) => i).sort((a, b) => points[a][0] - points[b][0]);
  const out = [];
  for (let s = 0; s < strips; s++) {
    const part = byX.slice(Math.floor((s * n) / strips), Math.floor(((s + 1) * n) / strips));
    out.push(...part.sort((a, b) => points[a][1] - points[b][1]));
  }
  return out;
}

export function pack(points, order) {
  const pos = new Float32Array(order.length * 3);
  const col = new Uint8Array(order.length * 4);
  order.forEach((k, i) => {
    const [x, y, s, c, a] = points[k];
    pos.set([x, y, s], i * 3);
    col.set([c[0], c[1], c[2], a * 255], i * 4);
  });
  return { pos, col };
}

// Exactly n evenly spread points inside a mask function, on a jittered grid.
function fill(n, w, h, inside, r, jitter = 0.8) {
  let area = 0;
  const probe = Math.max(2, Math.sqrt((w * h) / 60000));
  for (let y = probe / 2; y < h; y += probe) for (let x = probe / 2; x < w; x += probe) if (inside(x, y)) area += probe * probe;
  let step = Math.sqrt(area / n);
  let pts = [];
  if (!(step > 0)) return { pts: Array.from({ length: n }, () => [w / 2, h / 2]), step: 1 }; // nothing to fill yet
  for (let tries = 0; tries < 12; tries++) {
    pts = [];
    for (let y = step / 2; y < h; y += step) {
      for (let x = step / 2; x < w; x += step) {
        const px = x + (r() - 0.5) * step * jitter;
        const py = y + (r() - 0.5) * step * jitter;
        if (inside(px, py)) pts.push([px, py]);
      }
    }
    if (pts.length >= n) break;
    step *= 0.992;
  }
  while (pts.length > n) pts.splice(Math.floor(r() * pts.length), 1);
  while (pts.length < n) pts.push([...(pts[Math.floor(r() * pts.length)] || [w / 2, h / 2])]);
  return { pts, step };
}

/* ---------- Hero: the name, as stained nuclei ---------- */

export function nameLayout(n, box, h1) {
  const r = rng(7);
  const cv = document.createElement('canvas');
  cv.width = Math.ceil(box.width);
  cv.height = Math.ceil(box.height);
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const cs = getComputedStyle(h1);
  ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  ctx.letterSpacing = cs.letterSpacing === 'normal' ? '0px' : cs.letterSpacing;
  ctx.textBaseline = 'alphabetic';
  for (const line of h1.querySelectorAll('span')) {
    const b = line.getBoundingClientRect();
    const m = ctx.measureText(line.textContent);
    // Text sits centred in its line box, as CSS places it
    const tall = b.height / line.offsetHeight; // phones stretch the name upward
    const base = (line.offsetHeight + m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2;
    ctx.setTransform(1, 0, 0, tall, b.left - box.left, b.top - box.top);
    ctx.fillText(line.textContent, 0, base);
  }
  const data = ctx.getImageData(0, 0, cv.width, cv.height).data;
  const inside = (x, y) => x >= 0 && y >= 0 && x < cv.width && y < cv.height && data[((y | 0) * cv.width + (x | 0)) * 4 + 3] > 120;
  const { pts, step } = fill(n, cv.width, cv.height, inside, r, 0.7);
  const dark = hex('#2a1763');
  const mid = hex('#5b35a8');
  const hot = hex('#c21a63');
  return pts.map(([x, y]) => {
    const k = r();
    const c = k > 0.94 ? hot : mix(dark, mid, r() * r());
    return [x, y, step * (1.05 + r() * 0.55), c, 0.94];
  });
}

export function scatterLayout(n, w, h) {
  const r = rng(3);
  const c = hex('#2a1763');
  return Array.from({ length: n }, () => [r() * w * 1.1 - w * 0.05, r() * h * 1.1 - h * 0.05, 2 + r() * 3, c, 0.9]);
}

/* ---------- PertFlow: one population, two kinds of prediction (illustrative) ---------- */

export function cellsLayout(n, w, h, mode) {
  const r = rng(20261212);
  const u = Math.min(w / 6.6, h / 5.4);
  const dot = clamp(u / 118, 0.5, 1.1);
  const blue = hex('#6b83cf');
  const orange = hex('#dd8350');
  const shift = [2.35, -1.3];
  const len = Math.hypot(...shift);
  const ux = shift[0] / len;
  const uy = shift[1] / len;
  const half = n >> 1;
  const base = [];
  for (let i = 0; i < half; i++) {
    const a = gauss(r);
    const b = gauss(r);
    base.push([0.62 * a, 0.5 * b - 0.12 * a]);
  }
  const at = ([x, y], s, c, al) => [w * 0.29 + x * u, h * 0.64 + y * u, s, c, al];
  const out = base.map((p) => at(p, (4 + r() * 6) * dot, blue, 0.62));
  for (let i = half; i < n; i++) {
    const p = base[i - half] || base[0];
    const along = p[0] * ux + p[1] * uy;
    const across = -p[0] * uy + p[1] * ux;
    let q = p;
    if (mode === 'same') q = [p[0] + shift[0], p[1] + shift[1]];
    if (mode === 'flow') {
      // Trailing cells barely respond, the rest respond more the further along they start.
      const wake = 1 / (1 + Math.exp(-(along + 0.42 + 0.16 * gauss(r)) * 6));
      const go = 0.15 + wake * (2.35 + 0.75 * along);
      const side = across * (0.9 + 0.35 * wake * along) + wake * 0.5 * Math.sin(along * 2.2);
      q = [p[0] + go * ux - (side - across) * uy, p[1] + go * uy + (side - across) * ux];
    }
    out.push(at(q, (4 + r() * 6) * dot, orange, 0.62));
  }
  return out;
}

/* ---------- Lung targets: two lists that never touch, drawn as two cells ---------- */

export function twoCellsLayout(n, circles) {
  const r = rng(131907);
  const cols = [hex('#e2541b'), hex('#0c5a5e')];
  const pale = [hex('#f08a4b'), hex('#3b8f8d')];
  return Array.from({ length: n }, (_, i) => {
    const k = i % 2;
    const [cx, cy, R] = circles[k];
    const a = r() * 6.28318;
    const wob = 1 + 0.012 * Math.sin(a * 3 + k * 2) + 0.02 * Math.sin(a * 5 + k) + 0.012 * Math.sin(a * 8 + k);
    if (r() < 0.62) {
      const d = R * wob * (0.965 + 0.022 * gauss(r));
      return [cx + Math.cos(a) * d, cy + Math.sin(a) * d, R * (0.012 + r() * 0.014) + 1, cols[k], 0.9];
    }
    const d = R * wob * Math.sqrt(r()) * 0.93;
    return [cx + Math.cos(a) * d, cy + Math.sin(a) * d, R * 0.008 + r() * 1.6, pale[k], 0.42];
  });
}

/* ---------- HER2: a 14 x 14 stain map whose squares can be shuffled ---------- */

export const GRID = 14;

const clumped = (() => {
  const v = [];
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const blob = (cx, cy, sx, sy) => Math.exp(-(((x - cx) / sx) ** 2) - ((y - cy) / sy) ** 2);
      const s = 1.15 * blob(4.2, 3.4, 3.4, 2.6) + 0.95 * blob(10.6, 9.6, 1.9, 2.9) + 0.55 * blob(3, 11.4, 1.5, 1.3);
      v.push(clamp((s - 0.24) * 1.35, 0, 1));
    }
  }
  return v;
})();

// Every square trades places with one partner, so any set of finished trades still fills the grid.
// partner[k] = the square that k swaps with; turn[k] = when that swap comes up, from 0 to 1.
const { partner, turn } = (() => {
  const r = rng(1242); // a shuffle that breaks up all three patches
  const order = Array.from({ length: GRID * GRID }, (_, i) => [r(), i]).sort((a, b) => a[0] - b[0]).map((s) => s[1]);
  const partner = [];
  const turn = [];
  for (let i = 0; i < order.length; i += 2) {
    const [a, b] = [order[i], order[i + 1]];
    partner[a] = b;
    partner[b] = a;
    turn[a] = turn[b] = (i + 2) / order.length;
  }
  return { partner, turn };
})();

// Global Moran's I, queen neighbours, row-standardised weights (as in the project).
export function moran(values) {
  const m = values.reduce((a, b) => a + b, 0) / values.length;
  let num = 0;
  let den = 0;
  values.forEach((v, i) => {
    const x = i % GRID;
    const y = (i / GRID) | 0;
    let sum = 0;
    let k = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if ((dx || dy) && nx >= 0 && ny >= 0 && nx < GRID && ny < GRID) {
          sum += values[ny * GRID + nx] - m;
          k++;
        }
      }
    }
    num += ((v - m) * sum) / k;
    den += (v - m) ** 2;
  });
  return { mean: m, I: num / den };
}

// The map with every square in its own place, plus what the slider needs to move each dot.
export function patchLayout(n, w, h) {
  const r = rng(14);
  const side = Math.min(w, h);
  const cell = side / GRID;
  const x0 = (w - side) / 2;
  const y0 = (h - side) / 2;
  const per = Math.floor(n / (GRID * GRID));
  const k = Math.sqrt(per);
  const pale = hex('#8fa5d6');
  const tan = hex('#b8692a');
  const deep = hex('#4a200c');
  const points = Array.from({ length: n }, (_, i) => {
    const q = Math.floor(i / per) % (GRID * GRID);
    const j = i % per;
    const v = clumped[q];
    const s = partner[q];
    // Evenly spread points inside the square (an R2 sequence, started somewhere different each time)
    const jx = (q * 0.37 + j * 0.7548777) % 1;
    const jy = (q * 0.71 + j * 0.5698403) % 1;
    const c = v < 0.08 ? pale : mix(tan, deep, clamp(v * 1.15 - 0.1 + (r() - 0.5) * 0.25, 0, 1));
    const size = (cell / k) * (v < 0.08 ? 0.65 + r() * 0.4 : 1.15 + v * 0.6);
    const p = [x0 + ((q % GRID) + jx) * cell, y0 + (((q / GRID) | 0) + jy) * cell, size, c, v < 0.08 ? 0.75 : 0.95];
    p.end = [x0 + ((s % GRID) + jx) * cell, y0 + (((s / GRID) | 0) + jy) * cell];
    p.turn = turn[q];
    p.wait = turn[q] * 0.8 + r() * 0.05;
    p.stain = v;
    return p;
  });
  return Object.assign(points, { x0, y0, cell, per });
}

// How far along its swap (0 to 1) the slider alone would put a dot.
function driven(p, amount) {
  const t = clamp((amount - p.wait) / 0.15, 0, 1);
  return t * t * (3 - 2 * t);
}

// Where a dot should be now. Sliding right (dir 1) only ever moves dots forward, sliding left (dir -1)
// only back, and at rest (dir 0) they stay at `base`, which is one end of the swap or the other.
function goal(p, amount, dir) {
  if (!dir) return p.base;
  return dir > 0 ? Math.max(p.base, driven(p, amount)) : Math.min(p.base, driven(p, amount));
}

// Start sliding in a direction. `gap` is how far each dot is from its goal, to be closed smoothly.
export function startSlide(points, amount, dir, wasResting) {
  for (const p of points) {
    if (!wasResting) p.base = p.at;
    p.gap = p.at - goal(p, amount, dir);
  }
}

// Stop sliding: any swap that is partway carries on, in the direction it was going, until it is done.
export function finishSwaps(points, dir) {
  const from = dir > 0 ? 0 : 1;
  const begun = new Set(points.filter((p) => p.at !== from).map((p) => p.turn));
  for (const p of points) {
    p.base = begun.has(p.turn) ? 1 - from : from;
    p.gap = p.at - p.base;
  }
}

// Set up new points at rest, keeping the pattern the old ones showed (after a resize, say).
export function restPatches(points, amount, dir, old) {
  points.forEach((p, i) => (p.at = old ? old[i].at : driven(p, amount)));
  finishSwaps(points, dir);
}

// Place every dot with `left` (1 to 0) of its gap still to close, and measure the stain in each square as it stands.
export function placePatches(points, order, amount, dir, left, pos) {
  const { x0, y0, cell, per } = points;
  const map = new Array(GRID * GRID).fill(0);
  order.forEach((k, i) => {
    const p = points[k];
    p.at = clamp(goal(p, amount, dir) + (left && p.gap * left), 0, 1);
    const x = p[0] + (p.end[0] - p[0]) * p.at;
    const y = p[1] + (p.end[1] - p[1]) * p.at;
    pos[i * 3] = x;
    pos[i * 3 + 1] = y;
    const gx = clamp(Math.floor((x - x0) / cell + 1e-6), 0, GRID - 1);
    const gy = clamp(Math.floor((y - y0) / cell + 1e-6), 0, GRID - 1);
    map[gy * GRID + gx] += p.stain / per;
  });
  return map;
}

/* ---------- Drug repurposing: the real volcano plot ---------- */

export const VOLCANO = { x: [-7.6, 6.2], y: [-0.25, 12.1] };

export function volcanoAt(w, h, fc, conf) {
  return [((fc - VOLCANO.x[0]) / (VOLCANO.x[1] - VOLCANO.x[0])) * w, h - ((conf - VOLCANO.y[0]) / (VOLCANO.y[1] - VOLCANO.y[0])) * h];
}

export function volcanoLayout(genes, w, h) {
  const up = hex('#ff6a55');
  const down = hex('#9fd0ff');
  const none = hex('#6f8ae6');
  const cut = -Math.log10(0.05);
  const k = clamp(w / 900, 0.62, 1.15);
  return genes.map(({ fc, conf }) => {
    const [x, y] = volcanoAt(w, h, fc, conf);
    const hit = conf > cut && Math.abs(fc) > 1;
    const s = hit ? 4 + Math.min(6, Math.abs(fc)) * 0.9 : 3;
    return [x, y, s * k, hit ? (fc > 0 ? up : down) : none, hit ? 0.92 : 0.5];
  });
}

/* ---------- Brain scan: a drawn CT slice with one bleed to find ---------- */

export function newLesion(r = Math.random) {
  const side = r() < 0.5 ? -1 : 1;
  const w = 0.11 + r() * 0.09;
  const h = 0.1 + r() * 0.1;
  const cx = 0.5 + side * (0.13 + r() * 0.1);
  const cy = 0.3 + r() * 0.36;
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

export function scanLayout(n, w, h, lesion) {
  const r = rng(340);
  const side = Math.min(w, h);
  const x0 = (w - side) / 2;
  const y0 = (h - side) / 2;
  const skull = (x, y) => Math.hypot((x - 0.5) / 0.4, (y - 0.5) / 0.485);
  const { pts, step } = fill(n, side, side, (x, y) => skull(x / side, y / side) < 1, r, 0.12);
  const lx = lesion.x + lesion.w / 2;
  const ly = lesion.y + lesion.h / 2;
  return pts.map(([px, py]) => {
    const x = px / side;
    const y = py / side;
    const d = skull(x, y);
    const m = Math.abs(x - 0.5);
    let v = 0.36 + 0.07 * Math.sin(x * 46 + 5 * Math.sin(y * 17)) * Math.sin(y * 40 + 4 * Math.sin(x * 21));
    v += 0.1 * smooth(0.72, 0.86, d);
    if (m < 0.006 && Math.abs(y - 0.5) > 0.16) v = 0.62; // midline
    // Ventricles
    const ven = Math.min(
      Math.hypot((m - 0.055 - 0.05 * Math.abs(y - 0.46) * 6) / 0.03, (y - 0.4) / 0.1),
      Math.hypot((m - 0.075) / 0.026, (y - 0.58) / 0.075),
    );
    if (ven < 1) v = 0.1;
    if (d > 0.9) v = 0.03; // gap under the skull
    if (d > 0.935) v = 1;
    const a = Math.atan2(y - ly, x - lx);
    const e = Math.hypot((x - lx) / (lesion.w / 2), (y - ly) / (lesion.h / 2)) / (0.9 + 0.06 * Math.sin(a * 3 + lx * 40) + 0.05 * Math.sin(a * 5 + ly * 30));
    if (e < 1 && d < 0.9) v = 0.86 - 0.14 * e * e;
    else if (e < 1.25 && d < 0.9) v -= 0.1;
    v = clamp(v + (r() - 0.5) * 0.09, 0.02, 1);
    const g = 40 + v * 215;
    return [x0 + px, y0 + py, step * (0.55 + v * 0.75), [g, g, Math.min(255, g * 1.02)], clamp(0.25 + v, 0, 1)];
  });
}

function smooth(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/* ---------- Closing: a capsule ---------- */

export function capsuleLayout(n, w, h) {
  const r = rng(99);
  const tilt = -0.62;
  const cs = Math.cos(tilt);
  const sn = Math.sin(tilt);
  const L = Math.min(w / (0.9 * cs + 0.42), h / (0.9 * -sn + 0.44)) * 0.96;
  const R = L * 0.21;
  const flat = L / 2 - R;
  const local = (x, y) => {
    const dx = x - w / 2;
    const dy = y - h / 2;
    return [dx * cs + dy * sn, -dx * sn + dy * cs];
  };
  const { pts, step } = fill(n, w, h, (x, y) => {
    const [u, v] = local(x, y);
    const e = Math.max(0, Math.abs(u) - flat);
    if (Math.abs(u) < L * 0.006) return false; // seam
    return Math.hypot(e, v) < R * (u > 0 ? 0.955 : 1);
  }, r, 0.75);
  const dark = hex('#23124f');
  const violet = hex('#5a34ab');
  const white = hex('#fff3f6');
  const blush = hex('#f7a9c2');
  return pts.map(([x, y]) => {
    const [u, v] = local(x, y);
    const lit = Math.exp(-(((v / R + 0.48) / 0.16) ** 2)) * (Math.abs(u) < flat * 1.15 ? 1 : 0.2);
    const shade = clamp((v / R + 0.2) * 0.75, 0, 1);
    let c = u < 0 ? mix(violet, dark, clamp(shade + 0.25, 0, 1)) : mix(white, blush, shade);
    if (u < 0) c = mix(c, hex('#a98be6'), lit * 0.8);
    return [x, y, step * (1 + r() * 0.5), c, 0.96];
  });
}
