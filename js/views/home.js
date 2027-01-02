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
import { showItemMenu } from '../item-menu.js';
import { showDialog } from '../ui/dialog.js';
import { createHomePeek } from '../home-peek.js';
import { router } from '../router.js';
import { LIVE, MOVIE, SERIES, key } from '../item.js';
import {
  localRows, remoteRows, recentlyAdded, cwCard, sig, liveSiblings, openTarget, favToast,
  LANDSCAPE, POSTER, CW_HINT, FIRST_RUN, WELCOME,
} from '../home-rows.js';
import { mountSection, tabFocused } from '../ui/topbar.js';
import { shelfTitle, initials, watchedBadge, newBadge } from '../ui/widgets.js';
import { LONG_PRESS_MS } from '../ui/theme.js';
import { isOpen as dialogOpen } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import * as coach from '../ui/coach.js';
import { createMover, slideFrom, offsetNow } from '../ui/mover.js';
import * as pictures from '../pictures.js';
import * as backdrop from '../ui/backdrop.js';
import { u } from '../ui/theme.js';

export { deltaToShow } from '../ui/scroll.js';

export { FIRST_RUN, WELCOME };

const KEY_ENTER = 13;
const KEY_LEFT = 37; const KEY_RIGHT = 39; const KEY_DOWN = 40;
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
  loadingNew: false, focus: null, scrollTop: 0, built: new Map(),
});
let memo = fresh('');
const accountKey = () => { const a = store.current(); return a ? `${a.id}|${a.server}|${a.user}` : ''; };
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
}

/** HomeActivity.loadTop10: Netflix UK Top 10 matched to this library; rows rebuild only if it changed. */
async function loadTop10() {
  const m = memoNow();
  const r = await top10.enqueue(async () => {
    const d = await top10.refresh();
    if (!d) return null;
    let movies = repo.cached(MOVIE); let series = repo.cached(SERIES);
    if (!movies && repo.hasLibrary()) movies = await repo.streams(MOVIE).catch(() => null);
    if (!series && repo.hasLibrary()) series = await repo.streams(SERIES).catch(() => null);
    return [await top10.matchAsync(d.films, movies), await top10.matchAsync(d.tv, series)];
  }).catch(() => null);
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
  const r = await top10.enqueue(() => recs.rows()).catch(() => null);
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
  b.append(art, title);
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
  pictures.load(img, p.image, p.it, { wide: p.wide, ok: () => { const ph = card.querySelector('.initials'); if (ph) ph.remove(); } });
}

/** Pictures are fetched this many at a time while you're moving, this often (ms). */
const FILL_AT_ONCE = 4; const FILL_EVERY = 60;
/** Presses closer together than this are a key held down. */
const QUICK_MS = 200;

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
  const strip = document.createElement('div');
  strip.className = 'strip';
  const view = document.createElement('div');
  view.className = 'strip-view';
  view.appendChild(strip);
  row.items.forEach((it, i) => strip.appendChild(renderCard(row, it, i, watched, fresh)));
  // what the card you're on is (filled in by the Home preview), like Netflix
  const info = document.createElement('div');
  info.className = 'row-info'; info.hidden = true;
  sec.append(shelfTitle(row.title, row.key === 'continue' || row.key === 'queue' || row.sourceKey ? CW_HINT : ''), view, info);
  sec._row = row;
  sec._strip = createMover(view, strip, false);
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
  const cards = (sec) => [...sec.querySelectorAll('.card')];
  const shelves = () => [...localEl.children, ...remoteEl.children];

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

  /** Top of an element inside Home, wherever Home is scrolled to. */
  function topOf(el) {
    let y = 0;
    for (let e = el; e && e !== track; e = e.offsetParent) y += e.offsetTop;
    return y;
  }

  /**
   * Like Netflix: the row you're on is always in the same place, at the top (the first one keeps the
   * bar above it), and the card you're on is always in its first place, with a sliver of the one before.
   */
  function showCard(card, smooth) {
    const sec = card.closest('.home-row');
    if (!sec || !page) return;
    const top = topOf(sec);
    page.to(top < u(200) ? 0 : Math.max(0, Math.min(top - u(12), page.content - page.view)), smooth);
    sec._strip.to(card.offsetLeft - u(64), smooth);
    fillAround(sec, Number(card.dataset.tile) || 0);
  }

  /**
   * Pictures for what's on screen and next to it, nearest first; the rest wait until you come near.
   * A few at a time while you're moving, so decoding them never holds a move up.
   */
  let wanted = []; let filling = null;
  function fillAround(sec, at) {
    const all = shelves(); const r = all.indexOf(sec);
    sec._at = at;
    wanted = [];
    for (const i of [r, r + 1, r - 1, r + 2]) {
      if (!all[i]) continue;
      const list = all[i]._strip.track.children; const mid = all[i]._at || 0;
      for (let c = mid; c < Math.min(list.length, mid + 11); c++) if (list[c]._pic) wanted.push(list[c]);
      for (let c = mid - 1; c >= Math.max(0, mid - 5); c--) if (list[c]._pic) wanted.push(list[c]);
    }
    if (instant) { wanted.forEach(fill); wanted = []; } else if (filling === null) fillSome();
  }
  function fillSome() {
    filling = null;
    if (!root || !wanted.length) return;
    wanted.splice(0, FILL_AT_ONCE).forEach(fill);
    filling = setTimeout(fillSome, FILL_EVERY);
  }

  /**
   * Runs `change` (a card widening, another going back to normal). The row is laid out once, as it
   * will end up; the cards on screen that changed place then glide there from where they were, on
   * the graphics chip: nothing is laid out or repainted while they move.
   */
  function glide(card, smooth, change) {
    const m = card.closest('.home-row')._strip;
    const at = Number(card.dataset.tile) || 0; const list = m.track.children;
    const near = [];
    if (smooth) {
      for (let c = Math.max(0, at - 3); c < Math.min(list.length, at + 9); c++) {
        const x = list[c].offsetLeft;
        if (x > m.pos + m.view + u(200)) break;
        near.push([list[c], x + offsetNow(list[c])]);
      }
    }
    change();
    const after = near.map(([c]) => c.offsetLeft); // all read before anything is written
    near.forEach(([c, x], i) => slideFrom(c, x - after[i]));
  }

  /**
   * The card an arrow leads to: along the row (never out of its end into another row), or the one
   * in the first place of the next row (each row stays where you left it).
   * @returns the card, null (nowhere to go) or undefined (leave it to nav.js)
   */
  function neighbour(card, code) {
    if (code === KEY_LEFT) return card.previousElementSibling;
    if (code === KEY_RIGHT) return card.nextElementSibling;
    const sec = card.closest('.home-row'); const all = shelves();
    const i = all.indexOf(sec) + (code === KEY_DOWN ? 1 : -1);
    if (i < 0) return undefined;
    if (!all[i]) return null;
    return placeOf(all[i]);
  }
  /** The card in a row's first place: where you were in it. */
  const placeOf = (sec) => { const l = sec._strip.track.children; return l[Math.min(sec._at || 0, l.length - 1)] || null; };

  let landedAt = 0;
  /** A card takes the focus. */
  function land(card) {
    const sec = card.closest('.home-row');
    const smooth = !instant;
    backdrop.tint(card.dataset.art, TINT_AFTER_MS);
    // a key held down: the card widens once you stop, so the row just runs past
    const now = Date.now(); const quick = smooth && now - landedAt < QUICK_MS;
    landedAt = now;
    const before = topOf(sec);
    glide(card, smooth, () => peek.focus(card, quick));
    page.shift(topOf(sec) - before); // details put away in a row above: stay where we are, then glide
    showCard(card, smooth);
  }

  /** HomeActivity.focusFirstCard. With no cards at all, the window's first focusable is the Home tab. */
  function focusFirstCard() {
    const first = localEl.querySelector('.card') || remoteEl.querySelector('.card');
    if (first) { focusCard(first); return; }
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
    const f = active(); const anchor = f && f.closest && f.closest('.home-row');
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
    if (before !== null && anchor.isConnected && page) page.shift(topOf(anchor) - before);
    if (page) {
      const on = active()?.closest?.('.home-row');
      if (on) fillAround(on, Number(active().dataset.tile) || 0);
      else shelves().slice(0, 4).forEach((x) => [...x._strip.track.children].slice(0, 8).forEach(fill));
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
      const mine = f.closest('.home-row')._sig; const watched = store.watchedKeys(); const fresh = newEps.seriesWithNew();
      if (!remoteRows(memo).some((r) => rowSig(r, watched, fresh) === mine)) { remoteWaiting = true; return; }
    }
    buildRemote();
    if (noFocus()) focusFirstCard();
  }

  /** HomeActivity.refreshKeepingPlace: rebuild the local rows, keep focus on the same shelf and card. */
  function refreshKeepingPlace(card) {
    let shelfTitleText = null; let shelfIndex = -1; let cardIndex = 0;
    const k = card && card.dataset ? card.dataset.key : null; const had = card === active();
    const sec = card && card.closest('.home-row');
    if (sec) {
      cardIndex = Number(card.dataset.tile) || 0;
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
    const list = cards(target);
    if (!list.length) return;
    focusCard(list.find((c) => c.dataset.key === k) || list[Math.min(cardIndex, list.length - 1)]);
  }

  const itemOf = (card) => {
    const sec = card.closest('.home-row');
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
      const idx = Number(card.dataset.tile) || 0; const title = card.closest('.home-row')?.dataset.title;
      refreshKeepingPlace(card.isConnected ? card : active());
      if (inRemote) { // the ✓ on a Top 10 / Because You Watched / Recently Added card
        buildRemote();
        const sec = [...remoteEl.children].find((s) => s.dataset.title === title);
        const list = sec ? cards(sec) : [];
        if (list.length) focusCard(list[Math.min(idx, list.length - 1)]); else focusFirstCard();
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
    const sec = f.closest('.home-row');
    memo.focus = sec ? {
      where: localEl.contains(sec) ? 'local' : 'remote', title: sec.dataset.title, index: Number(f.dataset.tile) || 0,
    } : null;
  }

  function restoreFocus(saved) {
    if (tabFocused()) return; // came by hover: the tab keeps it
    if (!saved || saved.where === 'local') { focusFirstCard(); return; }
    if (saved.where === 'bar') { bar.el.querySelector('[data-current]')?.focus({ preventScroll: true }); return; }
    const sec = [...remoteEl.children].find((s) => s.dataset.title === saved.title);
    const list = sec ? cards(sec) : [];
    if (list.length) focusCard(list[Math.min(saved.index, list.length - 1)]);
    else focusFirstCard();
  }

  return {
    async mount(rootEl) {
      // Back/backTo remount the entry that is already on top; go/replace/resetTo create a new Home.
      const resumed = router.current()?.name === 'home';
      if (!resumed) {
        // back on the Home tab: start at the top again, but with the rows already made
        const { built, acct } = memo;
        memo = fresh(accountKey());
        if (acct === memo.acct) { memo.built = built; for (const s of built.values()) { s._strip.to(0, false); s._at = 0; } }
      }
      else memoNow();
      root = rootEl;
      mounted = { remoteChanged };
      // the top bar and the rows are one sheet, sliding behind the screen's edges
      track = document.createElement('div');
      track.className = 'home-track';
      const arrange = (s) => { track.append(s.bar.el, s.page); s.el.appendChild(track); };
      const sec = mountSection(root, 'home', { arrange, tint: false, onDown: () => { const s = shelves()[0]; if (s) focusCard(placeOf(s), true); } });
      bar = sec.bar; screen = sec.el;
      screen.dataset.ownScroll = '';
      const body = document.createElement('div');
      body.className = 'home';
      localEl = document.createElement('div'); localEl.className = 'home-local';
      remoteEl = document.createElement('div'); remoteEl.className = 'home-remote';
      emptyEl = document.createElement('p'); emptyEl.className = 'home-empty'; emptyEl.hidden = true;
      body.append(localEl, remoteEl, emptyEl);
      sec.page.appendChild(body);
      page = createMover(screen, track, true);

      peek = createHomePeek({
        widen: (card, change) => { glide(card, true, change); showCard(card, true); },
        itemOf: (card) => { const x = itemOf(card); return x ? x.it : null; },
        revealInfo: () => { const c = active(); if (root && c && c.classList.contains('card')) showCard(c, true); },
      });
      onFocusIn = (e) => {
        const t = e.target;
        if (remoteWaiting && !remoteEl.contains(t)) setTimeout(() => { if (root && remoteWaiting) remoteChanged(); }, 0);
        if (t.classList.contains('card')) { land(t); return; }
        peek.focus(t);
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
    },
    onKey(e) {
      const f = active();
      const onCard = root && f && f.classList && f.classList.contains('card') && root.contains(f);
      if (!onCard) return false;
      if (e.keyCode === KEY_MENU) { e.preventDefault(); menu(f); return true; }
      if (e.keyCode >= KEY_LEFT && e.keyCode <= KEY_DOWN) {
        const to = neighbour(f, e.keyCode);
        if (to === undefined) return false; // up from the first row: the top bar
        e.preventDefault();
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
      clearTimeout(filling); filling = null; wanted = [];
      root = screen = track = page = bar = localEl = remoteEl = emptyEl = null;
    },
  };
}
