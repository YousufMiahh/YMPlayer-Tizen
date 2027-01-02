// Pictures kept on the TV: Home's posters, logos and wide pictures, so that they're there at once the
// next time the app opens, whatever the picture server says about keeping them. IndexedDB, as the
// library is: the Cache Storage only takes http(s) pages, and the app on a TV is a file.
//   at(address)        its blob: address if it can be shown this very moment
//   get(address, o)    the same, read or (o.keep) downloaded first; null: put the address itself in the <img>
// What's downloaded here is shown from the same bytes that are saved, so nothing is fetched twice. Saving
// waits for the remote to be still. Where the TV won't let us read or keep a picture, all of this stands aside.
import { still } from './quiet.js';

export const MOST = 250; export const MOST_BYTES = 60e6;
/** One bigger than this is shown but not kept. */
export const BIG_BYTES = 3e6;
export const GIVE_UP_MS = 15000;
/** A picture that stands in for one that won't load: the provider's own is tried again after this. */
export const INSTEAD_MS = 7 * 86400000;
/** A server that wouldn't let us read a picture (or the network was away) is asked again after this. */
export const CLOSED_MS = 10 * 60000;
const GAP_MS = 40;
const DB = 'ymplayer-home'; const PICS = 'pics'; const MISC = 'misc'; const INDEX = 'index';

let db = null; let opening = null;
let full = false;            // the TV has no more room: nothing more is saved until the app opens again
let index = new Map();       // address -> { n: bytes, at: last used, for: what it stands in for, since }
let instead = new Map();     // what it stands in for -> address
let pins = new Map();        // address -> its place in the order of what Home needs first: the last to go
const live = new Map();      // address -> { url (blob:), blob }
const asking = new Map();    // address -> the promise of get()
const unsaved = new Map();   // address -> blob
const closed = new Map();    // servers whose pictures can't be read, only shown -> since when
const gone = new Set();      // addresses the server says have nothing
let held = new Map();        // address -> Image, decoded: what Home shows first
let saving = null; let fetching = 0; let round = 0;

const host = (a) => { try { return new URL(a).host; } catch { return ''; } };
const canFetch = (a) => /^https?:/i.test(a) && !(Date.now() - closed.get(host(a)) < CLOSED_MS) && !gone.has(a);

// ------------------------------------------------------------ the database

function run(stores, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode); let r;
    t.oncomplete = () => resolve(r && r.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('stopped'));
    r = fn((s) => t.objectStore(s));
  });
}

/** Opens what was saved. @returns whether pictures can be kept here at all */
export function open() {
  if (!opening) opening = (async () => {
    try {
      const d = await new Promise((resolve, reject) => {
        const q = globalThis.indexedDB.open(DB, 1);
        q.onupgradeneeded = () => { q.result.createObjectStore(PICS); q.result.createObjectStore(MISC); };
        q.onsuccess = () => resolve(q.result); q.onerror = () => reject(q.error); q.onblocked = () => reject(new Error('blocked'));
      });
      db = d;
      const lost = () => { if (db === d) db = null; };
      d.onclose = lost; d.onversionchange = () => { d.close(); lost(); };
      let l = null;
      try { l = await run([MISC], 'readonly', (s) => s(MISC).get(INDEX)); } catch { /* as if there were none */ }
      if (Array.isArray(l) && l.every((e) => Array.isArray(e) && typeof e[0] === 'string' && e[1] && e[1].n >= 0 && e[1].at >= 0)) {
        index = new Map(l);
        for (const [a, e] of index) if (e.for) instead.set(e.for, a);
      } else if (l !== undefined) await clear(); // damaged: start again
    } catch { db = null; }
    return !!db;
  })();
  return opening;
}
export const on = () => !!db;

const saveIndex = (s) => s(MISC).put([...index], INDEX);
/** What else Home keeps (js/saved-home.js). */
export const read = (k) => (db ? run([MISC], 'readonly', (s) => s(MISC).get(k)) : Promise.resolve(undefined));
export const write = (k, v) => (db ? run([MISC], 'readwrite', (s) => s(MISC).put(v, k)) : Promise.reject(new Error('off')));
export const erase = (k) => (db ? run([MISC], 'readwrite', (s) => s(MISC).delete(k)) : Promise.resolve());

// ------------------------------------------------------------ showing them

export const has = (a) => live.has(a) || index.has(a);
export function at(a) {
  const l = live.get(a);
  if (!l) return null;
  used(a);
  return l.url;
}
/** Decoded already: it can be in the very next frame. */
export const decoded = (a) => held.has(a);
function used(a) { const e = index.get(a); if (e) e.at = Date.now(); }

function put(a, blob) {
  const have = live.get(a);
  if (have) return have.url;
  const url = URL.createObjectURL(blob);
  live.set(a, { url, blob }); used(a);
  return url;
}

/** What's saved for these, a few at a time (each answer is work for the page, and the launch animation is playing). */
async function load(list) {
  for (let i = 0; i < list.length; i += 6) await loadSome(list.slice(i, i + 6));
}
async function loadSome(list) {
  const due = list.filter((a) => !live.has(a) && index.has(a)); const found = new Map(); const mine = round;
  if (!due.length || !db) return;
  try { await run([PICS], 'readonly', (s) => { for (const a of due) { const q = s(PICS).get(a); q.onsuccess = () => found.set(a, q.result); } }); } catch { return; }
  if (mine !== round) return;
  for (const a of due) { const b = found.get(a); if (b && b.size > 0 && typeof b.type === 'string') put(a, b); else forget(a); }
}

async function download(a, hurry) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), GIVE_UP_MS); const mine = round;
  if (hurry) fetching++;
  try {
    const r = await fetch(a, { signal: ctl.signal, cache: 'force-cache' });
    if (r.status === 404 || r.status === 410) { gone.add(a); return null; }
    if (!r.ok) { closed.set(host(a), Date.now()); return null; } // (it may mind who's asking: an <img> is asked for differently)
    const b = await r.blob();
    return b.size > 0 && !/^(text|application\/json)/.test(b.type) && mine === round ? b : null;
  } catch {
    if (!ctl.signal.aborted) closed.set(host(a), Date.now());
    return null;
  } finally { clearTimeout(t); if (hurry) fetching--; }
}

/**
 * The blob: address of a picture, or null when it has to come straight from its server into the <img>.
 * @param o.keep  download it here if it isn't saved, and save it; @param o.ahead  nobody's looking at it yet
 */
export function get(a, o = {}) {
  const l = at(a);
  if (l) return Promise.resolve(l);
  const now = asking.get(a);
  if (now) return now;
  if (!db || !(index.has(a) || (o.keep && !full && canFetch(a)))) return Promise.resolve(null);
  const p = (async () => {
    await load([a]);
    if (live.has(a)) return at(a);
    if (!o.keep || full || !canFetch(a)) return null;
    const b = await download(a, !o.ahead);
    if (!b || !db) return null;
    if (b.size <= BIG_BYTES) { unsaved.set(a, b); saveSoon(); }
    return put(a, b);
  })().finally(() => asking.delete(a));
  asking.set(a, p);
  return p;
}
/** Its server says there's no such picture. */
export const missing = (a) => gone.has(a);
/** Whether get() might have something to say: if not, the <img> is given the address there and then. */
export const worth = (a, keep = false) => !!db && !!a && (has(a) || asking.has(a) || (keep && !full && canFetch(a)));

/** The bytes themselves, if they're here. */
export async function bytes(a) { await load([a]); return live.get(a)?.blob || null; }

/** It's no good (its bytes have gone from the disk, or aren't a picture). */
export function forget(a) {
  const e = index.get(a);
  if (e && e.for) instead.delete(e.for);
  index.delete(a); unsaved.delete(a); held.delete(a);
  const l = live.get(a);
  if (l) { URL.revokeObjectURL(l.url); live.delete(a); }
  if (e && db) run([PICS, MISC], 'readwrite', (s) => { s(PICS).delete(a); return saveIndex(s); }).catch(() => {});
}

/** `a` was shown because `what` (its own address, or the item where it has none) wouldn't load. */
export function standIn(what, a) {
  instead.set(what, a);
  const e = index.get(a); if (!e || (e.for === what && Date.now() - e.since < INSTEAD_MS / 7)) return;
  e.for = what; e.since = Date.now();
  if (db) run([MISC], 'readwrite', saveIndex).catch(() => {}); // (saved before it was known)
}
export function insteadOf(what) {
  const a = instead.get(what); const e = a && index.get(a);
  return a && has(a) && !(e && Date.now() - (e.since || 0) > INSTEAD_MS) ? a : null;
}

/**
 * Before Home comes: the pictures it starts with, decoded and held on to, and the ones after them read.
 * Two at a time: the launch animation is playing. @param going  () => false: too late, leave it
 */
export async function ready(first, next, going) {
  await load(first);
  const list = first.filter((a) => live.has(a));
  const some = async () => {
    while (list.length && going()) {
      const a = list.shift(); const i = new Image(); i.src = at(a);
      try { if (i.decode) await i.decode(); if (going()) held.set(a, i); } catch { forget(a); }
    }
  };
  await Promise.all([some(), some()]);
  if (going()) await load(next);
}
/** Home has them now. */
export function release() { held = new Map(); }

// ------------------------------------------------------------ saving them

function saveSoon() { if (!saving) saving = save().finally(() => { saving = null; if (unsaved.size && db && !full) saveSoon(); }); }

const quiet = async () => {
  for (;;) {
    await still();
    if (!fetching) return;
    await new Promise((r) => { setTimeout(r, 200); }); // something on the screen is still on its way
  }
};

async function save() {
  const mine = round;
  while (unsaved.size && db && !full) {
    await new Promise((r) => { setTimeout(r, GAP_MS); });
    await quiet();
    if (mine !== round || !unsaved.size || !db) return;
    const [a, b] = unsaved.entries().next().value;
    const e = { n: b.size, at: Date.now() };
    for (const [what, x] of instead) if (x === a) { e.for = what; e.since = Date.now(); }
    index.set(a, e);
    const out = over();
    for (const x of out) { const was = index.get(x); if (was.for) instead.delete(was.for); index.delete(x); }
    try {
      await run([PICS, MISC], 'readwrite', (s) => { if (index.has(a)) s(PICS).put(b, a); for (const x of out) s(PICS).delete(x); return saveIndex(s); });
    } catch { // no room, or storage that won't have it: what's shown stays shown, from now on it's as if there were no saving
      if (mine === round) { index.delete(a); full = true; unsaved.clear(); }
    }
    if (mine !== round) return;
    unsaved.delete(a);
    trim();
  }
}

/** What has to go for the rest to fit: the longest unused, and of what Home starts with the last of it. */
function over() {
  let n = index.size; let size = 0; const out = [];
  for (const e of index.values()) size += e.n;
  if (n <= MOST && size <= MOST_BYTES) return out;
  const rank = (a) => (pins.has(a) ? 1e15 - pins.get(a) : index.get(a).at);
  for (const a of [...index.keys()].sort((x, y) => rank(x) - rank(y))) {
    if (n <= MOST && size <= MOST_BYTES) break;
    out.push(a); n--; size -= index.get(a).n;
  }
  return out;
}

/** The addresses of pictures no longer kept, once nothing on the screen shows them. */
function trim() {
  const dead = [...live.keys()].filter((a) => !index.has(a) && !unsaved.has(a) && !held.has(a));
  if (!dead.length) return;
  const shown = new Set([...document.images].map((i) => i.src));
  for (const a of dead) { const { url } = live.get(a); if (!shown.has(url)) { URL.revokeObjectURL(url); live.delete(a); } }
}

/** What Home needs when it opens, what matters most first. */
export function pin(list) { pins = new Map(list.map((a, i) => [a, i])); for (const a of list) used(a); }

/** Gets the ones that aren't here yet, one at a time, while nothing else is going on. @param going  () => false: stop */
export async function collect(list, going) {
  for (const a of list) {
    if (has(a) || unsaved.has(a)) continue;
    await quiet();
    if (!db || full || !going()) return;
    await get(a, { keep: true, ahead: true });
  }
  if (saving) await saving;
  await quiet();
  if (db && going()) await run([MISC], 'readwrite', saveIndex).catch(() => {}); // when each was last used
  trim();
}

/** Everything goes (the last account has been removed). */
export async function clear() {
  round++;
  for (const { url } of live.values()) URL.revokeObjectURL(url);
  live.clear(); index = new Map(); instead = new Map(); pins = new Map(); unsaved.clear(); held = new Map(); gone.clear();
  if (db) await run([PICS, MISC], 'readwrite', (s) => { s(PICS).clear(); return s(MISC).clear(); }).catch(() => {});
}

/** Tests: as when the app has just been opened. */
export function _reset() {
  round++; db = null; opening = null; full = false; saving = null; fetching = 0;
  index = new Map(); instead = new Map(); pins = new Map(); held = new Map();
  for (const m of [live, asking, unsaved, closed, gone]) m.clear();
}
export const _state = () => ({ index, live, unsaved, held, full, closed });
