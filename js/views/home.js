// Home (HomeActivity.java + Cards.shelf/card): one vertical scroller holding the top bar, the
// rows kept on the TV (Continue Watching, Recent Channels, favourites) and the rows that need the
// library or the internet (Netflix UK Top 10, Recently Added). Row data and card routing live in
// js/home-rows.js; Top 10 in js/top10.js.
import * as store from '../store.js';
import * as repo from '../repo.js';
import * as nav from '../nav.js';
import * as top10 from '../top10.js';
import * as recs from '../recs.js';
import * as whatsNew from '../whats-new.js';
import * as updater from '../updater.js';
import * as sync from '../sync.js';
import * as newEps from '../new-episodes.js';
import * as filters from '../filters.js';
import * as savedHome from '../saved-home.js';
import { showItemMenu } from '../item-menu.js';
import { showDialog } from '../ui/dialog.js';
import { createHomePeek, undress } from '../home-peek.js';
import { router } from '../router.js';
import { LIVE, MOVIE, SERIES, key } from '../item.js';
import {
  localRows, remoteRows, recentlyAdded, cwCard, sig, liveSiblings, openTarget, favToast,
  LANDSCAPE, POSTER, CHANNEL, CW_HINT, FIRST_RUN, WELCOME,
} from '../home-rows.js';
import { mountSection, tabFocused } from '../ui/topbar.js';
import { shelfTitle, initials, watchedBadge, newBadge } from '../ui/widgets.js';
import { LONG_PRESS_MS } from '../ui/theme.js';
import { isOpen as dialogOpen } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import * as coach from '../ui/coach.js';
import { createMover, slideFrom, offsetNow, opened, curtain } from '../ui/mover.js';
import { createStrip } from '../ui/strip.js';
import * as pictures from '../pictures.js';
import * as backdrop from '../ui/backdrop.js';
import { u } from '../ui/theme.js';

export { deltaToShow } from '../ui/scroll.js';

export { FIRST_RUN, WELCOME };

const KEY_ENTER = 13;
const KEY_LEFT = 37; const KEY_UP = 38; const KEY_RIGHT = 39; const KEY_DOWN = 40;
const KEY_MENU = 10133;
export const TOP10_EVERY = 60 * 60000; // HomeActivity.TOP10_EVERY
export const COACH_DELAY_MS = 1500;
export const WHATS_NEW_DELAY_MS = 3000;
export const UPDATE_DELAY_MS = 6000;
/** The background takes a card's colour once you've stopped on it and the row has settled. */
export const TINT_AFTER_MS = 650;
export const NEW_EPISODES_DELAY_MS = 6000; // once Home has settled

// ------------------------------------------------------------ state kept between visits
// Android keeps HomeActivity alive under the screens it opens, with its loaded rows and focus.
// The router remounts Home instead, so that state lives here, per account.

const fresh = (acct) => ({
  acct, newMovies: null, newSeries: null, topMovies: null, topSeries: null, topSig: '', recRows: null, recSig: null,
  loadingNew: false, focus: null, scrollTop: 0, built: new Map(), filters: filters.getVersion(),
  ...savedHome.take(acct), // the app has just opened: what Home showed last time
});
let memo = fresh('');
const accountKey = () => store.login();
/** A new Home, with the rows the last one had until they've been looked up again (unless something has been hidden since). */
function anew(was) {
  const m = fresh(accountKey());
  if (was.acct === m.acct && was.filters === m.filters) for (const k of ['newMovies', 'newSeries', 'topMovies', 'topSeries', 'recRows', 'old']) m[k] = was[k];
  return m;
}
const save = (m) => savedHome.changed(m, () => !!mounted);
function memoNow() {
  const k = accountKey();
  if (memo.acct !== k) memo = fresh(k);
  return memo;
}
let mounted = null; // the Home on screen (or null)
let offSync = null;

/** Tests: forget everything kept between visits. */
export function _reset() { memo = fresh(''); mounted = null; }
export const _memo = () => memo;
export const _remoteChanged = () => { if (mounted) mounted.remoteChanged(); };

/** HomeActivity.loadNewArrivals: movies, then series; each fills its row when ready. */
async function loadNewArrivals() {
  const m = memoNow();
  m.loadingNew = true;
  let r = null;
  try { r = await recentlyAdded(MOVIE); } catch { r = null; }
  if (m !== memo) return;
  if (r) m.newMovies = r;
  if (mounted) mounted.remoteChanged(false);
  let r2 = null;
  try { r2 = await recentlyAdded(SERIES); } catch { r2 = null; }
  m.loadingNew = false;
  if (m !== memo) return;
  if (r2) m.newSeries = r2;
  if (mounted) mounted.remoteChanged(true);
  save(m);
}

/** HomeActivity.loadTop10: Netflix UK Top 10 matched to this library; rows rebuild only if it changed. */
async function loadTop10() {
  const m = memoNow();
  const r = await top10.enqueue(async () => {
    const d = await top10.refresh();
    if (!d) return savedHome.topOf(m);
    let movies = repo.cached(MOVIE); let series = repo.cached(SERIES);
    if (!movies && repo.hasLibrary()) movies = await repo.streams(MOVIE).catch(() => null);
    if (!series && repo.hasLibrary()) series = await repo.streams(SERIES).catch(() => null);
    return [await top10.matchAsync(d.films, movies), await top10.matchAsync(d.tv, series)];
  }).catch(() => null);
  save(m);
  if (!r || m !== memo) return;
  const s = `${sig(r[0])}|${sig(r[1])}`;
  if (s === m.topSig) return;
  m.topSig = s;
  [m.topMovies, m.topSeries] = r;
  if (mounted) mounted.remoteChanged(true);
}

/** HomeActivity.loadRecs: "Because you watched …" rows (TMDB recommendations that your provider has). */
async function loadRecs() {
  if (!store.homeShows('recommended')) return;
  const m = memoNow();
  const r = await top10.enqueue(async () => savedHome.recsOf(m, await recs.rows())).catch(() => null);
  save(m);
  if (!r || m !== memo) return;
  const s = r.map((row) => row.title + sig(row.items)).join('');
  if (s === m.recSig) return;
  m.recSig = s;
  m.recRows = r;
  if (mounted) mounted.remoteChanged(true);
}

// ------------------------------------------------------------ cards

/** Cards.card + Cards.shelf's per-item extras (progress, "… left", series art for episodes). */
export function renderCard(row, it, i, watched = null, fresh = newEps.seriesWithNew()) {
  const shape = row.shape;
  let image = it.icon || null; let sub = null; let progress = 0;
  if (shape === LANDSCAPE) ({ image, sub, progress } = cwCard(it));
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `card ${shape}`;
  b.dataset.tile = String(i); b.dataset.row = row.key; b.dataset.item = it.id; b.dataset.key = key(it);
  if (image) b.dataset.art = image;
  const art = document.createElement('span');
  art.className = 'art';
  // the picture is fetched when the card comes near the screen (fill)
  const img = document.createElement('img');
  img.alt = ''; img.decoding = 'async'; img.draggable = false;
  art.appendChild(img);
  b._pic = { image, it, wide: shape === LANDSCAPE };
  if (!image && shape !== POSTER) {
    const ph = document.createElement('span');
    ph.className = 'initials'; ph.textContent = initials(it.name);
    art.appendChild(ph);
  }
  if (progress > 0) {
    const bar = document.createElement('span');
    bar.className = 'progress';
    const fill = document.createElement('i');
    fill.style.width = `${Math.max(2, Math.min(100, progress * 100))}%`;
    bar.appendChild(fill);
    art.appendChild(bar);
  }
  if (watched ? watched.has(key(it)) : store.isWatched(it)) art.appendChild(watchedBadge());
  if (newEps.has(it, fresh)) art.appendChild(newBadge());
  const title = document.createElement('span');
  title.className = 'title'; title.textContent = it.name || '';
  if (shape === POSTER) { // it widens when you're on it: this uncovers it (js/ui/mover.js)
    const frame = document.createElement('span');
    frame.className = 'frame'; frame.appendChild(art);
    b.append(frame, title);
  } else b.append(art, title);
  if (sub) {
    const s = document.createElement('span');
    s.className = 'sub'; s.textContent = sub;
    b.appendChild(s);
  }
  return b;
}

/** Fetch a card's picture, once. */
export function fill(card) {
  const p = card && card._pic;
  if (!p) return;
  card._pic = null;
  const img = card.querySelector('.art img');
  pictures.load(img, p.image, p.it, { wide: p.wide, keep: true, ok: () => { const ph = card.querySelector('.initials'); if (ph) ph.remove(); } });
}

/** Pictures are fetched this many at a time while you're moving, this often (ms). */
const FILL_AT_ONCE = 4; const FILL_EVERY = 60;
/** Presses closer together than this are a key held down. */
const QUICK_MS = 200;
/** A widened poster (--peek-w in css/home.css), and how much wider than a plain one that is, in px. */
const PEEK_W = 523; const PEEK_EXTRA = u(PEEK_W - 196);
/** From one card to the next in a row (css: the card's width and --card-gap), in px. */
const PITCH = { [POSTER]: u(196 + 18), [CHANNEL]: u(220 + 18), [LANDSCAPE]: u(300 + 18) };
/** The cards a row has on the page: these many before the one in its first place, and up to these many after it. */
const BEFORE = 5; const AFTER = 11;
/** How high a row is without the details under it (css: title, and .strip), and how high those are, in px. */
const ROW_H = { [POSTER]: u(418), [CHANNEL]: u(248), [LANDSCAPE]: u(313) }; const INFO_H = u(116);
/** Cards for the rows further on are made in bits of this long (ms), between frames. */
const MAKE_MS = 4; const MAKE_MOST = 4; // (and no more at once than this: the browser has to lay them out too)

/** What a row shows, so an unchanged row is kept as it is (its pictures, place and preview too). */
function rowSig(row, watched, fresh) {
  return JSON.stringify([row.key, row.title, row.shape, row.sourceKey || 0, row.items.map((it) => {
    const c = row.shape === LANDSCAPE ? cwCard(it) : null;
    return [key(it), it.name, it.icon || '', watched.has(key(it)) ? 1 : 0, newEps.has(it, fresh) ? 1 : 0, c ? [c.image, c.sub, Math.round(c.progress * 100)] : 0];
  })]);
}

/** Cards.shelf: title (+ hint on Continue Watching), then a horizontal strip of cards. */
function renderShelf(row, watched = store.watchedKeys(), fresh = newEps.seriesWithNew()) { // read once per shelf, not once per card
  const sec = document.createElement('section');
  sec.className = 'home-row';
  sec.dataset.row = row.key; sec.dataset.title = row.title;
  const view = document.createElement('div');
  view.className = 'strip-view';
  const strip = createStrip({
    view, count: row.items.length, first: u(64), pitch: PITCH[row.shape], extra: PEEK_EXTRA,
    make: (i) => renderCard(row, row.items[i], i, watched, fresh), // (made as you get near it)
    off: undress,
  });
  strip.track.classList.add(row.shape);
  if (row.shape === LANDSCAPE && row.items.some((it) => cwCard(it).sub)) strip.track.classList.add('lines');
  // what the card you're on is (filled in by the Home preview), like Netflix
  const info = document.createElement('div');
  info.className = 'row-info'; info.hidden = true;
  sec.append(shelfTitle(row.title, row.key === 'continue' || row.key === 'queue' || row.sourceKey ? CW_HINT : ''), view, info);
  sec._row = row;
  sec._strip = strip;
  return sec;
}

// ------------------------------------------------------------ the view

export function homeView() {
  let root; let screen; let track; let bar; let localEl; let remoteEl; let emptyEl;
  let firstRun = false; let timers = []; let tick = null; let cancelTour = () => {};
  let holdTimer = null; let held = false; let holdCard = null; let holdAt = 0;
  let onKeyUp; let onClick; let onFocusIn; let onVisibility;
  let peek = null; // the highlighted film / series card widening into a preview

  const active = () => document.activeElement;
  const noFocus = () => !active() || active() === document.body || !active().isConnected;
  const shelves = () => [...localEl.children, ...remoteEl.children];
  const rowOf = (card) => card.closest('.home-row');
  const numberOf = (card) => Number(card.dataset.tile) || 0;
  /** Card i of a row (the last one if it hasn't that many), put on the page if need be. */
  const cardAt = (sec, i) => sec._strip.card(Math.min(i, sec._strip.count - 1));

  let page = null;             // the whole of Home, sliding up and down
  let instant = false;         // the next focus change lands at once (building, coming back)
  let remoteWaiting = false;   // new library rows are ready, but you're on one of the old ones

  function focusCard(card, smooth = false) {
    if (!card) return;
    instant = !smooth;
    card.focus({ preventScroll: true });
    instant = false;
    showCard(card, smooth); // already had the focus: still brought into view
  }

  /**
   * Where each row starts, and how high Home is, wherever it's scrolled to. Asked once and kept until
   * something changes them: asking has the browser lay the page out there and then.
   */
  let tops = new Map(); let height = 0;
  function topOf(sec) {
    if (!tops.has(sec)) {
      let y = 0;
      for (let e = sec; e && e !== track; e = e.offsetParent) y += e.offsetTop;
      tops.set(sec, y);
    }
    return tops.get(sec);
  }
  /** The details under a row came or went: the rows below it have moved (null: any may have). */
  function moved(sec) {
    const all = shelves(); height = 0;
    if (!sec) tops.clear(); else for (let i = all.indexOf(sec) + 1; i < all.length; i++) tops.delete(all[i]);
  }

  /**
   * Like Netflix: the row you're on is always in the same place, at the top (the first one keeps the
   * bar above it), and the card you're on is always in its first place, with a sliver of the one before.
   */
  function showCard(card, smooth, to = placeFor(card)) {
    if (!to) return;
    page.to(to.y, smooth);
    to.sec._strip.to(to.x, smooth);
    fillAround(to.sec, numberOf(card));
  }
  /** Where Home and the row have to be for that. */
  function placeFor(card) {
    const sec = rowOf(card);
    if (!sec || !page) return null;
    const top = topOf(sec); let y = top < u(200) ? 0 : top - u(12);
    if (y && shelves().length - shelves().indexOf(sec) < 4) { // near the end: Home stops at its last row
      height = height || page.content;
      y = Math.max(0, Math.min(y, height - page.view));
    }
    return { sec, x: sec._strip.x(numberOf(card)) - u(64), y };
  }

  /**
   * Pictures for what's on screen and next to it, nearest first; the rest wait until you come near.
   * A few at a time while you're moving, so decoding them never holds a move up.
   */
  let wanted = []; let filling = null; let here = null;
  function fillAround(sec, at) {
    sec._at = at; here = sec;
    if (instant) fillScreen();
    listWanted();
    if (instant) { wanted.forEach(fill); wanted = []; } else if (filling === null) fillSome();
    getReady();
  }
  function listWanted() {
    const all = shelves(); const r = all.indexOf(here);
    wanted = [];
    for (const i of [r, r + 1, r - 1, r + 2]) {
      if (!all[i]) continue;
      const s = all[i]._strip; const mid = all[i]._at || 0;
      const add = (c) => { const card = s.at(c); if (card && card._pic) wanted.push(card); };
      for (let c = mid; c < mid + AFTER; c++) add(c);
      for (let c = mid - 1; c >= mid - BEFORE; c--) add(c);
    }
  }
  function fillSome() {
    filling = null;
    if (!root || !wanted.length) return;
    wanted.splice(0, FILL_AT_ONCE).forEach(fill);
    filling = setTimeout(fillSome, FILL_EVERY);
  }

  /**
   * The rows you could go to next get their cards before you do, a few at a time once what the last
   * press changed is on the screen; the ones left far behind give theirs up. The row you're on
   * always has all of its own (land).
   */
  let making = null;
  /** The rows that have cards: what's on the screen first, then the next one each way, and the next but one up. */
  function nearRows() {
    const all = shelves(); const r = all.indexOf(here); const out = [];
    let y = r === 0 ? u(100) : 0; let i = r;
    for (; all[i] && y < page.view; i++) { out.push(all[i]); y += ROW_H[all[i]._row.shape] + (i === r ? INFO_H : 0); }
    return [...out, all[i], all[r - 1], all[r - 2]].filter(Boolean);
  }
  /** What shows of the rows round this one is there at once. */
  function fillScreen() { for (const sec of nearRows().slice(0, -1)) { const at = sec._at || 0; if (sec._strip.at(at) === null) sec._strip.keep(at - 1, at + 8); } }
  function getReady() {
    clearTimeout(making);
    const raf = globalThis.requestAnimationFrame;
    making = setTimeout(() => { if (raf) { raf(() => { clearTimeout(making); making = setTimeout(makeSome, 0); }); making = setTimeout(makeSome, 60); } else makeSome(); }, 0);
  }
  function makeSome() {
    making = null;
    if (!root || !here || !here.isConnected) return;
    const rows = nearRows(); const until = performance.now() + MAKE_MS; let made = 0;
    const again = () => { if (made) { listWanted(); if (filling === null) fillSome(); } getReady(); };
    for (const sec of rows) {
      const at = sec._at || 0;
      while (sec._strip.more(at - BEFORE, at + AFTER, Math.max(0, at - 1))) { made++; if (made >= MAKE_MOST || performance.now() > until) { again(); return; } }
    }
    for (const sec of shelves()) {
      if (rows.includes(sec) || sec._strip.from === sec._strip.end || sec.contains(active())) continue;
      sec._strip.keep(0, 0);
      if (performance.now() > until) { again(); return; }
    }
    if (made) { listWanted(); if (filling === null) fillSome(); }
  }

  /**
   * Runs `change` (a card widening, another going back to normal). The cards after them are put where
   * they'll end up, and the ones on screen then glide there from where they were, and the two are
   * uncovered and covered up in step with them, all on the graphics chip: nothing is laid out or
   * repainted while they move.
   * @param then  once the cards are in their places, before anything is set moving
   */
  function glide(ones, smooth, change, then) {
    const near = []; const secs = new Set(ones.map(rowOf).filter(Boolean));
    for (const sec of secs) {
      const s = sec._strip; const mine = ones.filter((c) => c.parentNode === s.track);
      const at = Math.min(...mine.map(numberOf)); const end = s.pos + s.view + PEEK_EXTRA;
      for (let i = Math.max(s.from, at - 3); i < s.end && s.x(i) <= end; i++) {
        const c = s.at(i);
        near.push({ c, s, i, x: s.x(i) + offsetNow(c), e: mine.includes(c) ? opened(c, c.classList.contains('peek') ? 1 : 0) : 0 });
      }
    }
    change();
    for (const sec of secs) {
      const w = ones.find((c) => c.classList.contains('peek') && c.classList.contains('poster') && c.parentNode === sec._strip.track);
      sec._strip.widen(w ? numberOf(w) : -1);
    }
    if (then) then();
    for (const { c, s, i, x, e } of near) {
      slideFrom(c, smooth ? x - s.x(i) : 0, s.x(i));
      const wide = c.classList.contains('peek');
      if (c.classList.contains('poster') && (e !== (wide ? 1 : 0) || c.classList.contains('peek-out'))) fold(c, smooth ? e : (wide ? 1 : 0), wide ? 1 : 0);
    }
  }

  /** A poster card on its way from e (how far open it looks) to its wide shape, or back to its own. */
  function fold(c, e, to) {
    const art = c.querySelector('.art');
    let edge = art.querySelector('.edge');
    if (to && !edge) { edge = document.createElement('span'); edge.className = 'edge'; art.appendChild(edge); }
    curtain(c, e, to, {
      frame: art.parentNode, art, pic: art.querySelector('img'), edges: [edge, art.querySelector('.watched-badge')].filter(Boolean),
      wide: u(PEEK_W), extra: PEEK_EXTRA, picWidth: u(196),
      done: () => { if (!to) undress(c); else if (!art.classList.contains('has-wide')) art.classList.add('crisp'); }, // still only the poster: drawn at its full size now it's still
    });
  }

  /**
   * The card an arrow leads to: along the row (never out of its end into another row), or the one
   * in the first place of the next row (each row stays where you left it).
   * @returns the card, null (nowhere to go) or undefined (up to the top bar)
   */
  function neighbour(card, code) {
    const sec = rowOf(card);
    if (code === KEY_LEFT) return sec._strip.card(numberOf(card) - 1);
    if (code === KEY_RIGHT) return sec._strip.card(numberOf(card) + 1);
    const all = shelves();
    const i = all.indexOf(sec) + (code === KEY_DOWN ? 1 : -1);
    if (i < 0) return undefined;
    if (!all[i]) return null;
    return placeOf(all[i]);
  }
  let back = false; // you're going left along the row
  /** The cards the arrows lead to from here (from the top bar: the first row's), the way you're going first. */
  function nextTo(c) {
    if (!c.closest('.home-row')) { const s = shelves()[0]; return s ? [placeOf(s)] : []; }
    const on = (n) => rowOf(c)._strip.at(numberOf(c) + (back ? -n : n));
    return [on(1), neighbour(c, KEY_DOWN), on(-1), neighbour(c, KEY_UP), on(2)];
  }
  /** The card in a row's first place: where you were in it. */
  const placeOf = (sec) => cardAt(sec, sec._at || 0);

  let landedAt = 0;
  /** A card takes the focus. */
  function land(card) {
    const sec = rowOf(card); const at = numberOf(card);
    const smooth = !instant;
    backdrop.tint(card.dataset.art, TINT_AFTER_MS);
    // a key held down: the card widens once you stop, so the row just runs past
    const now = Date.now(); const quick = smooth && now - landedAt < QUICK_MS;
    landedAt = now;
    sec._strip.keep(Math.min(at - BEFORE, at), at + AFTER); // everything the move uncovers is there before it starts
    const before = topOf(sec); let to = null; let by = 0;
    glide([card, peek.card].filter(Boolean), smooth, () => peek.focus(card, quick), () => {
      to = placeFor(card); by = topOf(sec) - before;
    });
    page.shift(by); // details put away in a row above: stay where we are, then glide
    showCard(card, smooth, to);
  }

  /** HomeActivity.focusFirstCard. With no cards at all, the window's first focusable is the Home tab. */
  function focusFirstCard() {
    const first = shelves()[0];
    if (first) { focusCard(cardAt(first, 0)); return; }
    if (noFocus()) bar.el.querySelector('[data-current]')?.focus({ preventScroll: true });
  }

  function updateEmpty() {
    const none = !localEl.children.length && !remoteEl.children.length;
    emptyEl.textContent = none ? (firstRun ? FIRST_RUN : WELCOME) : '';
    emptyEl.hidden = !none;
  }

  /**
   * Puts these rows in `box`. A row that hasn't changed stays exactly as it is, so nothing flashes,
   * reloads or loses its place; only new or changed ones are made.
   */
  function fillRows(box, rows) {
    const watched = store.watchedKeys(); const fresh = newEps.seriesWithNew();
    const f = active(); const anchor = f && f.closest && rowOf(f);
    const before = anchor && page ? topOf(anchor) : null;
    const want = rows.map((row) => {
      const s = rowSig(row, watched, fresh);
      let sec = memo.built.get(s);
      if (!sec) { sec = renderShelf(row, watched, fresh); sec._sig = s; memo.built.set(s, sec); }
      sec._row = row;
      return sec;
    });
    const keep = new Set(want);
    for (const c of [...box.children]) if (!keep.has(c)) { c.remove(); memo.built.delete(c._sig); }
    let ref = box.firstChild;
    for (const sec of want) {
      // the row you're on is never moved (that would drop the focus): the others move round it
      while (ref && ref !== sec && sec.parentNode === box && sec.contains(active())) { const n = ref.nextSibling; box.appendChild(ref); ref = n; }
      if (ref === sec) ref = ref.nextSibling; else box.insertBefore(sec, ref);
    }
    updateEmpty();
    moved(null);
    if (before !== null && anchor.isConnected && page) page.shift(topOf(anchor) - before);
    if (page) {
      const on = active()?.closest?.('.home-row');
      if (on) fillAround(on, numberOf(active()));
      else if (!here || !here.isConnected) here = shelves()[0] || null;
      if (!on && here) { fillScreen(); listWanted(); wanted.forEach(fill); wanted = []; getReady(); }
    }
  }

  const buildLocal = () => fillRows(localEl, localRows());
  function buildRemote() { remoteWaiting = false; fillRows(remoteEl, remoteRows(memo)); }

  /**
   * New rows have arrived in the background. If the row you're on would change, they wait until you
   * leave those rows: swapping them lost your place and stopped the preview.
   */
  function remoteChanged() {
    if (!root) return;
    const f = active();
    if (remoteEl.contains(f)) {
      const mine = rowOf(f)._sig; const watched = store.watchedKeys(); const fresh = newEps.seriesWithNew();
      if (!remoteRows(memo).some((r) => rowSig(r, watched, fresh) === mine)) { remoteWaiting = true; return; }
    }
    buildRemote();
    if (noFocus()) focusFirstCard();
  }

  /** HomeActivity.refreshKeepingPlace: rebuild the local rows, keep focus on the same shelf and card. */
  function refreshKeepingPlace(card) {
    let shelfTitleText = null; let shelfIndex = -1; let cardIndex = 0;
    const k = card && card.dataset ? card.dataset.key : null; const had = card === active();
    const sec = card && rowOf(card);
    if (sec) {
      cardIndex = numberOf(card);
      if (sec.parentElement === localEl) {
        shelfIndex = [...localEl.children].indexOf(sec);
        shelfTitleText = sec.dataset.title;
      }
    }
    buildLocal();
    if (shelfIndex < 0) return;
    if (had && card.isConnected && card === active()) return; // its row didn't change
    let target = [...localEl.children].find((s) => s.dataset.title === shelfTitleText) || null;
    if (!target && localEl.children.length) {
      target = localEl.children[Math.min(shelfIndex, localEl.children.length - 1)];
      cardIndex = 0;
    }
    if (!target) { focusFirstCard(); return; }
    const same = target._row.items.findIndex((it) => key(it) === k);
    focusCard(cardAt(target, same >= 0 ? same : cardIndex));
  }

  const itemOf = (card) => {
    const sec = rowOf(card);
    return sec && sec._row ? { row: sec._row, it: sec._row.items[Number(card.dataset.tile)] } : null;
  };

  /** HomeActivity.pick -> Open.item. */
  function pick(card) {
    const x = itemOf(card);
    if (!x || !x.it) return;
    const t = openTarget(x.it, x.it.type === 'live' ? liveSiblings(x.it) : null);
    router.go(t.name, t.params);
  }

  /** Hold OK / ☰: a channel goes straight in / out of favourites; anything else gets its options. */
  function menu(card) {
    const x = itemOf(card);
    if (!x || !x.it) return;
    const { it } = x;
    if (it.type === LIVE && x.row.key !== 'recent') {
      const now = store.toggleFav(it);
      toast(favToast(now, it));
      refreshKeepingPlace(card);
      return;
    }
    card.classList.add('keep-focus'); // the dialog has focus; the card still looks focused beneath it
    if (peek) peek.leave();
    const ask = x.row.sourceKey ? recMenu(x.row, it) : showItemMenu(it);
    ask.then((changed) => {
      card.classList.remove('keep-focus');
      if (!changed || !root) return;
      const inRemote = remoteEl.contains(card);
      const idx = numberOf(card); const title = rowOf(card)?.dataset.title;
      refreshKeepingPlace(card.isConnected ? card : active());
      if (inRemote) { // the ✓ on a Top 10 / Because You Watched / Recently Added card
        buildRemote();
        const sec = [...remoteEl.children].find((s) => s.dataset.title === title);
        if (sec) focusCard(cardAt(sec, idx)); else focusFirstCard();
      }
    });
  }

  /**
   * Hold OK on a "Because you watched X" card: this title's own options, or stop basing rows on X.
   * Resolves true when something changed.
   */
  async function recMenu(row, it) {
    const which = await showDialog({ title: row.title, items: [`Options for ${it.name || ''}…`, `Don't recommend based on ${row.sourceName}`] }).result;
    if (which === 0) return showItemMenu(it);
    if (which !== 1) return false;
    store.blockRec(row.sourceKey);
    toast(`You won't see recommendations based on ${row.sourceName}`);
    memo.recSig = null;
    loadRecs(); // the next thing you watched takes its place
    return true;
  }

  /** HomeActivity.homeTour (Settings → Show Tutorial runs it again). */
  function homeTour() {
    cancelTour = coach.show('home', [
      { target: bar.el, title: 'Getting around',
        body: 'Move along the top bar to switch between Home, Live TV, Movies, Series, Search and Settings. Just pause on one and it opens.' },
      { target: () => localEl.firstElementChild || remoteEl.firstElementChild, title: 'Your Home screen',
        body: 'Continue Watching, Recent Channels, your favourites and the UK Top 10 all live here. '
          + 'Hold OK on a card to favourite it, add it to your Queue, mark it watched or remove it from Continue Watching.' },
      { target: null, title: 'Make it yours',
        body: 'In Settings you can choose which rows Home shows, hide countries and categories you never watch, '
          + 'change subtitle style and switch accounts. You can watch this tour again from Settings too.' },
    ], () => !!root);
  }

  /** HomeActivity.startLibrary: the saved library (instant), refreshed in the background when due. */
  function startLibrary() {
    if (repo.isRefreshing()) { loadNewArrivals(); return; } // Setup is still finishing Movies & Series
    if (repo.isDue() && !repo.hasLibrary()) {
      // First run for this account: download everything once, then fill the rows.
      if (!localEl.children.length) { firstRun = true; updateEmpty(); }
      repo.refreshAll().catch(() => {}).then(() => {
        firstRun = false;
        if (root) updateEmpty();
        loadNewArrivals();
      });
    } else {
      loadNewArrivals();
      repo.preload();
      repo.refreshIfDue(() => loadNewArrivals());
    }
  }

  /** onStart: Top 10 now (cheap when not due), then hourly while Home is on screen. */
  function startTop10() {
    clearInterval(tick);
    loadTop10();
    tick = setInterval(loadTop10, TOP10_EVERY);
  }

  /** Where focus was, so coming back lands as HomeActivity.onResume / TopBar.onHomeResumed do. */
  function rememberFocus() {
    const f = active();
    if (!f || !screen || !screen.contains(f)) { memo.focus = null; return; }
    if (bar.el.contains(f)) { memo.focus = { where: 'bar' }; return; }
    const sec = rowOf(f);
    memo.focus = sec ? {
      where: localEl.contains(sec) ? 'local' : 'remote', title: sec.dataset.title, index: numberOf(f),
    } : null;
  }

  function restoreFocus(saved) {
    if (tabFocused()) return; // came by hover: the tab keeps it
    if (!saved || saved.where === 'local') { focusFirstCard(); return; }
    if (saved.where === 'bar') { bar.el.querySelector('[data-current]')?.focus({ preventScroll: true }); return; }
    const sec = [...remoteEl.children].find((s) => s.dataset.title === saved.title);
    if (sec) focusCard(cardAt(sec, saved.index)); else focusFirstCard();
  }

  return {
    async mount(rootEl) {
      // Back/backTo remount the entry that is already on top; go/replace/resetTo create a new Home.
      const resumed = router.current()?.name === 'home';
      if (!resumed) {
        // back on the Home tab: start at the top again, but with the rows already made
        const { built, acct } = memo;
        memo = anew(memo);
        if (acct === memo.acct) { memo.built = built; for (const s of built.values()) { s._strip.to(0, false); s._at = 0; } }
      }
      else memoNow();
      root = rootEl;
      // the top bar and the rows are one sheet, sliding behind the screen's edges
      track = document.createElement('div');
      track.className = 'home-track';
      const arrange = (s) => { track.append(s.bar.el, s.page); s.el.appendChild(track); };
      const sec = mountSection(root, 'home', { arrange, tint: false, parts: true, onDown: () => { const s = shelves()[0]; if (s) focusCard(placeOf(s), true); } });
      bar = sec.bar; screen = sec.el;
      screen.dataset.ownScroll = '';
      page = createMover(screen, track, true, () => globalThis.innerHeight);
      const body = document.createElement('div');
      body.className = 'home';
      localEl = document.createElement('div'); localEl.className = 'home-local';
      remoteEl = document.createElement('div'); remoteEl.className = 'home-remote';
      emptyEl = document.createElement('p'); emptyEl.className = 'home-empty'; emptyEl.hidden = true;
      body.append(localEl, remoteEl, emptyEl);
      sec.page.appendChild(body);

      peek = createHomePeek({
        folds: true,
        widen: (card, change) => { glide([card], true, change); showCard(card, true); },
        itemOf: (card) => { const x = itemOf(card); return x ? x.it : null; },
        near: nextTo, resized: moved,
        revealInfo: () => { const c = active(); if (root && c && c.classList.contains('card')) showCard(c, true); },
      });
      onFocusIn = (e) => {
        const t = e.target;
        if (remoteWaiting && !remoteEl.contains(t)) setTimeout(() => { if (root && remoteWaiting) remoteChanged(); }, 0);
        if (t.classList.contains('card')) { land(t); return; }
        glide([peek.card].filter(Boolean), !instant, () => peek.focus(t));
        if (bar.el.contains(t)) page.to(0, !instant); // back up to the top bar: all the way to the top, as Home first opened
      };
      screen.addEventListener('focusin', onFocusIn);
      onClick = (e) => {
        const card = e.target.closest && e.target.closest('.card');
        if (card && localEl.contains(card) || card && remoteEl.contains(card)) pick(card);
      };
      body.addEventListener('click', onClick);
      onKeyUp = (e) => {
        if (e.keyCode !== KEY_ENTER) return;
        const wasHold = held; const pending = holdTimer !== null; const card = holdCard;
        clearTimeout(holdTimer); holdTimer = null; held = false; holdCard = null;
        if (pending && !wasHold && root && card && card === active()) pick(card);
      };
      document.addEventListener('keyup', onKeyUp);
      onVisibility = () => {
        if (document.hidden && peek) peek.release();
        if (document.hidden) { clearInterval(tick); tick = null; } else if (root && !tick) startTop10();
      };
      document.addEventListener('visibilitychange', onVisibility);
      nav.register(root);

      sec.part(() => { if (!root) return; start(); sec.done(); });

      function start() {
        mounted = { remoteChanged };
        repo.setOnUpdated(() => { loadNewArrivals(); loadTop10(); loadRecs(); }); // Movies/Series replaced in the background

        buildLocal();
        if (resumed) {
          buildRemote();
          const saved = memo.focus;
          page.to(tabFocused() ? 0 : memo.scrollTop, false);
          restoreFocus(saved);
          if ((!memo.newMovies || !memo.newSeries) && !memo.loadingNew) loadNewArrivals();
        } else {
          buildRemote();
          startLibrary();
          if (!tabFocused()) focusFirstCard();
          timers.push(setTimeout(() => { if (root) coach.offer(homeTour); }, COACH_DELAY_MS));
          // Just updated? Say what's new (not over the tutorial or another dialog).
          timers.push(setTimeout(() => { if (root && !coach.showing() && !dialogOpen()) whatsNew.maybeShow(); }, WHATS_NEW_DELAY_MS));
          timers.push(setTimeout(() => { updater.check(false, () => !!root && !coach.showing() && !dialogOpen()); }, UPDATE_DELAY_MS));
        }
        startTop10();
        loadRecs(); // cached for a few hours
        // another device changed something: show it (Continue Watching, favourites…)
        offSync = sync.onChange(() => { if (root) refreshKeepingPlace(active()); });
        sync.soon(800);
        timers.push(setTimeout(() => {
          newEps.check().then((changed) => {
            if (!changed || !root) return;
            const f = active(); const inRemote = remoteEl.contains(f);
            buildLocal();
            if (inRemote) remoteChanged(); else { refreshKeepingPlace(active()); buildRemote(); }
          });
        }, NEW_EPISODES_DELAY_MS));
      }
    },
    onKey(e) {
      const f = active();
      const onCard = root && f && f.classList && f.classList.contains('card') && root.contains(f);
      if (!onCard) return false;
      if (e.keyCode === KEY_MENU) { e.preventDefault(); menu(f); return true; }
      if (e.keyCode >= KEY_LEFT && e.keyCode <= KEY_DOWN) {
        const to = neighbour(f, e.keyCode);
        e.preventDefault();
        if (to === undefined) { bar.tab('home').focus({ preventScroll: true }); return true; } // up from the first row
        if (e.keyCode === KEY_LEFT || e.keyCode === KEY_RIGHT) back = e.keyCode === KEY_LEFT;
        if (to) to.focus({ preventScroll: true });
        return true;
      }
      if (e.keyCode === KEY_ENTER) {
        // OK is decided on release: a short press opens, a hold (LONG_PRESS_MS) is the menu.
        e.preventDefault();
        if (!e.repeat && holdTimer === null && !held) {
          holdCard = f; holdAt = Date.now();
          holdTimer = setTimeout(() => { holdTimer = null; held = true; if (root && holdCard === active()) menu(holdCard); }, LONG_PRESS_MS);
        } else if (holdTimer !== null && !held && Date.now() - holdAt >= LONG_PRESS_MS) {
          // the key is still coming in and the timer hasn't had its turn yet: open it now
          clearTimeout(holdTimer); holdTimer = null; held = true;
          if (root && holdCard === active()) menu(holdCard);
        }
        return true;
      }
      return false;
    },
    unmount() {
      if (peek) { peek.release(); peek = null; }
      if (screen) { rememberFocus(); memo.scrollTop = page.pos; }
      mounted = null;
      if (offSync) { offSync(); offSync = null; }
      cancelTour(); coach.dismiss();
      timers.forEach(clearTimeout); timers = [];
      clearInterval(tick); tick = null;
      clearTimeout(holdTimer); holdTimer = null; held = false; holdCard = null;
      document.removeEventListener('keyup', onKeyUp);
      document.removeEventListener('visibilitychange', onVisibility);
      if (screen) screen.removeEventListener('focusin', onFocusIn);
      clearTimeout(filling); filling = null; wanted = []; clearTimeout(making); making = null; here = null;
      root = screen = track = page = bar = localEl = remoteEl = emptyEl = null;
    },
  };
}
