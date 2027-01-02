// Cross-device sync for this TV: reads and writes this app's own storage in the shared format
// (see sync-core.js) and talks to the sync server (Supabase: two functions, nothing else).
import * as core from './sync-core.js';
import { sha256 } from './lib/noble.js';
import { SYNC_URL, SYNC_KEY } from './sync-config.js';
import * as store from './store.js';
import { changed as filtersChanged } from './filters.js';
import { work, run, straight, still } from './quiet.js';

const ls = () => globalThis.localStorage;
const getJson = (k, d) => { try { const v = JSON.parse(ls().getItem(k)); return v ?? d; } catch { return d; } };
const arr = (k) => { const v = getJson(k, []); return Array.isArray(v) ? v : []; };
const TYPES = ['live', 'movie', 'series'];
/** The maps this app keeps (no per-title audio sync here). */
export const MAPS = core.MAPS.filter((m) => m !== 'adelay');

// ================================================================ items in the shared format

const WIRE = { categoryId: 'cat', parentId: 'pid', parentName: 'pname', parentIcon: 'picon', duration: 'dur' };
const LOCAL = Object.fromEntries(Object.entries(WIRE).map(([a, b]) => [b, a]));

export function toWire(it) {
  const o = {};
  for (const [k, v] of Object.entries(it || {})) if (v !== undefined && v !== null) o[WIRE[k] || k] = v;
  return o;
}

export function fromWire(o) {
  const it = {};
  for (const [k, v] of Object.entries(o || {})) if (v !== undefined && v !== null && v !== '') it[LOCAL[k] || k] = v;
  if (it.id !== undefined) it.id = String(it.id);
  if (it.season !== undefined) it.season = Number(it.season);
  if (it.num === undefined && it.ep !== undefined) it.num = String(it.ep); // how the Mac app used to send an episode's number
  return it;
}

const keyOf = (it) => `${it.type}:${it.id}`;

// ================================================================ settings shared too (not per account)

const INT_SETTINGS = ['sub_size', 'sub_color', 'sub_bg_opacity'];
const STR_SETTINGS = ['sub_lang', 'audio_lang'];
/** The setting names this TV has: subtitle style and languages, and the Home rows. */
export const settingNames = () => [...INT_SETTINGS, 'sub_bg', ...STR_SETTINGS, ...store.HOME_KEYS.map((k) => `home_${k}`)];
const isBoolSetting = (k) => k === 'sub_bg' || k.startsWith('home_');

/** Only ones set on this TV (a default here mustn't replace a choice made on another device). */
function readSettings() {
  const out = {};
  for (const k of settingNames()) {
    const raw = ls().getItem(k);
    if (raw === null) continue;
    if (isBoolSetting(k)) out[k] = { v: raw === 'true' };
    else if (INT_SETTINGS.includes(k)) { const n = parseInt(raw, 10); if (!Number.isNaN(n)) out[k] = { v: n }; } else out[k] = { v: raw };
  }
  return out;
}

// ================================================================ this device's data

/** Keys of the current account (the first account's have no prefix: skip other accounts' "a123_…"). */
function* accountKeys(n) {
  const out = [];
  for (let i = 0; i < ls().length; i++) {
    if (i % 64 === 63) yield;
    const k = ls().key(i);
    if (k === null) break;
    if (n === '') { if (!/^a\d+_/.test(k)) out.push(k); } else if (k.startsWith(n)) out.push(k.slice(n.length));
  }
  return out;
}

export const readLocal = () => straight(readSteps());
/** (In slices: only worth anything if store.changes() is the same at the end as it was at the start.) */
function* readSteps() {
  const n = store.accountNs(); let steps = 0;
  const st = { hist: {} };
  for (const m of MAPS) st[m] = {};
  const histItems = new Map();
  for (const kind of ['live', 'vod']) {
    arr(`${n}hist_${kind}`).forEach((h, o) => {
      const w = toWire(h);
      st.hist[keyOf(h)] = { o, i: w };
      histItems.set(keyOf(h), w);
    });
  }
  for (const k of yield* accountKeys(n)) {
    if (++steps % 64 === 0) yield;
    if (k.startsWith('pos_')) {
      const ik = k.slice(4);
      const p = parseInt(ls().getItem(n + k), 10);
      if (!(p > 0)) continue;
      const e = { p, d: parseInt(ls().getItem(`${n}dur_${ik}`), 10) || 0 };
      if (histItems.has(ik)) e.i = histItems.get(ik);
      st.pos[ik] = e;
    } else if (k.startsWith('catname_')) {
      const rest = k.slice(8);
      const u = rest.indexOf('_');
      const v = ls().getItem(n + k);
      if (u > 0 && v) st.catname[`${rest.slice(0, u)}:${rest.slice(u + 1)}`] = { n: v };
    } else if (k.startsWith('pic_')) {
      const m = parseInt(ls().getItem(n + k), 10);
      if (m > 0) st.pic[k.slice(4)] = { m };
    }
  }
  for (const k of arr(`${n}upnext`)) st.up[k] = histItems.has(k) ? { i: histItems.get(k) } : {};
  yield;
  for (const k of arr(`${n}watched`)) { st.watched[k] = {}; if (++steps % 256 === 0) yield; }
  for (const k of arr(`${n}rec_block`)) st.recblock[String(k)] = {};
  for (const t of arr(`${n}hide_tags`)) st.hidetag[String(t)] = {};
  for (const type of TYPES) {
    arr(`${n}fav_${type}`).forEach((f, o) => { st.fav[keyOf({ type, id: f.id })] = { o, i: toWire({ ...f, type }) }; });
    yield;
    for (const id of arr(`${n}favcat_${type}`)) st.favcat[`${type}:${id}`] = {};
    for (const id of arr(`${n}hide_cat_${type}`)) st.hidecat[`${type}:${id}`] = {};
    for (const id of arr(`${n}show_cat_${type}`)) st.showcat[`${type}:${id}`] = {};
  }
  arr(`${n}queue`).forEach((q, o) => { st.queue[keyOf(q)] = { o, i: toWire(q) }; });
  st.settings = readSettings();
  return st;
}

const sorted = (m) => Object.entries(m).sort((a, b) => (a[1].o ?? 0) - (b[1].o ?? 0));
const typeOf = (k) => k.slice(0, k.indexOf(':'));
const idOf = (k) => k.slice(k.indexOf(':') + 1);
const setJson = (k, v) => store.write(k, JSON.stringify(v));

/** The names of the maps that differ. */
function* diffSteps(next, prev) {
  const out = new Set();
  for (const m of [...MAPS, 'hist']) { if (!(yield* core.sameSteps(m, next[m], prev[m]))) out.add(m); yield; }
  // Favourites are numbered per type here and all together online, so their numbers say little: the
  // lists themselves do. (Taken as changed, they'd be written again, and Home made again, at every sync.)
  if (out.has('fav')) {
    const n = store.accountNs(); let same = true;
    for (const type of TYPES) { if (same && favText(next, type) !== ls().getItem(`${n}fav_${type}`)) same = false; yield; }
    if (same) out.delete('fav');
  }
  return out;
}
const favText = (next, type) => JSON.stringify(sorted(next.fav).filter(([k]) => typeOf(k) === type).map(([, e]) => fromWire(e.i)));

/** Writes what differs between `next` and `prev` (what readLocal gave). True if anything changed. */
export function writeLocal(next, prev, differs = straight(diffSteps(next, prev))) {
  const n = store.accountNs();
  const diff = (m) => differs.has(m);
  if (diff('pos')) {
    for (const k of Object.keys(prev.pos)) if (!next.pos[k]) { ls().removeItem(`${n}pos_${k}`); }
    for (const [k, e] of Object.entries(next.pos)) {
      const was = prev.pos[k]; // (only the ones that moved: there can be thousands)
      if (!was || was.p !== Math.floor(e.p)) store.write(`${n}pos_${k}`, String(Math.floor(e.p)));
      if (e.d > 0 && (!was || was.d !== Math.floor(e.d))) store.write(`${n}dur_${k}`, String(Math.floor(e.d)));
    }
  }
  if (diff('up')) setJson(`${n}upnext`, Object.keys(next.up));
  if (diff('watched')) setJson(`${n}watched`, Object.keys(next.watched));
  if (diff('recblock')) setJson(`${n}rec_block`, Object.keys(next.recblock));
  let filters = false;
  if (diff('hidetag')) { setJson(`${n}hide_tags`, Object.keys(next.hidetag)); filters = true; }
  if (diff('fav')) {
    for (const type of TYPES) store.write(`${n}fav_${type}`, favText(next, type));
  }
  for (const [m, pre] of [['favcat', 'favcat_'], ['hidecat', 'hide_cat_'], ['showcat', 'show_cat_']]) {
    if (!diff(m)) continue;
    if (m !== 'favcat') filters = true;
    for (const type of TYPES) setJson(`${n}${pre}${type}`, Object.keys(next[m]).filter((k) => typeOf(k) === type).map(idOf));
  }
  if (diff('catname')) {
    filters = true;
    for (const k of Object.keys(prev.catname)) if (!next.catname[k]) ls().removeItem(`${n}catname_${typeOf(k)}_${idOf(k)}`);
    for (const [k, e] of Object.entries(next.catname)) store.write(`${n}catname_${typeOf(k)}_${idOf(k)}`, e.n);
  }
  if (diff('queue')) setJson(`${n}queue`, sorted(next.queue).map(([, e]) => fromWire(e.i)));
  if (diff('pic')) {
    for (const k of Object.keys(prev.pic)) if (!next.pic[k]) ls().removeItem(`${n}pic_${k}`);
    for (const [k, e] of Object.entries(next.pic)) store.write(`${n}pic_${k}`, String(e.m));
  }
  if (diff('hist')) {
    for (const kind of ['live', 'vod']) {
      const list = sorted(next.hist).filter(([k]) => (typeOf(k) === 'live') === (kind === 'live')).map(([, e]) => fromWire(e.i));
      setJson(`${n}hist_${kind}`, list);
    }
  }
  if (diff('settings')) {
    const known = new Set(settingNames());
    for (const [k, e] of Object.entries(next.settings || {})) {
      if (!known.has(k) || e.v === undefined || e.v === null) continue;
      if (prev.settings && prev.settings[k] && JSON.stringify(prev.settings[k].v) === JSON.stringify(e.v)) continue;
      store.write(k, String(e.v));
    }
  }
  if (filters) filtersChanged();
  return differs.size > 0;
}

// ================================================================ the server

let SURL = SYNC_URL, SKEY = SYNC_KEY;
/** Tests: point at a fake server. */
export function _configure(url, key) { SURL = url; SKEY = key; }
export const configured = () => !!(SURL && SKEY);

async function rpc(fn, body) {
  const headers = { apikey: SKEY, 'Content-Type': 'application/json' };
  if (SKEY.startsWith('eyJ')) headers.Authorization = `Bearer ${SKEY}`;
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const giveUp = ctl && setTimeout(() => ctl.abort(), 30000); // or one stuck request would hold up every sync after it
  try {
    const r = await fetch(`${SURL.replace(/\/+$/, '')}/rest/v1/rpc/${fn}`, { method: 'POST', headers, body: JSON.stringify(body), ...(ctl ? { signal: ctl.signal } : {}) });
    if (!r.ok) throw new Error(`sync ${fn}: HTTP ${r.status}`);
    return await r.json();
  } finally { clearTimeout(giveUp); }
}

// ================================================================ running it

let lastKeys = null; // the last answer: asked for with every sync
async function keysFor(acc, n, gone) {
  const text = () => ls().getItem(`${n}sync_keys`);
  const login = `${acc.server}\n${acc.user}\n${acc.pass}`;
  if (lastKeys && lastKeys.n === n && lastKeys.login === login && lastKeys.text === text()) return lastKeys;
  const fp = core.hex(sha256(new TextEncoder().encode(login)));
  const saved = getJson(`${n}sync_keys`, null);
  if (saved && saved.fp === fp && saved.id && saved.key) {
    lastKeys = { n, login, text: text(), id: saved.id, key: new Uint8Array(saved.key.match(/../g).map((h) => parseInt(h, 16))) };
    return lastKeys;
  }
  const k = await core.deriveKeysAsync(acc.server, acc.user, acc.pass);
  if (gone()) return null;
  setJson(`${n}sync_keys`, { fp, id: k.id, key: core.hex(k.key) });
  lastKeys = { n, login, text: text(), ...k };
  return lastKeys;
}

let running = null;
let again = false;
let timer = null;
const listeners = new Set();

/** Called with no arguments after a sync changed what's on this TV. */
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export const status = () => getJson(`${store.accountNs()}sync_status`, null);
const setStatus = (s) => setJson(`${store.accountNs()}sync_status`, s);

/** One sync now (or straight after the one already running). Resolves true if this TV changed. */
export function syncNow() { hurried = true; return begin(); }
/** You asked for it (or are leaving): it doesn't wait for the remote to be still. */
let hurried = false;

function begin() {
  if (running) { again = true; return running; }
  running = (async () => {
    try { return await once(); } finally {
      running = null; hurried = false;
      if (again) { again = false; begin(); }
    }
  })();
  return running;
}

/** The last document saved here or online, so neither is read again while it's the same text. */
let savedDoc = { text: null, doc: null }; let onlineDoc = { id: '', data: null, doc: null };
/** A sync that found nothing to do, here or there: with both sides exactly the same again, neither will the next. */
let settled = null;

function shadowFrom(text) {
  if (text === null) return null;
  if (savedDoc.text !== text) { let doc = null; try { doc = JSON.parse(text); } catch { doc = null; } savedDoc = { text, doc }; }
  return savedDoc.doc;
}

async function onlineFrom(key, id, row, w) {
  if (!row) return null;
  if (onlineDoc.id !== id || onlineDoc.data !== row.data) {
    let doc = null;
    try { doc = await core.decryptAsync(key, row.data, w); } catch { doc = null; }
    onlineDoc = { id, data: row.data, doc };
  }
  return onlineDoc.doc;
}

/** What's on this TV, as of one moment: read again if you changed something during it. */
async function snapshot(w) {
  for (let i = 0; i < 3; i++) {
    const at = store.changes(); const state = await run(readSteps(), w);
    if (store.changes() === at) return { state, at };
  }
  return { state: readLocal(), at: store.changes() };
}

async function once() {
  if (!configured() || !store.hasAccount() || !store.syncEnabled()) return false;
  const acc = store.current();
  const n = store.accountNs();
  const w = work({ hurry: () => hurried }); const out = store.removals();
  // Signed out, switched or signed in differently meanwhile: nothing more is written, here or online. (The first
  // account has the same prefix as no account at all: carrying on would write its data back, or wipe what's online.)
  const gone = () => {
    const a = store.current();
    return store.removals() !== out || store.accountNs() !== n || !store.hasAccount() || a.server !== acc.server || a.user !== acc.user || a.pass !== acc.pass;
  };
  const ok = () => { setStatus({ ok: true, at: Date.now() }); fails = 0; };
  try {
    const keys = await keysFor(acc, n, gone);
    if (!keys) return false;
    const { id, key } = keys;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (gone()) return false;
      const rows = await rpc('ym_sync_get', { p_id: id });
      if (gone()) return false;
      const row = Array.isArray(rows) && rows.length ? rows[0] : null;
      const text = ls().getItem(`${n}sync_shadow`);
      const s = settled;
      if (s && row && s.n === n && s.id === id && s.changes === store.changes() && s.version === row.version && s.data === row.data
        && s.text === text && Date.now() >= s.at && Date.now() <= s.until) { ok(); return false; }
      settled = null;
      const shadow = shadowFrom(text);
      let { state: prev, at } = await snapshot(w);
      if (gone()) return false;
      const now = Date.now();
      const local = await run(core.stampSteps(prev, shadow, now, MAPS), w);
      const remote = await onlineFrom(key, id, row, w);
      const { doc, dirty } = remote ? await run(core.mergeSteps(local, remote, now), w) : { doc: (await run(core.mergeSteps(local, core.emptyDoc(), now), w)).doc, dirty: true };
      const docText = await run(core.textSteps(doc), w);
      if (dirty) {
        const data = await core.encryptText(key, docText, w);
        if (gone()) return false;
        const v = await rpc('ym_sync_put', { p_id: id, p_data: data, p_version: row ? row.version : 0 });
        if (v === null || v === undefined) continue; // another device saved first: merge with theirs
        onlineDoc = { id, data, doc };
      }
      let next = await run(core.toStateSteps(doc), w);
      let differs = await run(diffSteps(next, prev), w);
      let quick = !dirty && !differs.size && docText === text && await run(core.untouchedSteps(local, shadow), w);
      const until = quick ? await run(core.keepsSteps(doc), w) : 0;
      if (gone()) return false;
      // You changed something while this was going on: it goes on top of what came in (and is sent next time)
      for (let i = 0; store.changes() !== at; i++) {
        quick = false;
        const go = i < 2 ? (g) => run(g, w) : straight;
        at = store.changes();
        prev = await go(readSteps());
        if (store.changes() !== at) continue;
        const mine = (await go(core.mergeSteps(await go(core.stampSteps(prev, local, Date.now(), MAPS)), doc, now))).doc;
        next = await go(core.toStateSteps(mine));
        differs = await go(diffSteps(next, prev));
        if (gone()) return false;
      }
      const changedHere = writeLocal(next, prev, differs);
      if (docText !== text) store.write(`${n}sync_shadow`, docText);
      savedDoc = { text: docText, doc };
      ok();
      if (quick && !changedHere) settled = { n, id, changes: at, version: row.version, data: row.data, text, at: now, until };
      if (changedHere) for (const fn of listeners) { try { fn(); } catch (e) { console.error(e); } }
      return changedHere;
    }
    if (!gone()) setStatus({ ok: false, at: Date.now(), error: 'busy' });
  } catch (e) {
    if (gone()) return false;
    console.warn('sync failed', e);
    fails += 1; failedAt = Date.now();
    setStatus({ ok: false, at: Date.now(), error: String(e && e.message || e) });
  }
  return false;
}

/** After a failure, automatic syncs wait longer each time (a minute, two… up to ten): a server in trouble isn't helped by being asked over and over. */
let fails = 0; let failedAt = 0;
const holdingOff = () => fails > 0 && Date.now() - failedAt < Math.min(600000, 30000 * 2 ** Math.min(5, fails));
let due = false; // one is waiting for the remote to be still
async function auto() {
  if (holdingOff() || due) return;
  due = true;
  await still(); // not while you're moving about
  due = false;
  begin();
}

/** A sync a few seconds from now (many quick changes become one). */
export function soon(ms = 4000) {
  clearTimeout(timer);
  timer = setTimeout(() => { timer = null; auto(); }, ms);
}

/** A sync within a while, without putting off one already due (for resume points while playing). */
export function later(ms = 20000) {
  if (timer) return;
  timer = setTimeout(() => { timer = null; auto(); }, ms);
}

/** Starts listening to this TV's changes (once, at launch). */
let started = false;
export function start() {
  if (started) return;
  started = true;
  store.onAccountWrite((what) => { if (what === 'pos') later(); else soon(); });
  if (globalThis.document) {
    document.addEventListener('visibilitychange', () => { if (!document.hidden) soon(500); else if (timer || due) { clearTimeout(timer); timer = null; syncNow(); } });
  }
  // another device's changes show within half a minute while YM Player is on screen
  setInterval(() => { if (!globalThis.document || !document.hidden) auto(); }, 30000);
}

/** Forgets what was last synced for this account (after signing out or a new login). */
export function forget() {
  const n = store.accountNs();
  for (const k of ['sync_shadow', 'sync_keys', 'sync_status']) ls().removeItem(n + k);
}
