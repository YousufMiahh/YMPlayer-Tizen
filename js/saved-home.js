// What Home showed last time, kept on the TV so that it's all there the moment the app opens: the rows
// that have to be worked out (Top 10, Because you watched, Recently Added), what's known about the
// titles you could land on first, and their pictures (js/saved-pictures.js). Read while the launch
// animation plays; the real rows then come as ever, and only what's different changes.
// One record per login, good only with the token the account has in localStorage: that goes the moment the account does.
import * as store from './store.js';
import * as repo from './repo.js';
import * as filters from './filters.js';
import * as tmdb from './tmdb.js';
import * as recs from './recs.js';
import * as pictures from './pictures.js';
import * as saved from './saved-pictures.js';
import { localRows, remoteRows, cwCard, LANDSCAPE, POSTER, CHANNEL } from './home-rows.js';
import { widen } from './home-peek.js';
import { LIVE, MOVIE, SERIES, fromJson, key } from './item.js';
import { still, work, breathe } from './quiet.js';

/** Once Home's rows have been left alone this long, they're saved. */
export const SAVE_AFTER_MS = 4000;
/** The launch's decoded pictures are held on to until Home has surely drawn them. */
const RELEASE_MS = 5000;
const ABOUT_MS = 7 * 86400000;
const VERSION = 1;
const LISTS = ['topMovies', 'topSeries', 'newMovies', 'newSeries'];
/** How many cards of a row are on the screen (a few px of the last). */
const ACROSS = { [POSTER]: 10, [CHANNEL]: 9, [LANDSCAPE]: 7 };
/** Rows on the screen when Home opens, and in the next screenful. */
const FIRST_ROWS = 3; const NEXT_ROWS = 6;

let found = null;  // for the Home about to open: {acct, its lists}
let abouts = {};   // card -> { it, d, at }
let last = ''; let timer = null;

// ------------------------------------------------------------ what it needs

const wide = (row) => row.shape === LANDSCAPE;
/** The cards an arrow or two can take you to when Home opens. */
function landing(rows) {
  if (store.homePreviews() === 0) return [];
  return rows.slice(0, 5).flatMap((r, i) => (r.shape === CHANNEL ? [] : r.items.slice(0, i ? 1 : 3))).filter((it) => it.type !== LIVE);
}
/** The addresses of Home's pictures: on the screen at first, the next screenful, and the rest within reach. */
function wanted(rows) {
  const of = (l) => l.flatMap((r) => r.items.slice(0, ACROSS[r.shape]).map((it) => pictures.addressOf(wide(r) ? cwCard(it).image : it.icon, it, wide(r)))).filter(Boolean);
  const big = landing(rows).flatMap((it) => { const d = tmdb.aboutNow(it); return d ? [d.backdrop, d.logo] : []; }).filter(Boolean);
  return { first: of(rows.slice(0, FIRST_ROWS)), big, next: of(rows.slice(FIRST_ROWS, NEXT_ROWS)), rest: of(rows.slice(NEXT_ROWS)) };
}
const inOrder = (w) => [...new Set([...w.first, ...w.big, ...w.next, ...w.rest])];
const rowsOf = (m) => [...localRows(), ...remoteRows(m)];

// ------------------------------------------------------------ the app opens

const items = (l) => (Array.isArray(l) ? l.filter((x) => x && typeof x === 'object').map(fromJson).filter((it) => it.type && it.id) : null);

/** Nothing from a category or country hidden since. */
async function withoutHidden(lists) {
  const ok = new Set();
  for (const type of [MOVIE, SERIES]) for (const it of await filters.items(type, lists.flat().filter((x) => x.type === type))) ok.add(it);
  return lists.map((l) => l.filter((it) => ok.has(it)));
}

/** The saved rows, as they may be shown today. */
async function tidy(r) {
  const out = {}; const done = store.watchedKeys();
  for (const k of LISTS) out[k] = items(r[k]);
  const recs = Array.isArray(r.recRows) ? r.recRows.filter((x) => x && typeof x.title === 'string' && Array.isArray(x.items)) : null;
  const recItems = (recs || []).map((x) => items(x.items).filter((it) => !done.has(key(it))));
  const [movies, series, ...rest] = await withoutHidden([out.newMovies || [], out.newSeries || [], ...recItems]);
  if (out.newMovies) out.newMovies = movies;
  if (out.newSeries) out.newSeries = series;
  out.recRows = recs && recs.map((x, i) => ({ ...x, items: rest[i] }));
  return out;
}

/** While the logo shows. Nothing waits for it. @param going  () => false once Home is on its way */
export async function prepare(going = () => true) {
  found = null;
  if (!store.hasAccount() || !repo.hasLibrary() || !await saved.open()) return;
  const acct = store.login();
  const r = await saved.read(acct).catch(() => null);
  if (!r) return;
  try {
    if (r.v !== VERSION || !r.token || r.token !== store.homeToken()) throw new Error('not ours');
    const rows = await tidy(r.rows);
    for (const [k, a] of Object.entries(r.about || {})) if (a && a.it && a.d && Date.now() - a.at < ABOUT_MS) { abouts[k] = a; tmdb.tell(a.it, a.d); }
    if (!going() || store.login() !== acct) return;
    found = { acct, ...rows };
  } catch { await saved.erase(acct).catch(() => {}); return; } // damaged, or an account that has gone
  const all = rowsOf(found); const w = wanted(all);
  saved.pin(inOrder(w));
  await breathe();
  const big = landing(all);
  if (big.length) widen(big[0]); // the card you'll be on
  await saved.ready(w.first, w.next, going);
  for (const it of big.slice(1)) { if (!going()) return; await widen(it); }
}

/** The rows for a Home that starts from nothing (js/views/home.js's memo): once. */
export function take(acct) {
  if (!found || found.acct !== acct) return null;
  const { acct: _, ...rows } = found; found = null;
  setTimeout(saved.release, RELEASE_MS);
  return { ...rows, old: true };
}

// ------------------------------------------------------------ once the library is there

/** These lists with what the library says about each title now; what has gone, or is hidden, is left out. */
async function stillThere(lists) {
  const now = new Map(); const w = work();
  for (const type of [MOVIE, SERIES]) {
    const ids = new Set(lists.flat().filter((it) => it.type === type).map((it) => it.id));
    const all = ids.size ? await repo.streams(type) : [];
    for (let i = 0; i < all.length; i++) { if (ids.has(all[i].id)) now.set(key(all[i]), all[i]); if (i % 500 === 499 && w.over()) await w.next(); }
  }
  return lists.map((l) => l.map((it) => now.get(key(it))).filter(Boolean));
}
/** The Top 10 couldn't be had: the saved one, as far as you still have it. */
export async function topOf(m) {
  if (!m.old || !(m.topMovies || m.topSeries)) return null;
  return stillThere([m.topMovies || [], m.topSeries || []]).catch(() => null);
}
/** TMDB couldn't be reached, so these are only part of it: the saved rows, as far as you still have them. */
export async function recsOf(m, fresh) {
  if (!m.old || !tmdb.state.failed || !m.recRows || !m.recRows.length || !recs.sources().length) return fresh;
  try {
    const l = await withoutHidden(await stillThere(m.recRows.map((r) => r.items)));
    return m.recRows.map((r, i) => ({ ...r, items: l[i] })).filter((r) => r.items.length);
  } catch { return fresh; }
}

// ------------------------------------------------------------ saving

/** Home's rows may have changed. @param here  () => whether Home is on the screen: pictures are only fetched then */
export function changed(m, here) {
  if (!saved.on() || !m.acct) return;
  clearTimeout(timer);
  timer = setTimeout(() => { save(m, here).catch(() => {}); }, SAVE_AFTER_MS);
}

async function save(m, here) {
  const out = store.removals();
  const same = () => store.removals() === out && store.login() === m.acct && store.hasAccount();
  await still();
  if (!same()) return;
  const rows = {};
  for (const k of [...LISTS, 'recRows']) rows[k] = m[k] || null;
  await keep(m.acct, rows, same);
  const known = {};
  for (const it of landing(rowsOf(m))) {
    if (!here() || !same()) return;
    await still();
    const d = await tmdb.about(it, { ahead: true }).catch(() => null);
    if (!d || tmdb.aboutNow(it) !== d) continue; // (not all there is: it'll be asked for again)
    const k = `${key(it)}|${it.name}`; const was = abouts[k];
    const { type, id, name, parentId, parentName, tmdb: t } = it;
    known[k] = was && was.d === d ? was : { it: fromJson({ type, id, name, parentId, parentName, tmdb: t }), d, at: Date.now() };
  }
  if (!same()) return;
  abouts = known;
  await keep(m.acct, rows, same);
  const list = inOrder(wanted(rowsOf(m)));
  saved.pin(list);
  await saved.collect(list, () => here() && same());
}

async function keep(acct, rows, same) {
  const text = JSON.stringify([acct, rows, abouts]);
  if (text === last) return;
  const token = store.homeToken(true);
  if (!token) return;
  await saved.write(acct, { v: VERSION, token, rows, about: abouts });
  if (same()) last = text;
}

/** An account has been removed: what was saved for it goes, and every picture with the last one. */
store.onRemove((acct, none) => {
  clearTimeout(timer); last = ''; abouts = {};
  if (found && found.acct === acct) found = null;
  saved.open().then((ok) => (ok ? (none ? saved.clear() : saved.erase(acct)) : null)).catch(() => {});
});

/** Tests. */
export function _reset() { clearTimeout(timer); found = null; abouts = {}; last = ''; }
