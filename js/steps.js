// Desktop scrolling. One small scroll, key press or menu link slides the page to its next stop.
// The page is moved by tick(), in the same frame that draws the dots, so text and dots stay together.
// Phones, and anyone who asked for reduced motion, keep the browser's own scrolling.

const SCREEN_MS = 1150; // time to slide one full screen
const NUDGE = 16; // how many pixels of scrolling count as meaning it
const PADDING = 32; // empty space under each section, not worth a stop of its own

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function createSteps(sections) {
  const wide = matchMedia('(min-width: 901px) and (prefers-reduced-motion: no-preference)');
  const on = () => wide.matches && (window.visualViewport?.scale ?? 1) < 1.01;
  const jump = (y) => scrollTo({ top: y, behavior: 'instant' });

  let at = scrollY; // where the page last rested
  let home = null; // the section it rests on, or is sliding to
  let move = null;

  /* ---------- Stops ---------- */

  const topOf = (el) => el.getBoundingClientRect().top + scrollY;

  // Every section top, plus extra stops inside a section too tall for the window.
  function stops() {
    const list = [];
    for (const el of sections) {
      const top = topOf(el);
      const extra = el.offsetHeight - innerHeight;
      const parts = extra > PADDING ? Math.ceil(extra / (innerHeight * 0.85)) : 0;
      for (let i = 0; i <= parts; i++) list.push(top + (parts ? (extra * i) / parts : 0));
    }
    return list;
  }
  const nearest = (y) => stops().reduce((a, b) => (Math.abs(b - y) < Math.abs(a - y) ? b : a));
  const beyond = (y, dir) => (dir > 0 ? stops().find((s) => s > y + 2) : stops().findLast((s) => s < y - 2));

  const sectionAt = (y) => sections.findLast((el) => topOf(el) <= y + 2) ?? sections[0];

  function rest(y) {
    at = y;
    home = sectionAt(y);
  }

  /* ---------- Sliding ---------- */

  // A curve that starts at a given speed and eases to a halt, so a slide can be redirected midway.
  function glide(to, from = scrollY) {
    const dist = to - from;
    if (Math.abs(dist) < 1) return;
    home = sectionAt(to);
    const ms = clamp(SCREEN_MS * Math.sqrt(Math.abs(dist) / innerHeight), 350, 2000);
    const speed = move ? move.speed * ms : dist * 0.6;
    move = { from, to, dist, ms, push: clamp(speed, -3 * Math.abs(dist), 3 * Math.abs(dist)), start: null, u: 0, speed: 0 };
  }

  function tick(now) {
    if (!move) return;
    const { from, to, dist, ms, push } = move;
    move.start ??= now - 16;
    const u = (move.u = clamp((now - move.start) / ms, 0, 1));
    move.speed = (push * (3 * u * u - 4 * u + 1) + dist * 6 * u * (1 - u)) / ms;
    if (u < 1) {
      jump(from + push * u * (1 - u) ** 2 + dist * u * u * (3 - 2 * u));
      return;
    }
    move = null;
    jump(to);
    rest(to);
  }

  function step(dir) {
    const to = beyond(move ? move.to : scrollY, dir);
    if (to !== undefined) glide(to);
  }

  /* ---------- Wheel and trackpad ---------- */

  // A trackpad keeps sending events for a second or more after the fingers lift, fading out as it goes.
  // One flick must be one step, so the fading tail is ignored until it stops or a new flick lifts it again.
  const wheel = { last: -1e9, dir: 0, sum: 0, used: false, avg: 0, peak: 0, low: 0, fading: false };

  addEventListener('wheel', (e) => {
    if (!on() || e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    e.preventDefault();
    const size = Math.abs(e.deltaY) * [1, 32, innerHeight][e.deltaMode];
    const dir = Math.sign(e.deltaY);
    if (!size) return;
    const gap = e.timeStamp - wheel.last;
    wheel.last = e.timeStamp;
    if (gap > 400 || dir !== wheel.dir) wheel.sum = 0;

    let fresh = gap > 160 || dir !== wheel.dir;
    wheel.dir = dir;
    if (!fresh) {
      wheel.avg += (size - wheel.avg) * 0.25;
      wheel.peak = Math.max(wheel.peak, wheel.avg);
      if (!wheel.fading && wheel.avg < wheel.peak * 0.6) Object.assign(wheel, { fading: true, low: wheel.avg });
      wheel.low = Math.min(wheel.low, wheel.avg);
      fresh = wheel.fading && wheel.avg > wheel.low * 1.6 + 6;
    }
    if (fresh) Object.assign(wheel, { used: false, avg: size, peak: size, low: size, fading: false });

    // Someone still scrolling steadily when the slide ends wants to keep going.
    if (wheel.used && (move || wheel.fading)) return;
    wheel.sum += size;
    if (wheel.sum < NUDGE) return;
    if (move && dir === Math.sign(move.dist) && move.u < 0.75) return;
    Object.assign(wheel, { used: true, sum: 0 });
    step(dir);
  }, { passive: false });

  /* ---------- Keyboard, links and everything else that scrolls ---------- */

  addEventListener('keydown', (e) => {
    if (!on() || e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey || e.target.closest?.('input')) return;
    const space = e.key === ' ';
    if (space && e.target.closest?.('button')) return;
    const dir = { ArrowDown: 1, PageDown: 1, ArrowUp: -1, PageUp: -1 }[e.key] ?? (space ? (e.shiftKey ? -1 : 1) : 0);
    if (!dir && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    if (dir) {
      if (!e.repeat || !move) step(dir);
    } else glide(e.key === 'Home' ? 0 : stops().at(-1));
  });

  addEventListener('click', (e) => {
    const link = e.target.closest('a[href^="#"]');
    const target = link && document.getElementById(link.hash.slice(1));
    if (!target || !on() || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (location.hash !== link.hash) history.pushState(null, '', link.hash);
    glide(topOf(target));
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
  });

  // Tabbing to something off screen: slide to the stop that shows it. Only right after a Tab press, because
  // coming back to the window also fires focusin, on whatever was clicked last.
  let tabbing = false;
  addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    tabbing = true;
    setTimeout(() => { tabbing = false; });
  });
  addEventListener('focusin', (e) => {
    if (!tabbing || !on() || !sections.some((el) => el !== e.target && el.contains(e.target))) return;
    const r = e.target.getBoundingClientRect();
    const top = r.top + scrollY;
    const y = move ? move.to : at;
    if (top >= y && top + r.height <= y + innerHeight) return;
    const from = move ? scrollY : at;
    jump(from);
    glide(nearest(top + r.height / 2 - innerHeight / 2), from);
  });

  // Dragging the scrollbar, touch, or find-in-page can stop between two sections.
  function settle() {
    if (!on() || move) return;
    const gone = scrollY - at;
    let to = nearest(scrollY);
    if (Math.abs(to - at) < 2 && Math.abs(gone) > innerHeight * 0.12) to = beyond(at, Math.sign(gone)) ?? to;
    if (Math.abs(to - scrollY) < 2) rest(to);
    else glide(to);
  }
  if ('onscrollend' in window) addEventListener('scrollend', settle);
  else {
    let timer;
    addEventListener('scroll', () => { clearTimeout(timer); timer = setTimeout(settle, 180); }, { passive: true });
  }

  // A resized window changes every section's height: stay on the same section.
  function realign() {
    move = null;
    if (!on()) home = null;
    else if (home) {
      const y = topOf(home);
      jump(y);
      rest(y);
    } else settle();
  }

  settle();
  return { tick, realign };
}
