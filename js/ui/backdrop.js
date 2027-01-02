// Port of Ambient.java, Glow.java and ImageLoader.average(): the background is two soft pools of light,
// the screen's colour at the top left and a neighbouring one at the bottom right, over near-black (or
// near-white). It starts at the section's resting colour and cross-fades (700 ms) to the main colour of whatever artwork has focus.
//
// Each new colour is a layer of its own that fades in over the last (the graphics chip does that, not
// a repaint of 1920x1080 every frame). What's on the screen is never repainted: that is a flash.
import { colors, isDark, accelDecel } from './theme.js';

/** Resting colours per section (Ambient.java:21-22). Keys are the Tizen route names. */
export const SECTION_COLORS = {
  home: 0x2A2F7A, live: 0x0F5C66, movies: 0x6A1F4A, series: 0x1F4E8C, search: 0x4A2A80, settings: 0x30358A,
};
export const FALLBACK = 0x3A3F52; // ImageLoader.average() when nothing usable is found
export const FADE_MS = 700;
export const TINT_DELAY_MS = 200; // tint() waits this long for focus to rest before touching the image
const LRU_MAX = 600;

// ------------------------------------------------------------ colour maths (pure, tested)

const rgb = (c) => [(c >> 16) & 255, (c >> 8) & 255, c & 255];
const pack = (r, g, b) => ((r & 255) << 16) | ((g & 255) << 8) | (b & 255);
export const hex = (c) => `#${(c & 0xFFFFFF).toString(16).padStart(6, '0')}`;

/** android.graphics.Color.colorToHSV */
export function toHsv(c) {
  const [r, g, b] = rgb(c).map((v) => v / 255);
  const max = Math.max(r, g, b); const min = Math.min(r, g, b); const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, max === 0 ? 0 : d / max, max];
}

/** android.graphics.Color.HSVToColor */
export function fromHsv(h, s, v) {
  const c = v * s; const x = c * (1 - Math.abs(((h / 60) % 2) - 1)); const m = v - c;
  let r = 0; let g = 0; let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return pack(Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255));
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Ambient.tone(): any colour -> a rich-but-calm background tone for the theme. */
export function tone(c, dark = isDark()) {
  let [h, s] = toHsv(c);
  if (s < 0.12) { h = 228; s = 0.30; }
  if (dark) return fromHsv(h, clamp(Math.max(s * 1.25, 0.35), 0.35, 0.85), h > 35 && h < 95 ? 0.42 : 0.56); // yellows look far brighter than blues
  return fromHsv(h, clamp(s * 0.55, 0.10, 0.32), 0.97);
}

/** Ambient.mix(): integer channel lerp (truncating, like the Java cast). */
export function mix(a, b, t) {
  const A = rgb(a); const B = rgb(b);
  return pack(...A.map((v, i) => Math.trunc(v + (B[i] - v) * t)));
}

/** Glow.partner(): the second pool's colour, further round the wheel and quieter. */
export function partner(c, dark = isDark()) {
  const [h, s, v] = toHsv(c);
  const hue = (h + (h < 80 ? 302 : 58)) % 360; // warm colours go towards rose, not green
  return dark ? fromHsv(hue, s, v * 0.86) : fromHsv(hue, s * 0.8, v);
}

/** A pool of light with no visible edge (a smooth step from its middle to nothing). */
function pool(c, x, y, rx, ry) {
  const [r, g, b] = rgb(c);
  const at = [[1, 0], [0.9, 20], [0.65, 40], [0.35, 60], [0.1, 80], [0, 100]].map(([a, p]) => `rgba(${r},${g},${b},${a}) ${p}%`);
  return `radial-gradient(${rx}% ${ry}% at ${x}% ${y}%, ${at.join(', ')})`;
}

export function gradient(top) {
  return `${pool(top, 14, 6, 80, 100)}, ${pool(partner(top), 90, 74, 62, 80)}, ${hex(colors().BG)}`;
}

/**
 * ImageLoader.average() over RGBA pixel data (already scaled to 12x12): skip alpha < 128,
 * weight pixels by S*V ignoring greys/whites/blacks (S < .18 or V < .12), else plain average.
 */
export function dominant(data) {
  let r = 0; let g = 0; let bl = 0; let n = 0; let ar = 0; let ag = 0; let ab = 0; let an = 0;
  for (let i = 0; i + 3 < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const pr = data[i]; const pg = data[i + 1]; const pb = data[i + 2];
    ar += pr; ag += pg; ab += pb; an++;
    const [, s, v] = toHsv(pack(pr, pg, pb));
    if (s < 0.18 || v < 0.12) continue;
    const w = s * v;
    r += Math.trunc(pr * w * 100); g += Math.trunc(pg * w * 100); bl += Math.trunc(pb * w * 100);
    n += Math.trunc(w * 100);
  }
  if (n > 0) return pack(Math.trunc(r / n), Math.trunc(g / n), Math.trunc(bl / n));
  if (an > 0) return pack(Math.trunc(ar / an), Math.trunc(ag / an), Math.trunc(ab / an));
  return FALLBACK;
}

/** ARGB lerp, as ArgbEvaluator. */
export function lerp(a, b, t) {
  const A = rgb(a); const B = rgb(b);
  return pack(...A.map((v, i) => Math.round(v + (B[i] - v) * t)));
}

// ------------------------------------------------------------ image -> colour (browser only)

const cache = new Map(); // LRU of url -> colour
const failed = new Set();

function remember(url, c) {
  cache.delete(url);
  cache.set(url, c);
  if (cache.size > LRU_MAX) cache.delete(cache.keys().next().value);
}

/**
 * Default sampler: fetch the image as a Blob (a provider <img> would taint the canvas), draw it at
 * 12x12 and read the pixels. Rejects on any failure.
 */
async function sampleUrl(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  const small = (pic) => {
    const cv = document.createElement('canvas');
    cv.width = 12; cv.height = 12;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(pic, 0, 0, 12, 12);
    return ctx.getImageData(0, 0, 12, 12).data;
  };
  // (decoded off to the side: a poster of 1000x1500 would hold the page up for long enough to see)
  const bmp = typeof createImageBitmap === 'function' ? await createImageBitmap(blob).catch(() => null) : null;
  if (bmp) { const d = small(bmp); bmp.close(); return d; }
  const obj = URL.createObjectURL(blob);
  try {
    const img = new Image();
    await new Promise((ok, bad) => { img.onload = ok; img.onerror = bad; img.src = obj; });
    return small(img);
  } finally {
    URL.revokeObjectURL(obj);
  }
}

let sampler = sampleUrl;
/** Tests swap the pixel source. */
export function setSampler(fn) { sampler = fn || sampleUrl; }

/** Main colour of an image, cached; resolves null when it can't be read (Android: no callback). */
export async function colorOf(url) {
  if (!url || failed.has(url)) return null;
  if (cache.has(url)) { const c = cache.get(url); remember(url, c); return c; }
  try {
    const c = dominant(await sampler(url));
    remember(url, c);
    return c;
  } catch {
    failed.add(url);
    return null;
  }
}

// ------------------------------------------------------------ the background itself

let host = null; let layers = []; // bottom to top; only the top one once it has faded in
const MAX_LAYERS = 3; let waiting = null; let later = null;
let base = SECTION_COLORS.home;
let from = null; let to = null; let startedAt = 0;
let lastUrl = null;
let clock = () => (globalThis.performance ? performance.now() : Date.now());
/** Tests control time. */
export function setClock(fn) { clock = fn || (() => (globalThis.performance ? performance.now() : Date.now())); }

/** Colour on screen right now (mid-fade aware). */
export function current() {
  if (to === null) return null;
  if (from === null) return to;
  const t = Math.min(1, (clock() - startedAt) / FADE_MS);
  return t >= 1 ? to : lerp(from, to, accelDecel(t));
}

/** Create the background layers (once) behind #root. */
export function install(parent = document.body) {
  if (host && host.isConnected) return host;
  host = document.createElement('div');
  host.id = 'backdrop';
  host.setAttribute('aria-hidden', 'true');
  parent.insertBefore(host, parent.firstChild);
  if (to !== null) paint(to, false);
  return host;
}

export function uninstall() {
  if (host) host.remove();
  for (const l of layers) clearTimeout(l.timer);
  host = null; layers = []; waiting = null;
  cancelTint();
  from = to = lastUrl = null;
}

function paint(colour, fade) {
  if (!host) return;
  const el = document.createElement('div');
  el.className = 'bd-layer';
  el.style.background = gradient(colour);
  const layer = { el, timer: null };
  const under = layers;
  const only = () => { // it covers the others now: one picture to draw, not several
    const at = layers.indexOf(layer);
    for (const l of layers.splice(0, at)) { clearTimeout(l.timer); l.el.remove(); }
    if (waiting !== null) { const c = waiting; waiting = null; animateTo(c); }
  };
  if (!fade || !under.length) {
    host.append(el); layers.push(layer); waiting = null;
    only();
    return;
  }
  el.style.opacity = '0';
  host.append(el); layers.push(layer);
  void el.offsetWidth; // commit opacity 0 before fading in
  el.style.transition = `opacity ${FADE_MS}ms var(--ease-std)`;
  el.style.opacity = '1';
  layer.timer = setTimeout(only, FADE_MS + 100);
}

function animateTo(target) {
  const now = current();
  if (now === null) { // first paint: no fade (Ambient.install without a hand-off)
    from = null; to = target;
    paint(target, false);
    return;
  }
  if (target === to) { waiting = null; return; }
  if (layers.length >= MAX_LAYERS) { waiting = target; return; } // once one of these is done
  waiting = null;
  from = now; to = target; startedAt = clock();
  paint(target, true);
}

let tintTimer = null; let tintDone = null;
/** Drop a tint that is still waiting (its promise resolves; nothing is fetched or painted). */
function cancelTint() {
  clearTimeout(later); later = null;
  clearTimeout(tintTimer); tintTimer = null;
  const d = tintDone; tintDone = null;
  if (d) d();
}

/** Switch to a section's resting colour, fading from whatever is showing (Ambient hand-off). */
export function setSection(section, delay = 0) {
  base = SECTION_COLORS[section] ?? SECTION_COLORS.home;
  lastUrl = null; cancelTint();
  if (delay && to !== null) later = setTimeout(() => { later = null; animateTo(tone(base)); }, delay);
  else animateTo(tone(base));
}

/**
 * Fade towards the main colour of this artwork (Ambient.tint). Unreadable art leaves it as is.
 * Debounced: holding a direction key passes many cards, and only the one focus rests on has its
 * image fetched, decoded and faded to (Home waits a little longer, until its row has settled). Resolves once this request is applied or superseded.
 */
export function tint(url, delay = TINT_DELAY_MS) {
  if (!url || url === lastUrl) return Promise.resolve();
  lastUrl = url;
  cancelTint();
  return new Promise((resolve) => {
    tintDone = resolve;
    tintTimer = setTimeout(async () => {
      tintTimer = null; tintDone = null;
      if (lastUrl === url) {
        const c = await colorOf(url);
        if (c !== null && lastUrl === url) animateTo(tone(c)); // else failed (Android: no change) or superseded
      }
      resolve();
    }, delay);
  });
}

/** Fade back to a fixed colour (Ambient.tintColor). */
export function tintColor(c) {
  lastUrl = null; cancelTint();
  animateTo(tone(c));
}

/** Theme changed: repaint with the new BG and tone rules. */
export function retheme() {
  lastUrl = null; cancelTint();
  from = null; to = null;
  animateTo(tone(base));
}

export const section = () => Object.keys(SECTION_COLORS).find((k) => SECTION_COLORS[k] === base);
export const _reset = () => { cancelTint(); waiting = null; cache.clear(); failed.clear(); from = to = lastUrl = null; base = SECTION_COLORS.home; };
