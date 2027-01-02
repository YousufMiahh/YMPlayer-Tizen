// D-pad spatial focus engine for TV remotes.
// Edge rule: focus STOPS at the edge (no wrap); moveFocus returns false.

const SELECTOR = 'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"]), [data-focusable]';
const containers = new Set();

const KEY_LEFT = 37, KEY_UP = 38, KEY_RIGHT = 39, KEY_DOWN = 40, KEY_ENTER = 13, KEY_BACK = 10009, KEY_ESC = 27;
const DIR_BY_KEY = { [KEY_LEFT]: 'left', [KEY_UP]: 'up', [KEY_RIGHT]: 'right', [KEY_DOWN]: 'down' };
const TIZEN_KEYS = ['MediaPlay', 'MediaPause', 'MediaPlayPause', 'MediaStop', 'MediaFastForward', 'MediaRewind',
  'ChannelUp', 'ChannelDown', 'Menu', 'Info'];

export function registerTizenKeys() {
  const t = globalThis.tizen;
  if (!t || !t.tvinputdevice || typeof t.tvinputdevice.registerKey !== 'function') return;
  for (const k of TIZEN_KEYS) {
    try { t.tvinputdevice.registerKey(k); } catch { /* key unsupported on this model */ }
  }
}

export function register(container) {
  if (container) containers.add(container);
}

function isVisible(el) {
  if (el.disabled || el.hidden || el.closest('[inert], .leaving')) return false;
  if (el.getAttribute('aria-disabled') === 'true') return false;
  if (getComputedStyle(el).visibility === 'hidden') return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

const focusables = (root) => root.querySelectorAll(SELECTOR);
/** The first one that can really be moved onto (finding out takes the browser a while, so no more are asked about than it takes). */
const firstVisible = (list) => { for (const el of list) if (isVisible(el)) return el; return null; };

function allFocusables() {
  const out = new Set();
  for (const c of containers) {
    if (!c.isConnected) { containers.delete(c); continue; }
    for (const el of focusables(c)) out.add(el);
  }
  return [...out];
}

export function focusFirst(container) {
  if (!container) return false;
  const el = firstVisible(focusables(container));
  if (el) el.focus();
  return !!el;
}

// Screens that scroll themselves (Home's shelves: Android's minimal ScrollView moves) mark the
// scroller with data-own-scroll; the browser's own focus scrolling is then left out.
function focusEl(el) {
  if (el.closest && el.closest('[data-own-scroll]')) el.focus({ preventScroll: true });
  else el.focus();
}

function center(r) {
  return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 };
}

// Top bar rule (TopBar.TabRow.addFocusables): from the page, only the current section's tab is a
// target, and only when moving up, so Up always lands on the current tab.
function barFilter(all, cur, dir) {
  if (!cur || !cur.closest || cur.closest('[data-topbar]')) return all;
  return all.filter((el) => {
    if (!el.closest('[data-topbar]')) return true;
    return dir === 'up' && el.hasAttribute('data-current');
  });
}

export function moveFocus(dir) {
  const cur = document.activeElement;
  const all = barFilter(allFocusables(), cur, dir);
  if (!cur || !all.includes(cur) || !isVisible(cur)) {
    const first = firstVisible(all);
    if (first) { focusEl(first); return document.activeElement === first; }
    return false;
  }
  // The end of a row of cards is the end: Right never carries on into another row.
  if (dir === 'right' && cur.classList.contains('card') && cur.parentElement.classList.contains('strip') && !cur.nextElementSibling) return false;
  const cr = cur.getBoundingClientRect();
  const cc = center(cr);
  const horiz = dir === 'left' || dir === 'right';
  const sign = dir === 'right' || dir === 'down' ? 1 : -1;
  // Pass 1: candidates whose cross-axis span overlaps the current element
  // (so Right at a row end never drops into the row below).
  // Pass 2 (only if pass 1 is empty, so focus is never stranded): every forward candidate.
  const pass1 = [], pass2 = [];
  for (const el of all) {
    if (el === cur) continue;
    const r = el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) continue;
    const c = center(r);
    const along = (horiz ? c.x - cc.x : c.y - cc.y) * sign;
    if (along <= 0) continue; // not in that direction
    const across = Math.abs(horiz ? c.y - cc.y : c.x - cc.x);
    // Perpendicular drift is penalised so aligned items beat closer diagonal ones.
    const cand = { el, score: along + across * 3 };
    const overlap = horiz
      ? r.top < cr.bottom && r.bottom > cr.top
      : r.left < cr.right && r.right > cr.left;
    if (overlap) pass1.push(cand);
    else pass2.push(cand);
  }
  // the best one you can see; the others needn't be looked at
  const pick = (pool) => { const c = pool.sort((a, b) => a.score - b.score).find((x) => isVisible(x.el)); return c || null; };
  const best = pick(pass1) || pick(pass2);
  if (!best) return false;
  focusEl(best.el);
  return document.activeElement === best.el;
}

const TEXT_TYPES = new Set(['text', 'search', 'url', 'email', 'password', 'number', 'tel']);
function isTextField(el) {
  if (!el) return false;
  if (el.tagName === 'TEXTAREA') return true;
  return el.tagName === 'INPUT' && TEXT_TYPES.has((el.getAttribute('type') || 'text').toLowerCase());
}

function eventTarget() {
  const a = document.activeElement;
  return a && a !== document.body ? a : document;
}

export function onKey(e) {
  const code = e.keyCode;
  const dir = DIR_BY_KEY[code];
  if (isTextField(document.activeElement) && (code === KEY_LEFT || code === KEY_RIGHT || code === KEY_ENTER)) {
    return false; // let the caret move / IME / form submit work
  }
  if (dir) {
    e.preventDefault();
    moveFocus(dir);
    return true;
  }
  if (code === KEY_ENTER) {
    e.preventDefault();
    eventTarget().dispatchEvent(new CustomEvent('activate', { bubbles: true }));
    return true;
  }
  if (code === KEY_BACK || code === KEY_ESC) {
    e.preventDefault();
    eventTarget().dispatchEvent(new CustomEvent('back', { bubbles: true }));
    return true;
  }
  return false;
}

registerTizenKeys();
