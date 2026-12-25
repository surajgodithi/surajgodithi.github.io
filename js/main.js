import { createRenderer } from './gl.js';
import { createSteps } from './steps.js';
import {
  flowOrder, pack, nameLayout, scatterLayout, cellsLayout, twoCellsLayout, patchLayout, restPatches, startSlide, finishSwaps, placePatches, moran,
  volcanoLayout, volcanoAt, newLesion, scanLayout, capsuleLayout,
} from './layouts.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = (t) => t * t * (3 - 2 * t);
const calm = matchMedia('(prefers-reduced-motion: reduce)');

/* ---------- Page state ---------- */

const LAB = { // how each section's dots are drawn
  he: { halo: 0.13, glow: 0 }, if: { halo: 0.05, glow: 1 }, pap: { halo: 0.05, glow: 0 }, ihc: { halo: 0, glow: 0 },
  tri: { halo: 0, glow: 0 }, ct: { halo: 0, glow: 0 }, eos: { halo: 0, glow: 0 },
};
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.trim().slice(i, i + 2), 16) / 255);

const sections = $$('.stain').map((el) => {
  const cs = getComputedStyle(el);
  const name = Object.keys(LAB).find((k) => el.classList.contains(k));
  return {
    id: el.id, el, fig: $('.fig', el), ink: cs.getPropertyValue('--ink'), groundHex: cs.getPropertyValue('--ground').trim(),
    stain: { ...LAB[name], ground: rgb(cs.getPropertyValue('--ground')), fibre: rgb(cs.getPropertyValue('--fibre')) },
  };
});
const section = (id) => sections.find((s) => s.id === id);

const view = { pert: 'flow', mix: $('#mix').value / 1000, lesion: newLesion(() => 0.62) };
// The HER2 slider: which way it is going (1 or -1), how far it got that way, and any catching up the dots have to do.
const mix = { resting: true, dir: 1, far: 0, start: 0, ms: 0, timer: 0 };
let genes = [];
let renderer = null;
let steps = null;
let N = 0;
let W = 0;
let H = 0;

/* ---------- Building and changing layouts ---------- */

function points(id) {
  const s = section(id);
  const w = s.fig.clientWidth;
  const h = s.fig.clientHeight;
  switch (id) {
    case 'top': return nameLayout(N, s.fig.getBoundingClientRect(), $('h1'));
    case 'pertflow': return cellsLayout(N, w, h, view.pert);
    case 'lung': return twoCellsLayout(N, $$('.cell', s.fig).map((c) => [c.offsetLeft + c.offsetWidth / 2, c.offsetTop + c.offsetHeight / 2, c.offsetWidth * 0.485]));
    case 'her2': return patchLayout(N, w, h);
    case 'repurposing': return volcanoLayout(genes, w, h);
    case 'scans': return scanLayout(N, w, h, view.lesion);
    default: return capsuleLayout(N, w, h);
  }
}

function build(id) {
  const s = section(id);
  const pts = points(id);
  s.order = flowOrder(pts);
  s.now = pack(pts, s.order);
  if (id === 'her2') {
    restPatches(pts, view.mix, mix.dir, s.points);
    s.points = pts;
    Object.assign(mix, { resting: true, ms: 0 });
    drawMix(performance.now());
    return;
  }
  s.tween = null;
  renderer.upload(id, s.now.pos, s.now.col);
}

// Move a section's dots to its new state without changing which dot is which.
function change(id, ms) {
  const s = section(id);
  if (!s.order) return;
  const to = pack(points(id), s.order);
  if (calm.matches) ms = 0;
  s.tween = { from: { pos: s.now.pos.slice(), col: s.now.col.slice() }, to, start: performance.now(), ms };
}

function stepTween(s, now) {
  const { from, to, start, ms } = s.tween;
  const t = ms ? clamp((now - start) / ms, 0, 1) : 1;
  const { pos, col } = s.now;
  for (let i = 0; i < N; i++) {
    const lag = ((i * 0.618034) % 1) * 0.35;
    const k = ease(clamp((t - lag) / 0.65, 0, 1));
    for (let j = i * 3; j < i * 3 + 3; j++) pos[j] = from.pos[j] + (to.pos[j] - from.pos[j]) * k;
    for (let j = i * 4; j < i * 4 + 4; j++) col[j] = from.col[j] + (to.col[j] - from.col[j]) * k;
  }
  renderer.upload(s.id, pos, col);
  if (t >= 1) s.tween = null;
}

/* ---------- Frame loop ---------- */

const mouse = { x: 0, y: 0, dx: 0, dy: 0, bx: 0, by: 0, seen: false };
const shock = { x: 0, y: 0, at: -1e9 };
let introAt = null;

// How far the cursor is carrying dots right now: follows its speed, fades to nothing when it stops.
function brush(now) {
  const dt = clamp((now - (brush.last ?? now)) / 1000, 0.001, 0.05);
  brush.last = now;
  const speed = Math.hypot(mouse.dx, mouse.dy) / dt;
  const pull = calm.matches || !speed ? 0 : (26 * (1 - Math.exp(-speed / 900))) / (speed * dt);
  const follow = 1 - Math.exp(-dt * (speed ? 14 : 5));
  mouse.bx += (mouse.dx * pull - mouse.bx) * follow;
  mouse.by += (mouse.dy * pull - mouse.by) * follow;
  mouse.dx = 0;
  mouse.dy = 0;
  return [mouse.bx, mouse.by];
}

const texts = $$('.copy, .intro');

function frame(now) {
  requestAnimationFrame(frame);
  steps.tick(now);
  const tops = sections.map((s) => s.el.getBoundingClientRect().top);
  let b = tops.findIndex((t) => t > 0 && t < H);
  const moving = b > 0;
  const a = moving ? b - 1 : Math.max(0, tops.findLastIndex((t) => t <= 0));
  if (!moving) b = a;
  const A = sections[a];
  const B = sections[b];
  const p = moving ? 1 - tops[b] / H : 0;
  let t = clamp((p - 0.06) / 0.86, 0, 1);
  if (calm.matches) t = t < 0.5 ? 0 : 1;

  for (const s of new Set([A, B])) {
    if (s.tween) stepTween(s, now);
    if (s.id === 'her2' && mix.ms) drawMix(now);
  }

  const f = {
    a: A.id, b: B.id, t, time: calm.matches ? 0 : now / 1000, scroll: scrollY * 0.35,
    line: moving ? tops[b] : H * 4, amp: Math.sin(Math.PI * clamp(p, 0, 1)) ** 0.5,
    stainA: A.stain, stainB: B.stain, wobble: calm.matches ? 0 : A.id === 'scans' ? 0.25 : 0.9,
    mouse: [mouse.x, mouse.y], brush: brush(now),
    shock: [shock.x, shock.y, calm.matches ? 99 : (now - shock.at) / 1000],
  };
  const ra = A.fig.getBoundingClientRect();
  const rb = B.fig.getBoundingClientRect();
  f.offA = [ra.left, ra.top];
  f.offB = [rb.left, rb.top];

  if (introAt !== null && a === 0 && !moving) {
    const k = clamp((now - introAt) / 2100, 0, 1);
    Object.assign(f, { a: 'scatter', colourA: 'top', offA: [0, 0], t: k });
    if (k >= 1) introAt = null;
  } else if (moving) introAt = null;
  renderer.draw(f);

  // The menu steps aside whenever text would pass behind it.
  const away = texts.some((el) => {
    const r = el.getBoundingClientRect();
    return r.top < 58 && r.bottom > 0;
  });
  $('#bar').classList.toggle('away', away);
  A.fig.style.setProperty('--show', moving ? clamp(1 - p * 5, 0, 1) : 1);
  if (moving) B.fig.style.setProperty('--show', clamp((p - 0.82) / 0.16, 0, 1));
  const under = sections[Math.max(0, tops.findLastIndex((y) => y <= 34))];
  if (under !== frame.under) {
    frame.under = under;
    $('#bar').style.setProperty('--ink', under.ink);
    $('#bar').classList.toggle('home', under.id === 'top');
    $('meta[name=theme-color]').content = under.groundHex;
  }
}

/* ---------- Pointer: push the dots, or send a shock ---------- */

addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'mouse') return;
  if (mouse.seen) {
    mouse.dx += e.clientX - mouse.x;
    mouse.dy += e.clientY - mouse.y;
  }
  Object.assign(mouse, { x: e.clientX, y: e.clientY, seen: true });
});
document.documentElement.addEventListener('pointerleave', () => { mouse.seen = false; });
addEventListener('click', (e) => {
  if (!e.target.closest('a, button, input, label')) Object.assign(shock, { x: e.clientX, y: e.clientY, at: performance.now() });
});

/* ---------- PertFlow ---------- */

const PERT_SAY = {
  start: 'These cells haven’t been touched yet. Both predictions start from here.',
  same: 'The simple baseline moves every cell by the same amount, so the cloud keeps its shape.',
  flow: 'PertFlow adjusts each cell separately. Some move a long way and some barely respond.',
};
$('#pert-say').textContent = PERT_SAY.flow;
$$('.pick button').forEach((btn) => btn.addEventListener('click', () => {
  view.pert = btn.dataset.mode;
  $$('.pick button').forEach((o) => o.setAttribute('aria-pressed', o === btn));
  $('#pert-say').textContent = PERT_SAY[view.pert];
  $('#pert-tag').hidden = view.pert === 'start';
  change('pertflow', 1500);
}));

/* ---------- Lung targets ---------- */

const MODEL_GENES = {
  FAM83A: 'FAM83A is a known lung cancer oncogene. Deleting it moved nearly every cell that expressed it toward normal, about 11 times the noise floor.',
  HMGA1: 'HMGA1 is the only model hit that cancer cells also depend on. But other cancer types need it just as much, so it isn’t a selective target.',
  PRSS2: 'PRSS2 was the model’s top hit, at 21 times the noise floor. No outside evidence backs it up yet.',
  XDH: 'XDH is much higher in lung tumors, but cancer cells survive without it. That makes it a marker, not a target.',
  CXCL14: 'CXCL14 is raised in lung tumors, but cancer cells survive without it. That makes it a marker, not a target.',
  GDF15: 'GDF15 moved 98% of its cells toward normal, but no outside evidence supports it yet.',
};
const NEED_GENES = {
  KRAS: 'KRAS is a classic lung cancer driver with approved drugs, sotorasib and adagrasib. The model never flagged it.',
  CDK4: 'CDK4 drives cell division and is the target of drugs like palbociclib. The model never flagged it.',
  UXS1: 'UXS1 is a less-studied metabolic gene that passed the strictest version of the screen, alongside KRAS and CDK4.',
  CCND1: 'CCND1 works with CDK4 to push cells into dividing. It appears once the thresholds are relaxed.',
  TYMS: 'TYMS is an established chemotherapy target. Finding it is a good sign the screen works.',
  ITGAV: 'ITGAV appears once the thresholds are relaxed, among 21 genes in total.',
};
for (const [box, set] of [['#model-genes', MODEL_GENES], ['#need-genes', NEED_GENES]]) {
  for (const [gene, text] of Object.entries(set)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = gene;
    btn.addEventListener('click', () => {
      $$('.genes button').forEach((o) => o.setAttribute('aria-pressed', o === btn));
      $('#lung-say').textContent = text;
      const r = btn.closest('.cell').getBoundingClientRect();
      Object.assign(shock, { x: r.left + r.width / 2, y: r.top + r.height / 2, at: performance.now() });
    });
    $(box).append(btn);
  }
}

/* ---------- HER2 slider ---------- */

// While the slider moves, the dots follow it directly. Once it stops, every swap that has begun
// carries on to its end, so nothing is left hanging between two places and nothing turns back.
function drawMix(now) {
  const s = section('her2');
  const left = mix.ms ? 1 - ease(clamp((now - mix.start) / mix.ms, 0, 1)) : 0;
  if (!left) mix.ms = 0;
  const { mean, I } = moran(placePatches(s.points, s.order, view.mix, mix.resting ? 0 : mix.dir, left, s.now.pos));
  renderer.upload('her2', s.now.pos, s.now.col);
  $('#mix-mean').textContent = mean.toFixed(2);
  $('#mix-moran').textContent = I.toFixed(2).replace('-', '−');
}
function settle() {
  clearTimeout(mix.timer);
  if (mix.resting) return;
  finishSwaps(section('her2').points, mix.dir);
  Object.assign(mix, { resting: true, start: performance.now(), ms: calm.matches ? 0 : 650 });
}
$('#mix').addEventListener('input', (e) => {
  const { points } = section('her2');
  const v = (view.mix = e.target.value / 1000);
  if (!points) return;
  // A hand wobbles as it lets go, so only a move back of more than 1.5% counts as turning around.
  const turned = v === 0 || v === 1 ? mix.dir !== (v ? 1 : -1) : (mix.far - v) * mix.dir > 0.015;
  if (turned) mix.dir = -mix.dir;
  mix.far = turned ? v : mix.dir * Math.max(mix.far * mix.dir, v * mix.dir);
  if (turned || mix.resting) {
    startSlide(points, v, mix.dir, mix.resting);
    Object.assign(mix, { resting: false, start: performance.now(), ms: calm.matches ? 0 : 180 });
  }
  drawMix(performance.now());
  clearTimeout(mix.timer);
  if (calm.matches) {
    settle();
    drawMix(performance.now());
  } else mix.timer = setTimeout(settle, 250);
});
$('#mix').addEventListener('change', settle);

/* ---------- Volcano: names on the real genes ---------- */

const volcano = $('#volcano');
const NAMED = { OTOP2: 'e', BEST4: 'w', AQP8: 'e', KRT80: 'w', ETV4: 'e', MMP7: 'e' };
function labelGenes() {
  $$('.gene', volcano).forEach((g) => g.remove());
  for (const g of genes) {
    if (!(g.name in NAMED) || (g.name === 'MMP7' && volcano.clientWidth < 500)) continue;
    const [x, y] = volcanoAt(volcano.clientWidth, volcano.clientHeight, g.fc, g.conf);
    const tag = document.createElement('span');
    tag.className = NAMED[g.name] === 'w' ? 'gene west' : 'gene';
    tag.textContent = g.name;
    tag.style.left = `${x}px`;
    tag.style.top = `${y}px`;
    volcano.append(tag);
  }
}
function pointAtGene(e) {
  const box = volcano.getBoundingClientRect();
  const x = e.clientX - box.left;
  const y = e.clientY - box.top;
  let best = null;
  let near = 26 ** 2;
  for (const g of genes) {
    const [gx, gy] = volcanoAt(box.width, box.height, g.fc, g.conf);
    const d = (gx - x) ** 2 + (gy - y) ** 2;
    if (d < near) { near = d; best = { g, gx, gy }; }
  }
  const tip = $('#tip');
  tip.hidden = !best;
  if (!best) return;
  const name = document.createElement('b');
  name.textContent = best.g.name;
  const times = 2 ** Math.abs(best.g.fc);
  const text = best.g.conf < -Math.log10(0.05) ? 'No clear difference' : `${times.toFixed(times < 10 ? 1 : 0)}× ${best.g.fc > 0 ? 'higher' : 'lower'} in tumor`;
  tip.replaceChildren(name, text);
  tip.style.left = `${clamp(best.gx, 70, box.width - 70)}px`;
  tip.style.top = `${best.gy}px`;
}
volcano.addEventListener('pointermove', pointAtGene);
volcano.addEventListener('pointerdown', pointAtGene);
volcano.addEventListener('pointerleave', () => { $('#tip').hidden = true; });

/* ---------- Box the bleed ---------- */

const START = { x: 0.14, y: 0.1, w: 0.72, h: 0.8 };
let box = { ...START };
let moves = 0;
let done = false;

function overlap(p, q) {
  const w = Math.max(0, Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x));
  const h = Math.max(0, Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y));
  return (w * h) / (p.w * p.h + q.w * q.h - w * h);
}
function place(el, r) {
  const fig = $('#scan');
  const side = Math.min(fig.clientWidth, fig.clientHeight);
  el.style.left = `${(fig.clientWidth - side) / 2 + r.x * side}px`;
  el.style.top = `${(fig.clientHeight - side) / 2 + r.y * side}px`;
  el.style.width = `${r.w * side}px`;
  el.style.height = `${r.h * side}px`;
}
function resize(b, kw, kh) {
  const w = clamp(b.w * kw, 0.05, 1);
  const h = clamp(b.h * kh, 0.05, 1);
  return { x: b.x + (b.w - w) / 2, y: b.y + (b.h - h) / 2, w, h };
}
const ACTS = {
  left: (b) => ({ ...b, x: b.x - b.w * 0.15 }),
  right: (b) => ({ ...b, x: b.x + b.w * 0.15 }),
  up: (b) => ({ ...b, y: b.y - b.h * 0.15 }),
  down: (b) => ({ ...b, y: b.y + b.h * 0.15 }),
  in: (b) => resize(b, 0.8, 0.8),
  out: (b) => resize(b, 1.25, 1.25),
  thin: (b) => resize(b, 0.85, 1),
  short: (b) => resize(b, 1, 0.85),
};
function drawBoxes() {
  place($('#guess'), box);
  place($('#truth'), view.lesion);
}
function verdict(score) {
  if (score >= 0.7) return 'That’s a tight box.';
  if (score >= 0.5) return 'That counts as a find, but it’s loose.';
  if (score > 0) return 'You found it, but that box is too loose to be useful.';
  return 'You missed it.';
}
$('.pad').addEventListener('click', (e) => {
  const act = e.target.dataset.act;
  if (!act) return;
  if (act === 'stop') {
    if (done) {
      view.lesion = newLesion();
      box = { ...START };
      moves = 0;
      change('scans', 700);
      $('#scan-say').textContent = 'New scan. Fit the box tightly, then stop.';
    } else {
      const score = overlap(box, view.lesion);
      $('#scan-say').textContent = `${Math.round(score * 100)}% overlap in ${moves} ${moves === 1 ? 'move' : 'moves'}. ${verdict(score)}`;
    }
    done = !done;
    $('#truth').hidden = !done;
    e.target.textContent = done ? 'Try a new scan' : 'Stop here';
    $$('.pad button:not(.go)').forEach((b) => { b.disabled = done; });
  } else {
    const next = ACTS[act](box);
    box = { ...next, x: clamp(next.x, 0, 1 - next.w), y: clamp(next.y, 0, 1 - next.h) };
    moves += 1;
    $('#scan-say').textContent = `${moves} ${moves === 1 ? 'move' : 'moves'} so far.`;
  }
  drawBoxes();
});

/* ---------- Start ---------- */

function layoutAll() {
  W = document.documentElement.clientWidth;
  H = innerHeight;
  renderer.resize(W, H);
  sections.forEach((s) => build(s.id));
  const sc = pack(scatterLayout(N, W, H), Array.from({ length: N }, (_, i) => i));
  renderer.upload('scatter', sc.pos, sc.col);
  labelGenes();
  drawBoxes();
}

async function start() {
  const font = Promise.race([
    document.fonts.load('100px "Dela Gothic One"', 'Suraj Godithi'),
    new Promise((r) => setTimeout(r, 3000)),
  ]).catch(() => {});
  const raw = await fetch('data/genes.json').then((r) => { if (!r.ok) throw new Error(`genes.json: ${r.status}`); return r.json(); });
  await font;
  const names = raw.s.split(' ');
  genes = raw.x.map((x, i) => ({ fc: x / 100, conf: raw.y[i] / 100, name: names[i] }));
  N = genes.length;
  renderer = createRenderer($('#slide'), N);
  if (!renderer) throw new Error('WebGL2 is not available');
  layoutAll();
  if (!calm.matches && scrollY < 10) introAt = performance.now();
  document.fonts.ready.then(() => build('top'));

  steps = createSteps(sections.map((s) => s.el));
  let wait;
  addEventListener('resize', () => {
    steps.realign();
    clearTimeout(wait);
    wait = setTimeout(() => {
      // Phones fire resize when the address bar hides; only a new width needs new layouts.
      if (document.documentElement.clientWidth !== W || Math.abs(innerHeight - H) > 140) layoutAll();
      else { H = innerHeight; renderer.resize(W, H); }
    }, 120);
  });
  $('#slide').addEventListener('webglcontextlost', () => document.documentElement.classList.add('no-gl'));
  requestAnimationFrame(frame);
}

start().catch((err) => {
  console.error(err);
  document.documentElement.classList.add('no-gl');
});
