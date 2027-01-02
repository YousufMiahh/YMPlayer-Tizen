// Search (SearchActivity.java): channels, movies and series at once.
//   - one box ("Channels, movies and series", 820u, centred text), chips All / Live TV / Movies /
//     Series under it (All by default), a status line, then up to three sections in the order
//     Channels, Movies, Series.
//   - All: each section is a horizontal shelf of up to 40 cards, headed "Movies  ·  40+".
//     One chip, or All with hits in only one section: a full-width grid of up to 120.
//   - 2 characters minimum, 120 ms after the last key; ranking is Match.rank (js/match.js) over
//     Filters.searchItems (hidden countries / languages left out). Lists come from js/repo.js;
//     each section fills as soon as its list is ready and stale results are dropped.
//   - OK on a card opens it through Open.item (js/open.js) with the hits as the zap list;
//     Hold OK / Menu toggles the favourite with a toast.
//   - Netflix-style, the box and its own keyboard (js/ui/keypad.js) sit on the left and the
//     results on the right: the TV's keyboard never comes up. Back from the results or the chips
//     goes to the keyboard; Back on the keyboard is TopBar.back.
//   - OK on the Search tab (or ▼ from the bar) goes to the keyboard.
import * as repo from '../repo.js';
import * as nav from '../nav.js';
import * as match from '../match.js';
import * as filters from '../filters.js';
import * as coach from '../ui/coach.js';
import { openItem, toggleFav } from '../open.js';
import { LIVE, MOVIE, SERIES } from '../item.js';
import { mountSection, tabFocused } from '../ui/topbar.js';
import { card as cardEl, pillInput, shelfTitle } from '../ui/widgets.js';
import { bringIntoView } from '../ui/scroll.js';
import * as pictures from '../pictures.js';
import * as newEps from '../new-episodes.js';
import { u, LONG_PRESS_MS } from '../ui/theme.js';
import { createKeypad } from '../ui/keypad.js';

export const TYPES = [LIVE, MOVIE, SERIES];
export const TITLES = ['Channels', 'Movies', 'Series'];
export const CHIPS = ['All', 'Live TV', 'Movies', 'Series'];
export const HINT = 'Search';
export const MAX = 40;
export const GRID_MAX = 120;
export const DEBOUNCE_MS = 120;
/** What fits on the screen goes in at once; the rest a few at a time once you've stopped typing. */
export const FIRST_CARDS = 6; export const MORE_AFTER_MS = 350; export const MORE_EVERY_MS = 30; const MORE_CARDS = 4;
export const IDLE = 'Type to search everything';
export const SPEAK = 'Hold the microphone button on your remote and say what to find';
export const LOADING = 'Getting your library ready…';
export const SEARCHING = 'Searching…';
export const noResults = (q) => `No results for "${q}"`;
/** The keyboard and box on the left of the screen. */
export const LEFT_W = 470;
export const COACH_STEPS = [
  ['Search everything', "Type a channel, film or series with the keyboard. Spaces, dashes and accents don't matter, and the best matches come first. Hold OK on Delete to clear."],
  ['Narrow it down', 'Choose Live TV, Movies or Series to see only those, laid out across the whole screen.'],
];

const K = { ENTER: 13, BACK: 10009, ESC: 27, MENU: 10133, IME_DONE: 65376, IME_CANCEL: 65385 };
const SHAPES = ['channel', 'poster', 'poster'];
const CARD_W = { poster: 160, channel: 220, landscape: 300 };

/** The section heading: "Movies  ·  12", with "+" when the list was cut at the maximum. */
export const heading = (slot, n, max) => `${TITLES[slot]}  ·  ${n}${n >= max ? '+' : ''}`;

/** Cards.grid: as many columns as fit in the screen width less 64u each side, 32u apart. */
export function gridColumns(shape, width = 1920) {
  const cardW = u(CARD_W[shape] || CARD_W.landscape); const gap = u(32);
  const usable = width - u(128);
  return Math.max(1, Math.floor((usable + gap) / (cardW + gap)));
}

/** The query as SearchActivity reads it: trimmed and lower-cased. */
export const queryOf = (text) => String(text || '').trim().toLowerCase();

/** SearchActivity.updateStatus. @param looking a section hasn't finished; @param cards the last results are still up */
export function statusText(q, ready, found, looking = false, cards = false) {
  const all = ready.every(Boolean);
  if (q.length < 2) return all ? IDLE : LOADING;
  const total = found.reduce((a, b) => a + b, 0);
  if (!all) return total === 0 ? SEARCHING : '';
  if (total > 0 || (looking && cards)) return '';
  return looking ? SEARCHING : noResults(q);
}

/**
 * The matcher: Match.rank over Filters.searchItems, best first, at most `max`, worked through in
 * slices so a big library never blocks the remote. null = not loaded (or `cancelled` said stop).
 */
export async function rankSection(type, q, max, all = repo.cached(type, null), cancelled = null, last = null) {
  if (!all) return null;
  const from = await filters.searchItems(type, all);
  // The next letter only needs to look through what the last one found
  const l = last && last[type]; const keep = [];
  const r = await match.rankAsync(l && l.from === from && match.narrows(l.q, q) ? l.keep : from, q, max, { cancelled, keep });
  if (r && last) last[type] = { from, q, keep };
  return r;
}

export function searchView() {
  let root; let st; let screen; let bar; let box; let chipRow; let statusEl; let slots; let keys;
  let filter = 0; let token = 0; let timer = null; let cancelTour = () => {};
  let ready = [false, false, false]; let found = [0, 0, 0]; let hits = [[], [], []];
  let doneMask = 0; let hitMask = 0; const last = {}; let right; let fresh = new Set();
  let holdTimer = null; let held = false; let holdCard = null; let holdAt = 0;
  let speakBtn; let dictating = false; let heard = false; let lengthBefore = 0; let saidTimer = null;
  const listeners = [];
  const listen = (el, ev, fn) => { el.addEventListener(ev, fn); listeners.push([el, ev, fn]); };
  const alive = () => !!root;
  const query = () => queryOf(box.value);
  const shows = (slot) => filter === 0 || filter === slot + 1;
  const active = () => document.activeElement;

  function paintChips() {
    [...chipRow.children].forEach((c, i) => {
      c.classList.toggle('on', i === filter);
      c.setAttribute('aria-pressed', String(i === filter));
    });
  }

  function updateStatus() {
    const looking = [0, 1, 2].some((i) => shows(i) && !(doneMask & (1 << i)));
    statusEl.textContent = dictating && query().length < 2 ? SPEAK : statusText(query(), ready, found, looking, slots.some((x) => x.children.length));
  }

  /**
   * The TV's own keyboard takes dictation: with it open, holding the remote's microphone types what
   * you say. So this opens it on the search box, once; after that the box only shows what's typed again.
   */
  function dictate() {
    dictating = true; heard = false; lengthBefore = 0;
    if (box.value) { box.value = ''; search(); }
    box.readOnly = false; box.tabIndex = 0; box.removeAttribute('inputmode');
    updateStatus();
    box.focus({ preventScroll: true });
  }

  function endDictation() {
    if (!dictating) return;
    dictating = false;
    clearTimeout(saidTimer);
    box.readOnly = true; box.tabIndex = -1; box.setAttribute('inputmode', 'none');
    updateStatus();
  }

  /** Onto what was found (this closes the TV's keyboard). */
  function finishDictation() {
    clearTimeout(timer);
    search().then(() => {
      if (!root || !dictating) return;
      const c = firstCard();
      if (c) focusCard(c); else speakBtn.focus({ preventScroll: true });
      endDictation();
    });
  }

  /** Several letters at once were spoken, not typed: when no more come, show what was found. */
  function dictated() {
    if (!dictating) return;
    const n = box.value.length;
    if (n - lengthBefore >= 3) heard = true;
    if (!n) heard = false;
    lengthBefore = n;
    clearTimeout(saidTimer);
    if (heard) saidTimer = setTimeout(finishDictation, 1800);
  }

  /** SearchActivity.setFilter: one type shows its results as a full-width grid. */
  function setFilter(f) {
    if (f === filter) return;
    filter = f;
    paintChips();
    search();
  }

  /** @returns a promise that settles when every ready section has its results. */
  function search() {
    token++;
    doneMask = 0; hitMask = 0;
    const q = query(); const work = [];
    for (let i = 0; i < 3; i++) {
      found[i] = 0;
      if (q.length < 2 || !shows(i)) { clear(i); hits[i] = []; } else if (ready[i]) work.push(searchSlot(i, q, token));
    }
    updateStatus();
    return Promise.all(work);
  }

  /** These cards are gone: their pictures stop loading, so the new ones needn't wait behind them. */
  function clear(slot) {
    for (const img of slots[slot].querySelectorAll('img')) pictures.clear(img);
    slots[slot].replaceChildren();
  }

  function renderSection(slot, list, asGrid, max, t) {
    const shape = SHAPES[slot];
    const sec = document.createElement('section');
    sec.className = asGrid ? 's-grid' : 's-shelf';
    sec.dataset.slot = String(slot);
    sec.appendChild(shelfTitle(heading(slot, list.length, max)));
    const cards = (from, to) => list.slice(from, to).map((it, n) => {
      const c = cardEl({ shape, image: it.icon || null, item: it, title: it.name || '', fresh: newEps.has(it, fresh) });
      c.dataset.slot = String(slot); c.dataset.idx = String(from + n);
      return c;
    });
    let add; let first;
    if (asGrid) {
      const cols = gridColumns(shape, ((screen && screen.clientWidth) || 1920) - u(LEFT_W));
      first = cols * (slot === 0 ? 4 : 3);
      add = (from, to) => {
        for (let i = from; i < Math.min(to, list.length); i += cols) {
          const row = document.createElement('div');
          row.className = 'grid-row';
          row.append(...cards(i, Math.min(i + cols, to)));
          sec.appendChild(row);
        }
        return cols;
      };
    } else {
      const strip = document.createElement('div');
      strip.className = 'strip';
      sec.appendChild(strip);
      first = FIRST_CARDS;
      add = (from, to) => { strip.append(...cards(from, to)); return MORE_CARDS; };
    }
    const step = add(0, first);
    const more = (from, wait) => {
      if (from >= list.length) return;
      setTimeout(() => {
        if (t !== token || !alive() || sec.parentNode !== slots[slot]) return;
        const n = sec.querySelectorAll('.card').length; // moving about may have brought them all in already
        add(n, n + step);
        more(n + step, MORE_EVERY_MS);
      }, wait);
    };
    sec._all = () => { while (sec.querySelectorAll('.card').length < list.length) { const n = sec.querySelectorAll('.card').length; add(n, n + step); } };
    more(first, MORE_AFTER_MS);
    return sec;
  }

  /**
   * Matches, then swaps that section's results; stale results are dropped.
   * @param forceGrid "All" found results in only this section: show them as a full grid.
   */
  async function searchSlot(slot, q, t, forceGrid = false) {
    if (q.length < 2 || !shows(slot)) return;
    const asGrid = filter !== 0 || forceGrid;
    const max = asGrid ? GRID_MAX : MAX;
    const list = await rankSection(TYPES[slot], q, max, undefined, () => t !== token || !alive(), last);
    if (!list || t !== token || !alive()) return;
    doneMask |= 1 << slot;
    const focusInside = slots[slot].contains(active());
    hits[slot] = list;
    found[slot] = list.length;
    clear(slot);
    if (list.length) slots[slot].append(renderSection(slot, list, asGrid, max, t));
    if (focusInside) keys.focusFirst();
    updateStatus();
    if (filter === 0 && !forceGrid) {
      if (list.length) hitMask |= 1 << slot;
      let allDone = true;
      for (let k = 0; k < 3; k++) if (ready[k] && !(doneMask & (1 << k))) allDone = false;
      const one = [0, 1, 2].filter((k) => hitMask & (1 << k));
      // Only one section had anything: lay it out as the full grid, like picking that section.
      if (allDone && ready.every(Boolean) && one.length === 1) await searchSlot(one[0], q, t, true);
    }
  }

  /** SearchActivity.loadLibrary: the saved lists; a section fills as soon as its list arrives. */
  function loadLibrary() {
    for (let i = 0; i < 3; i++) ready[i] = repo.cached(TYPES[i], null) !== null;
    updateStatus();
    const warm = (i) => match.warm(repo.cached(TYPES[i], null), () => !alive()); // while you're finding the first letters
    for (let i = 0; i < 3; i++) {
      if (ready[i]) { warm(i); continue; }
      repo.streams(TYPES[i], null).catch(() => null).then(() => {
        if (!alive()) return;
        ready[i] = true;
        updateStatus();
        warm(i);
        return searchSlot(i, query(), token); // fill this section as soon as it arrives
      });
    }
  }

  function firstCard() {
    for (const s of slots) { const c = s.querySelector('.card'); if (c) return c; }
    return null;
  }

  function focusCard(c) {
    c.focus({ preventScroll: true });
    reveal(c);
  }

  function reveal(el) {
    if (!screen || !el) return;
    const strip = el.classList.contains('card') && el.parentElement.classList.contains('strip') ? el.parentElement : null;
    if (strip) bringIntoView(el, strip, false, true);
    if (right.contains(el)) bringIntoView(el, right, true, true);
  }

  const itemOf = (c) => hits[Number(c.dataset.slot)][Number(c.dataset.idx)];

  function pick(c) {
    const slot = Number(c.dataset.slot);
    const it = itemOf(c);
    if (it) openItem(it, hits[slot]);
  }

  function menu(c) {
    const it = itemOf(c);
    if (it) toggleFav(it);
  }

  function remember() {
    if (!st) return;
    const f = active();
    st.query = box.value; st.filter = filter; st.scrollTop = right.scrollTop;
    st.focus = null;
    if (f && f.dataset && f.dataset.slot !== undefined && f.classList.contains('card')) {
      st.focus = { slot: Number(f.dataset.slot), idx: Number(f.dataset.idx), left: f.parentElement.scrollLeft };
    } else if (f && f.dataset && f.dataset.chip !== undefined) st.focus = { chip: Number(f.dataset.chip) };
  }

  function restore() {
    if (st.spoken) { // asked for by voice: straight onto the first result
      st.spoken = false;
      const c = firstCard();
      if (c) { focusCard(c); return; }
    }
    const f = st.focus;
    if (f && f.slot !== undefined) slots[f.slot].firstElementChild?._all?.(); // back where you were, however far along
    right.scrollTop = st.scrollTop || 0;
    if (f && f.chip !== undefined) { chipRow.children[f.chip]?.focus({ preventScroll: true }); return; }
    if (f && f.slot !== undefined) {
      const c = slots[f.slot].querySelector(`.card[data-idx="${f.idx}"]`) || firstCard();
      if (c) {
        if (c.parentElement.classList.contains('strip')) c.parentElement.scrollLeft = f.left || 0;
        c.focus({ preventScroll: true }); reveal(c);
        return;
      }
    }
    keys.focusFirst();
  }

  return {
    mount(rootEl, params) {
      root = rootEl;
      fresh = newEps.seriesWithNew();
      st = params && typeof params === 'object' ? params : {};
      const sec = mountSection(root, 'search', {
        onReselect: () => keys.focusFirst(), // OK on the Search tab: onto the keyboard
        onDown: () => keys.focusFirst(),
      });
      bar = sec.bar; screen = sec.el;
      screen.dataset.ownScroll = '';
      const page = document.createElement('div');
      page.className = 'search';
      box = pillInput(HINT, 'text');
      box.className += ' s-box';
      box.enterKeyHint = 'search';
      box.spellcheck = false;
      chipRow = document.createElement('div');
      chipRow.className = 's-chips';
      CHIPS.forEach((name, i) => {
        const c = document.createElement('button');
        c.type = 'button'; c.className = 's-chip'; c.textContent = name; c.dataset.chip = String(i);
        chipRow.appendChild(c);
      });
      statusEl = document.createElement('p');
      statusEl.className = 's-status';
      slots = [0, 1, 2].map((i) => { const s = document.createElement('div'); s.className = 's-slot'; s.dataset.slot = String(i); return s; });
      keys = createKeypad(box, { cols: 7 });
      const left = document.createElement('div');
      left.className = 's-left';
      speakBtn = document.createElement('button');
      speakBtn.type = 'button'; speakBtn.className = 'kp-key kp-wide s-speak'; speakBtn.textContent = 'Speak to search';
      left.append(box, keys.el, speakBtn);
      right = document.createElement('div');
      right.className = 's-right';
      right.append(chipRow, statusEl, ...slots);
      page.append(left, right);
      sec.page.appendChild(page);

      if (typeof st.filter === 'number') filter = st.filter;
      if (st.query) box.value = st.query;
      paintChips();

      listen(box, 'input', () => { clearTimeout(timer); timer = setTimeout(search, DEBOUNCE_MS); dictated(); });
      listen(box, 'blur', endDictation);
      listen(speakBtn, 'click', dictate);
      listen(chipRow, 'click', (e) => {
        const c = e.target.closest('[data-chip]');
        if (c) setFilter(Number(c.dataset.chip));
      });
      listen(page, 'click', (e) => { // pointer; the remote's OK is decided on key-up below
        const c = e.target.closest('.card');
        if (c) pick(c);
      });
      listen(root, 'activate', (e) => { const c = e.target.closest && e.target.closest('[data-chip]'); if (c) c.click(); });
      listen(screen, 'focusin', (e) => reveal(e.target));
      listen(document, 'keyup', (e) => {
        if (e.keyCode !== K.ENTER) return;
        const wasHold = held; const pending = holdTimer !== null; const c = holdCard;
        clearTimeout(holdTimer); holdTimer = null; held = false; holdCard = null;
        if (pending && !wasHold && root && c && c === active()) pick(c);
      });
      nav.register(root);

      loadLibrary();
      if (st.query !== undefined) search().then(() => { if (root && !tabFocused()) restore(); });
      else if (!tabFocused()) keys.focusFirst();
      cancelTour = coach.show('search', [
        { target: keys.el, title: COACH_STEPS[0][0], body: COACH_STEPS[0][1] },
        { target: chipRow, title: COACH_STEPS[1][0], body: COACH_STEPS[1][1] },
      ], alive);
    },
    onKey(e) {
      const k = e.keyCode; const f = active();
      if (!root || !f || !root.contains(f)) return false;
      if (f === speakBtn && k === K.ENTER) { e.preventDefault(); if (!e.repeat) dictate(); return true; }
      if (f === box && dictating) {
        if (k === K.ENTER || k === K.IME_DONE) { e.preventDefault(); if (!e.repeat) finishDictation(); return true; }
        if (k === K.IME_CANCEL || k === K.BACK || k === K.ESC) { e.preventDefault(); speakBtn.focus({ preventScroll: true }); return true; }
      }
      if (keys.handleKey(e)) return true;
      if (!f.classList.contains('card')) return false;
      if (k === K.MENU) { e.preventDefault(); menu(f); return true; }
      if (k === K.ENTER) {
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
    /** Back from the results or the chips: to the keyboard. On the keyboard: TopBar.back. */
    onBack() {
      const f = active();
      if (!root || !f || !root.contains(f) || keys.has(f) || bar.el.contains(f)) return false;
      keys.focusFirst();
      return true;
    },
    unmount() {
      if (keys) keys.destroy();
      if (root && screen) remember();
      token++;
      cancelTour(); coach.dismiss();
      clearTimeout(timer); clearTimeout(holdTimer); clearTimeout(saidTimer); dictating = false;
      for (const [el, ev, fn] of listeners) el.removeEventListener(ev, fn);
      listeners.length = 0;
      root = screen = bar = box = chipRow = statusEl = slots = null;
      hits = [[], [], []];
    },
  };
}
