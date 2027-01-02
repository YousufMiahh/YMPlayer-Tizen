// Port of TopBar.java: "YM" mark, centred pill track with the six section tabs and a gliding white
// highlight, HH:mm clock. Resting on a tab for 220 ms opens it (Settings needs OK); OK on the current
// tab is "reselect". Home stays at the bottom of the stack: Home -> X pushes, X -> Y replaces,
// -> Home pops back to Home. Back from a section returns to Home with a slide from the left.
import { warm } from '../browse.js';
import { router } from '../router.js';
import * as nav from '../nav.js';
import * as backdrop from './backdrop.js';
import { u } from './theme.js';

export const TABS = [
  ['home', 'Home'], ['live', 'Live TV'], ['movies', 'Movies'],
  ['series', 'Series'], ['search', 'Search'], ['settings', 'Settings'],
];
export const SECTIONS = TABS.map((t) => t[0]);
export const DWELL_MS = 220;     // TopBar.java
export const GLIDE_MS = 360;     // TopBar.java:271
export const APPEAR_MS = 230;    // TopBar.java:265
export const VANISH_MS = 160;    // TopBar.java:153
export const PAGE_MS = 320;      // the new page fades and settles in
export const LEAVE_MS = 200;     // while the old one fades out
export const PAGE_SHIFT = u(28);
export const COLOUR_AFTER_MS = 360; // the background changes colour once the page is in place, not during
const CLOCK_MS = 15000;

const KEY_LEFT = 37; const KEY_UP = 38; const KEY_RIGHT = 39; const KEY_DOWN = 40; const KEY_ENTER = 13;

// Cross-screen state (static fields in TopBar.java)
let enterDirection = 0;   // -1 page comes from the left, 1 from the right, 0 none
let lastX = -1; let lastW = -1;
let glideHandoff = false; // switched by hovering: the next bar's highlight glides on from lastX
let pendingTab = null;    // EXTRA_TAB: the new screen keeps focus on its own tab

const order = (id) => Math.max(0, SECTIONS.indexOf(id));
export const isSection = (name) => SECTIONS.includes(name);

/** Default stack model (TopBar.go). Tests may replace it. */
function defaultNavigate(from, target) {
  if (target === 'home') { router.backTo('home'); return; }
  // Each visit gets its own params object: screens keep their focus memory in it while the
  // player or a details screen is on top of them.
  if (from === 'home') router.go(target, {}); else router.replace(target, {});
}
let navigate = defaultNavigate;
export function setNavigator(fn) { navigate = fn || defaultNavigate; }

/** Switch section from `current` to `target` (byHover = opened by resting on the tab). */
export function go(current, target, byHover = false) {
  if (target === current) return;
  enterDirection = order(target) > order(current) ? 1 : -1;
  glideHandoff = byHover;
  pendingTab = byHover ? target : null;
  router.keepOld();
  navigate(current, target);
}

/** Back from a section to Home (TopBar.back): same slide as the tabs, from the left. */
export function prepareBack() {
  enterDirection = -1;
  glideHandoff = false;
  pendingTab = null;
  router.keepOld();
}

/** True while one of the top tabs has focus (screens then don't grab focus for their content). */
export function tabFocused() {
  const a = globalThis.document && document.activeElement;
  return !!(a && a.closest && a.closest('[data-topbar]'));
}

export function clockText(d = new Date()) {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * Build the bar for screen `current`.
 * @param opts.onReselect  OK on the current tab
 * @param opts.onDown      Down from the bar (default: nearest element below)
 */
export function createTopBar(current, opts = {}) {
  const el = document.createElement('header');
  el.className = 'topbar';
  el.dataset.topbar = current;

  const brand = document.createElement('div');
  brand.className = 'tb-brand';
  brand.textContent = 'YM';

  const track = document.createElement('div');
  track.className = 'tb-track';
  const pill = document.createElement('div'); // position + width (glide)
  pill.className = 'tb-pill';
  const pillFace = document.createElement('div'); // opacity + scale (appear / vanish)
  pillFace.className = 'tb-pill-face';
  pill.appendChild(pillFace);
  const tabs = document.createElement('div');
  tabs.className = 'tb-tabs';
  track.append(pill, tabs);

  const clock = document.createElement('div');
  clock.className = 'tb-clock';
  clock.textContent = clockText();

  el.append(brand, track, clock);

  const glide = { shown: false, x: -1, w: -1 };
  let dwell = null; let glidAt = 0; // when the highlight last set off

  function setPill(x, w, animate) {
    // only the slide is animated (the graphics chip does that); its width simply becomes the tab's
    pill.style.transition = animate ? `transform ${GLIDE_MS}ms var(--ease-out)` : 'none';
    pill.style.transform = `translateX(${x}px)`;
    pill.style.width = `${w}px`;
    glide.x = x; glide.w = w;
    lastX = x; lastW = w;
  }

  function glideTo(tab) {
    // Track coordinates, as tabs.getLeft() + tab.getLeft() in the Java.
    const tx = tabs.offsetLeft + tab.offsetLeft; const tw = tab.offsetWidth;
    pill.style.top = `${tabs.offsetTop + tab.offsetTop}px`;
    pill.style.height = `${tab.offsetHeight}px`;
    let fx; const carried = !glide.shown && lastX >= 0 && glideHandoff; // it was lit on the last screen: it stays lit
    if (glide.shown) { fx = glide.x; } else if (lastX >= 0 && glideHandoff) {
      glideHandoff = false; fx = lastX;
    } else { fx = tx; }
    if (carried) {
      pillFace.style.transition = 'none';
      pillFace.style.opacity = '1';
      pillFace.style.transform = 'none';
    } else if (!glide.shown) {
      const s = fx === tx ? 0.92 : 1;
      pillFace.style.transition = 'none';
      pillFace.style.opacity = '0';
      pillFace.style.transform = `scale(${s})`;
      void pillFace.offsetWidth;
      pillFace.style.transition = `opacity ${APPEAR_MS}ms var(--ease-out), transform ${APPEAR_MS}ms var(--ease-out)`;
      pillFace.style.opacity = '1';
      pillFace.style.transform = 'scale(1)';
    }
    const starting = !glide.shown;
    glide.shown = true;
    el.classList.add('has-focus');
    const resting = !starting && Date.now() - glidAt > GLIDE_MS + 50; // it's at fx already: nothing has to be worked out before it sets off
    if (!resting || fx === tx) setPill(fx, tw, false);
    if (fx !== tx) {
      if (!resting) void pill.offsetWidth;
      setPill(tx, tw, true); glidAt = Date.now();
    }
  }

  function vanish() {
    if (!glide.shown) return;
    glide.shown = false;
    el.classList.remove('has-focus');
    pillFace.style.transition = `opacity ${VANISH_MS}ms var(--ease-std), transform ${VANISH_MS}ms var(--ease-std)`;
    pillFace.style.opacity = '0';
    pillFace.style.transform = 'scale(0.92)';
  }

  const tabEls = TABS.map(([id, label]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tb-tab';
    b.dataset.tab = id;
    b.textContent = label;
    if (id === current) { b.classList.add('current'); b.dataset.current = ''; }
    b.addEventListener('focus', () => {
      clearTimeout(dwell);
      glideTo(b);
      if (id !== current && id !== 'settings') {
        warm(id);
        dwell = setTimeout(() => {
          if (document.activeElement === b && b.isConnected) go(current, id, true);
        }, DWELL_MS);
      }
    });
    b.addEventListener('blur', () => clearTimeout(dwell));
    b.addEventListener('click', () => activate(id));
    tabs.appendChild(b);
    return b;
  });

  function activate(id) {
    if (id === current) { if (opts.onReselect) opts.onReselect(); return; }
    go(current, id, false);
  }

  el.addEventListener('focusout', (e) => {
    if (!e.relatedTarget || !el.contains(e.relatedTarget)) vanish();
  });

  // The bar owns its keys: moving along the tabs stops at the ends, Up does nothing, Down enters
  // the page. Handled before the document-level router/nav listeners see the key.
  el.addEventListener('keydown', (e) => {
    const i = tabEls.indexOf(document.activeElement);
    if (i < 0) return;
    const k = e.keyCode;
    if (k === KEY_LEFT || k === KEY_RIGHT) {
      const j = i + (k === KEY_RIGHT ? 1 : -1);
      if (tabEls[j]) tabEls[j].focus();
    } else if (k === KEY_UP) {
      /* nothing above the bar */
    } else if (k === KEY_DOWN) {
      if (opts.onDown) opts.onDown(); else nav.moveFocus('down');
    } else if (k === KEY_ENTER) {
      if (!e.repeat) activate(tabEls[i].dataset.tab);
    } else {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  });

  const tick = setInterval(() => {
    if (!el.isConnected) { clearInterval(tick); return; }
    clock.textContent = clockText();
  }, CLOCK_MS);

  return {
    el,
    tab: (id) => tabEls.find((t) => t.dataset.tab === id),
    focusCurrent() { tabEls[order(current)].focus(); },
    /** After the bar is in the DOM: keep focus on our tab if we arrived by hovering it. */
    claimFocus() {
      const want = pendingTab;
      pendingTab = null;
      if (want === current) { tabEls[order(current)].focus(); return true; }
      return false;
    },
    destroy() { clearInterval(tick); clearTimeout(dwell); },
    glideState: () => ({ ...glide }),
  };
}

/** After the new page has been laid out and drawn once: building it is the slow part, and nothing should be moving then. */
function afterDrawn(fn) {
  const raf = globalThis.requestAnimationFrame;
  if (raf) raf(() => raf(fn)); else setTimeout(fn, 32);
}

/** Fade a page in after a tab switch, with a small slide, as the old one fades out (the bar itself stays still). */
export function animateIn(page, old = null, built = (fn) => fn()) {
  const dir = enterDirection;
  enterDirection = 0;
  if (!dir || !page) { if (old) old.remove(); return false; }
  page.style.transition = 'none';
  page.style.opacity = '0';
  page.style.transform = `translateX(${dir * PAGE_SHIFT}px)`;
  built(() => afterDrawn(() => {
    page.style.transition = `opacity ${PAGE_MS}ms var(--ease-std), transform ${PAGE_MS}ms var(--ease-out)`;
    page.style.opacity = '1';
    page.style.transform = 'none';
    if (!old) return;
    old.style.transition = `opacity ${LEAVE_MS}ms var(--ease-std)`;
    old.style.opacity = '0';
    setTimeout(() => old.remove(), LEAVE_MS + 40);
  }));
  return true;
}

/** However long a page takes to build, it starts to show after this. */
const BUILT_MS = 600;
/**
 * Building a page in parts. Arriving by resting on its tab, nothing of the new page shows yet: each part
 * gets a turn of its own, so the highlight and the old page never stand still for the whole of it,
 * and the page fades in once the last is done. Otherwise it's all done on the spot.
 */
function createParts(split) {
  let waiting = null; let fade = null; let done = false;
  return {
    /** fn now, or in its turn. */
    part(fn) { if (split && !done) setTimeout(fn, 0); else fn(); },
    /** The same, to await. */
    turn: () => (split && !done ? new Promise((r) => { setTimeout(r, 0); }) : undefined),
    done() {
      if (done) return;
      done = true;
      if (fade) fade();
      if (waiting) waiting();
    },
    /** A key that needs the page to be there: kept until it is. */
    after: (fn) => fn && (() => { if (split && !done) waiting = () => { if (tabFocused()) fn(); }; else fn(); }),
    built(fn) { if (done) { fn(); return; } fade = () => { fade = null; fn(); }; setTimeout(() => { if (fade) fade(); }, BUILT_MS); },
  };
}

/**
 * Mount a section screen: top bar + page container, section background, entry animation, and
 * artwork tinting (focusing any element with data-art re-tints the background).
 * @param opts.parts  the screen builds its page in parts (createParts), and calls done() after the last
 * @returns {{ bar, page, el, part, turn, done }}
 */
export function mountSection(root, current, opts = {}) {
  const parts = createParts(!!opts.parts && enterDirection !== 0 && pendingTab === current);
  if (!opts.parts) parts.done();
  const el = document.createElement('div');
  el.className = `section-screen section-${current}`;
  const bar = createTopBar(current, { ...opts, onDown: parts.after(opts.onDown), onReselect: parts.after(opts.onReselect) });
  const page = document.createElement('div');
  page.className = 'section-page';
  el.append(bar.el, page);
  if (opts.arrange) opts.arrange({ bar, page, el }); // before anything has the focus: moving the bar afterwards would lose it
  const old = root.querySelector(':scope > .leaving'); // the screen we came from
  root.insertBefore(el, old);
  backdrop.setSection(current, enterDirection ? COLOUR_AFTER_MS : 0);
  bar.claimFocus();
  animateIn(page, old, parts.built);
  if (opts.tint !== false) page.addEventListener('focusin', (e) => {
    const art = e.target.closest && e.target.closest('[data-art]');
    if (art && art.dataset.art) backdrop.tint(art.dataset.art);
  });
  return { bar, page, el, part: parts.part, turn: parts.turn, done: parts.done };
}

export const _state = () => ({ enterDirection, lastX, lastW, glideHandoff, pendingTab });
export function _reset() {
  enterDirection = 0; lastX = -1; lastW = -1; glideHandoff = false; pendingTab = null; navigate = defaultNavigate;
}
