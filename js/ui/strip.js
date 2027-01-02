// One of Home's rows: a strip of cards that slides sideways (mover.js). Only the cards on screen and
// the ones you could get to next are on the page, however long the row is: a few hundred favourites
// cost the same as ten. Cards are made once and kept for when you come back to them.
//
// In the row you're on, one big card stands still in the first place (big-card.js) and the strip slides
// along behind it, all in one piece. Where the big card is wider than the others, the ones to the right of it
// stand that much further on: they're in a part of their own (.after), which slides over once when you come to the row
// and back when you leave it. Going along, a single card changes from one part to the other, hidden behind the big one.
import { createMover, canAnimate } from './mover.js';

/** Going along a row. */
export const SLIDE_MS = 260;
/** The card you've moved to goes as it slides in behind the big one. */
export const UNDER_MS = 50;
/** Cards this many beyond the ones asked for are left on the page: taking them off one by one would be work at every press. */
const SLACK = 8;

/**
 * @param o.view   clips it; the strip is put inside
 * @param o.count  how many cards there are
 * @param o.first  px to the first card; @param o.pitch from one card to the next
 * @param o.extra  how much wider than a card the big one is (0: the same)
 * @param o.make   (i) => card i's element
 */
export function createStrip(o) {
  const width = () => globalThis.innerWidth;
  const track = document.createElement('div');
  track.className = 'strip';
  o.view.appendChild(track);
  const mover = createMover(o.view, track, false, width, SLIDE_MS);
  const extra = Math.round(o.extra || 0);
  /** A see-through ground under all the cards: as they don't touch, the browser would give every one a layer of its own; with it they're drawn on one. */
  const ground = document.createElement('span');
  ground.className = 'ground'; ground.style.width = `${Math.round(o.first + o.count * o.pitch)}px`;
  let after = null; let gap = null; let mid = Infinity; // the number of the first card in .after
  if (extra) {
    after = document.createElement('div');
    after.className = 'after'; after.style.left = `${extra}px`;
    track.appendChild(after);
    gap = createMover(o.view, after, false, width); // (in step with the page going up or down)
    gap.to(extra, false); mid = 1;
  }
  (after || track).appendChild(ground); // (the few on the left of the gap, hardly any of them on the screen, are as well off without: the less there is to draw the better)
  const made = new Map(); // number -> card
  let lo = 0; let hi = 0; // the ones on the page: lo up to, not including, hi
  let chosen = -1; let hiding = null; let fade = null; // the one the big card stands for

  const x = (i) => Math.round(o.first + i * o.pitch);
  function get(i) {
    let c = made.get(i);
    if (!c) { c = o.make(i); c.style.left = `${x(i)}px`; made.set(i, c); }
    return c;
  }
  const on = (i) => (i >= lo && i < hi ? made.get(i) : null);
  const addFirst = () => { lo--; if (lo < mid && after) track.insertBefore(get(lo), track.firstChild); else ground.after(get(lo)); };
  const addLast = () => { if (hi < mid) track.insertBefore(get(hi), after); else after.appendChild(get(hi)); hi++; };
  /** Nothing in common with a to b: start again from there. */
  function start(a, b) { if (a < hi && b > lo) return; while (hi > lo) made.get(--hi).remove(); lo = hi = a; }
  const clip = (a, b) => { const q = Math.min(o.count, b); return [Math.max(0, Math.min(a, q)), q]; };

  /** The cards before i on one side of the gap, the ones after it on the other (i itself stays where it is: it may have the focus). */
  function split(i) {
    if (!extra) return;
    while (mid < i) { const c = on(mid); if (c) track.insertBefore(c, after); mid++; }
    while (mid > i + 1) { mid--; const c = on(mid); if (c) ground.after(c); }
  }
  function show(i) {
    clearTimeout(hiding); hiding = null;
    if (fade) { fade.cancel(); fade = null; }
    const c = made.get(i);
    if (c) c.classList.remove('under');
  }
  function hide(i, ms) {
    const c = made.get(i);
    c.classList.add('under');
    if (ms && canAnimate(c)) fade = c.animate([{ opacity: 1 }, { opacity: 0 }], ms);
  }

  return {
    track,
    get pos() { return mover.pos; },
    get count() { return o.count; },
    /** The card the big one stands for (-1: there's no big one here). */
    get chosen() { return chosen; },
    /** The cards on the page: from here up to, not including, end. */
    get from() { return lo; },
    get end() { return hi; },
    /** Card i into the first place. */
    to: (i, smooth) => mover.to(x(i) - o.first, smooth),
    /** Card i if it's on the page. */
    at: on,
    /** Card i, put on the page with the ones up to it if it isn't there; null past either end. */
    card(i) {
      if (!(i >= 0 && i < o.count)) return null;
      if (i < lo - 1 || i > hi) start(i, i);
      while (lo > i) addFirst();
      while (hi <= i) addLast();
      return made.get(i);
    },
    /** The cards a up to (not including) b are on the page; any others far from them go. */
    keep(a, b) {
      [a, b] = clip(a, b);
      start(a, b);
      const slack = b > a ? SLACK : 0;
      if (hi > b + slack) while (hi > b) made.get(--hi).remove();
      if (lo < a - slack) while (lo < a) made.get(lo++).remove();
      while (hi < b) addLast();
      while (lo > a) addFirst();
    },
    /** One more of the cards a to b, from `mid` on first. @returns false when they're all there */
    more(a, b, from = a) {
      [a, b] = clip(a, b);
      if (a >= b) return false;
      if (a >= hi || b <= lo) start(Math.max(a, Math.min(from, b - 1)), -1);
      if (hi < b) addLast(); else if (lo > a) addFirst(); else return false;
      return true;
    },
    /**
     * The big card stands for card i now, which hides behind it.
     * @param wait  the big card is only just fading in over it: it hides once that's done (ms)
     */
    choose(i, smooth, wait = 0) {
      if (i === chosen) return;
      show(chosen); split(i); chosen = i;
      if (gap) gap.to(0, smooth);
      if (smooth && wait) hiding = setTimeout(hide, wait, i, 0); else hide(i, smooth ? UNDER_MS : 0);
    },
    /** No big card here any more: the one behind it shows again, and the others close up to it. */
    close(smooth) {
      if (chosen < 0) return;
      show(chosen);
      const c = on(chosen);
      if (mid === chosen && c !== document.activeElement) { mid++; if (c) track.insertBefore(c, after); } // it stands still; only the ones after it move
      chosen = -1;
      if (gap) gap.to(extra, smooth);
    },
  };
}
