// Posters and channel logos (ImageLoader.java + Backup.java). The provider's picture first; if it
// won't load, films and series from TMDB and channels from the open tv-logo collection, matched by
// name. A picture server that keeps failing isn't waited for. Pictures on TMDB's own server are
// asked for at the size they're shown, not full size: less to download and far less to decode.
import * as tmdb from './tmdb.js';
import * as saved from './saved-pictures.js';
import { LIVE, MOVIE, SERIES, EPISODE, key } from './item.js';

/** The collection as it was when assets/channel_logos.txt was made from it, so the names always match. */
const LOGOS = 'https://raw.githubusercontent.com/tv-logo/tv-logos/d32e347bb7c4c640dceec23957802ad9182f58a6/countries/';
export const DOWN_AFTER = 5;
export const DOWN_MS = 10 * 60000;
export const RETRY_MS = 45000;
export const RETRIES = 3;
export const SLOW_MS = 15000;
/** A card scrolled straight past isn't worth looking anything up for. */
export const PASS_MS = 150;

const stats = { loaded: 0, failed: 0, backups: 0, last: '' };
/** Settings › About › Pictures. */
export function report() {
  if (!stats.loaded && !stats.failed) return 'Nothing loaded yet';
  let s = `${stats.loaded} loaded, ${stats.failed} failed`;
  if (stats.backups) s += `, ${stats.backups} from the backup (TMDB, channel logos)`;
  if (stats.last) s += `. Last problem: ${stats.last}`;
  return s;
}

/** A TMDB picture at the size it's shown (other addresses are left alone). wide: a 16:9 picture. */
export function sized(url, wide = false) {
  return String(url).replace(/^(https?:\/\/(?:image\.tmdb\.org|www\.themoviedb\.org)\/t\/p\/)(?:original|w\d+(?:_and_h\d+(?:_\w+)?)?|h\d+)(\/)/i, `$1${wide ? 'w780' : 'w342'}$2`);
}

// ------------------------------------------------------------ servers that are down

const trouble = new Map(); // host -> [failures in a row, when last]
const host = (url) => { try { return new URL(url).host; } catch { return String(url); } };
export function down(url, now = Date.now()) {
  const t = trouble.get(host(url));
  return !!t && t[0] >= DOWN_AFTER && now - t[1] < DOWN_MS;
}
export function answered(url, ok, now = Date.now()) {
  const h = host(url);
  if (ok) { trouble.delete(h); return; }
  const t = trouble.get(h) || [0, 0];
  trouble.set(h, [t[0] + 1, now]);
}

// ------------------------------------------------------------ channel logos by name

const COUNTRIES = {
  UK: 'united-kingdom', GB: 'united-kingdom', EN: 'united-kingdom', ENG: 'united-kingdom', IE: 'ireland', IRE: 'ireland',
  US: 'united-states', USA: 'united-states', CA: 'canada', AU: 'australia', NZ: 'new-zealand', DE: 'germany', AT: 'austria',
  CH: 'switzerland', FR: 'france', IT: 'italy', ES: 'spain', PT: 'portugal', NL: 'netherlands', BE: 'belgium', PL: 'poland',
  TR: 'turkey', GR: 'greece', RO: 'romania', BG: 'bulgaria', HU: 'hungary', CZ: 'czech-republic', SK: 'slovakia', HR: 'croatia',
  RS: 'serbia', SI: 'slovenia', AL: 'albania', SE: 'nordic', NO: 'nordic', DK: 'nordic', FI: 'nordic', UA: 'ukraine', RU: 'russia',
  IN: 'india', AE: 'united-arab-emirates', ZA: 'south-africa', BR: 'brazil', MX: 'mexico', AR: 'argentina',
};
const NUMBERS = { one: '1', two: '2', three: '3', four: '4', five: '5' };
const NOTES = /^(?:hd|fhd|uhd|sd|hq|lq|4k|8k|hdr|hdr10|hevc|h26[45]|x26[45]|raw|vip|backup|bk|\d{2,3}fps|fps|(?:480|540|576|720|1080|2160)[pi]?)$/;

/** "BBC One FHD 50FPS" → "bbc1", "Channel 4 +1" → "channel4plus1". */
export function logoKey(name) {
  return String(name).toLowerCase().replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/&/g, ' and ')
    .replace(/\+\s*1\b/g, ' plus1 ').replace(/\+/g, ' plus ').normalize('NFKD').toLowerCase()
    .split(/[^\p{L}\p{N}]+/u).filter((w) => w && !NOTES.test(w)).map((w) => NUMBERS[w] || w).join('');
}

export function parseLogos(text) {
  const m = new Map(); let country = '';
  for (const l of String(text).split('\n')) {
    if (l.startsWith('#')) { country = l.slice(1).trim(); continue; }
    const t = l.indexOf('\t');
    if (t > 0) m.set(`${country}/${l.slice(0, t)}`, `${country}/${l.slice(t + 1).trim()}`);
  }
  return m;
}

/** The logo for a provider's channel name ("UK: BBC One FHD 50FPS"), or null. Only a whole-name match counts. */
export function logoPath(m, raw) {
  let name = String(raw || '').trim(); let country = null;
  const p = /^\W*([A-Za-z]{2,3})\W*?\s*[:|\-\u2022]\W*(.+)$/.exec(name);
  if (p && COUNTRIES[p[1].toUpperCase()]) { country = COUNTRIES[p[1].toUpperCase()]; [, , name] = p; }
  const k = logoKey(name);
  if (k.length < 2) return null;
  if (!country) country = 'united-kingdom'; // no country on the name
  let hit = m.get(`${country}/${k}`);
  if (!hit && country === 'ireland') hit = m.get(`united-kingdom/${k}`); // UK channels in an Irish list
  if (!hit && k.endsWith('plus1')) hit = m.get(`${country}/${k.slice(0, -5)}`); // no "+1" logo: the channel's own
  if (!hit && country === 'united-kingdom') { // "BBC One London", "ITV1 Granada": the regions share the logo
    const s = ['bbc1', 'bbc2', 'itv1'].find((x) => k.startsWith(x) && /^\p{L}/u.test(k.slice(4)));
    if (s) hit = m.get(`${country}/${s}`);
  }
  return hit || null;
}

let logos = null;
let readLogos = async () => (await fetch('assets/channel_logos.txt')).text();
/** Tests. */
export function _setLogos(fn) { readLogos = fn; logos = null; }
export function _reset() { trouble.clear(); Object.assign(stats, { loaded: 0, failed: 0, backups: 0, last: '' }); }

/** Another picture for this item, or null. */
export async function backup(it, wide) {
  if (!it || !it.type) return null;
  if (it.type === LIVE) {
    if (!logos) logos = readLogos().then(parseLogos).catch(() => { logos = null; return new Map(); });
    const p = logoPath(await logos, it.name);
    return p ? `${LOGOS}${p}.png` : null;
  }
  const film = it.type === MOVIE; const episode = it.type === EPISODE;
  if (!film && !episode && it.type !== SERIES) return null;
  const name = episode ? it.parentName : it.name;
  if (!name) return null;
  const kind = film ? tmdb.MOVIE : tmdb.TV;
  return tmdb.picture(kind, await tmdb.findId(kind, name, it.tmdb), wide);
}

// ------------------------------------------------------------ pictures far bigger than their card

/** Fetch a picture that's about to be needed (the section you're moving onto). */
export function prefetch(url, wide = false) {
  if (!url || down(url)) return;
  const src = sized(url, wide);
  if (saved.has(src)) { saved.get(src); return; }
  const img = new Image(); img.decoding = 'async'; img.src = src;
}

// ------------------------------------------------------------ the ones kept on the TV (js/saved-pictures.js)

/** What a stand-in is remembered by: the address that wouldn't load, or the item where there isn't one. */
const standsFor = (url, it) => url || (it ? `${key(it)}|${it.name}` : '');

/** Where a card's picture is fetched from: its own, or the one that stood in for it last time. */
export function addressOf(url, it, wide = false) {
  const own = url ? sized(url, wide) : null;
  return own && saved.has(own) ? own : saved.insteadOf(standsFor(url, it)) || own;
}

/** A picture's bytes: the ones kept here if there are any (nothing is downloaded twice), else from its server. */
export async function bytes(url) {
  for (const a of [sized(url), sized(url, true)]) { const b = saved.has(a) ? await saved.bytes(a) : null; if (b) return b; }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.blob();
}

/** `src` into img, from what's kept if it can be: at once if it's ready, or there's nothing to wait for. */
function show(img, src, keep, mine, failed) {
  const straight = () => { img.onerror = failed; img.src = src; };
  const use = (a) => {
    if (!mine()) return;
    if (!a) { if (saved.missing(src)) failed(); else straight(); return; }
    img.onerror = () => { saved.forget(src); straight(); }; // it can't be read after all
    if (saved.decoded(src)) img.decoding = 'sync'; // in the very next frame (decoded already: nothing to wait for)
    img.src = a;
  };
  const a = saved.at(src);
  if (a) use(a); else if (saved.worth(src, keep)) saved.get(src, { keep }).then(use); else straight();
}

/** A wide picture or a title's logo, kept on the TV too. @returns whether it's in img, decoded, and can be shown */
export function ready(img, url) {
  if (!url) return Promise.resolve(false);
  return new Promise((done) => {
    img.onload = () => { const ok = () => done(true); if (typeof img.decode === 'function') img.decode().then(ok, ok); else ok(); };
    show(img, url, true, () => true, () => done(false));
  });
}

// ------------------------------------------------------------ into an <img>

/** Stop looking for a picture for this <img> and empty it (one still on its way is dropped). */
export function clear(img) { img._pic = null; img.onload = null; img.onerror = null; img.removeAttribute('src'); over(img); }

/** Whatever was being fetched for this <img> is over with: found, not found or not wanted any more. */
function over(img) {
  const f = img._over; img._over = null;
  if (f) f();
}

/**
 * Pictures for a long list: what's on the screen at once, then what's coming up, a few at a time, so
 * that the ones that matter most are always next. What you've gone past gives up its place (clear).
 * A cell waiting for its picture has _pic = () => load(...); cell._img is its <img>.
 */
export const AT_ONCE = 8; // a browser asks one server for six: two more are ready to go the moment one is done
/** One that takes longer than this doesn't hold the others up. */
export const SLOT_MS = 4000;
export function createFeed() {
  let list = []; let extra = []; let busy = 0; let calmUntil = 0; let timer = null;
  function pump() {
    while (list.length || (extra.length && busy < AT_ONCE)) {
      if (!list.length) {
        const wait = calmUntil - Date.now();
        if (wait > 0) { clearTimeout(timer); timer = setTimeout(pump, wait); return; }
      }
      const cell = (list.length ? list : extra).shift();
      const go = cell._pic;
      if (!go) continue;
      cell._pic = null; busy++;
      let held = true;
      const free = () => { if (held) { held = false; clearTimeout(t); busy--; pump(); } };
      const t = setTimeout(free, SLOT_MS);
      go(free);
    }
  }
  return {
    /** seen: cells on the screen; rest: the ones round about, the ones that matter most first. */
    want(seen, rest) { const due = (l) => l.filter((c) => c._pic); list = due(seen); extra = due(rest); pump(); },
    /** Nothing but what's on the screen for this long (the page is still moving into place). */
    calm(ms) { calmUntil = Date.now() + ms; },
    stop() { clearTimeout(timer); list = []; extra = []; },
  };
}

/**
 * Shows the picture for `it` in `img`: `url`, else a backup; tried again a few times while the
 * image is still on screen. o.wide: a landscape card. o.ok / o.none: it's showing / nothing was found.
 * o.over: no longer being fetched, whichever way it ended. o.keep: one of Home's, to be kept on the TV.
 */
export function load(img, url, it, o = {}) {
  over(img);
  const token = {}; img._pic = token; img._over = o.over || null;
  const mine = () => img._pic === token;
  const attempt = (src) => new Promise((done) => {
    let slow = null; let ended = false;
    const end = (ok, why) => {
      ended = true; clearTimeout(slow); img.onload = null; img.onerror = null;
      if (!mine()) { done(null); return; }
      if (ok) { stats.loaded++; } else { stats.failed++; stats.last = `${host(src)}: ${why}`; }
      done(ok);
    };
    img.onload = () => end(true);
    slow = setTimeout(() => { if (mine()) end(false, 'no answer'); }, SLOW_MS);
    show(img, src, !!o.keep, () => mine() && !ended, () => end(false, "couldn't load the picture"));
  });
  const other = async (waited) => {
    let b = null;
    if (!waited) await new Promise((r) => { setTimeout(r, PASS_MS); });
    if (!mine() || !img.isConnected) return null;
    try { b = await backup(it, !!o.wide); } catch { b = null; }
    if (!b || !mine()) return false;
    const ok = await attempt(b);
    if (ok) { stats.backups++; if (o.keep) saved.standIn(standsFor(url, it), b); }
    return ok;
  };
  const own = async () => { const src = sized(url, !!o.wide); const here = saved.has(src); const ok = await attempt(src); if (ok !== null && !here) answered(url, ok); return ok; };
  const go = async (n) => {
    const isDown = !!url && down(url) && !saved.has(sized(url, !!o.wide));
    const last = n ? null : saved.insteadOf(standsFor(url, it)); // what it came to last time
    let ok = last && addressOf(url, it, !!o.wide) === last ? await attempt(last) : false;
    if (ok === false && mine() && url && !isDown) ok = await own();
    if (ok === false && mine()) ok = await other(!!url && !isDown);
    if (ok === false && mine() && isDown) ok = await own(); // no backup for this one: ask the provider after all
    if (!mine() || ok === null) return;
    over(img);
    if (ok) { if (o.ok) o.ok(); return; }
    img.removeAttribute('src');
    if (o.none) o.none();
    if (n < RETRIES) setTimeout(() => { if (mine() && img.isConnected) go(n + 1); }, RETRY_MS);
  };
  return go(0);
}
