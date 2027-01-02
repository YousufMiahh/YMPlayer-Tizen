// One of Home's rows: a strip of cards that slides sideways (mover.js). Only the cards on screen and
// the ones you could get to next are on the page, however long the row is: a few hundred favourites
// cost the same as ten. Where a card goes is worked out from its number, so moving along, and a card
// widening, never ask the browser to lay the row out. The row is one layer: a layer for every card
// made each frame several times as much work to put together. Cards are made once and kept for when you come back to them.
import { createMover } from './mover.js';

/**
 * @param o.view   clips it; the strip is put inside
 * @param o.count  how many cards there are
 * @param o.first  px to the first card; @param o.pitch from one card to the next
 * @param o.extra  how much room the widened card takes from the ones after it
 * @param o.make   (i) => card i's element
 * @param o.off    (card) => it has just been taken off the page
 */
export function createStrip(o) {
  const track = document.createElement('div');
  track.className = 'strip';
  o.view.appendChild(track);
  const mover = createMover(o.view, track, false, () => globalThis.innerWidth);
  const made = new Map(); // number -> card
  let lo = 0; let hi = 0; // the ones on the page: lo up to, not including, hi
  let wide = -1;
  const extra = Math.round(o.extra || 0);

  const x = (i) => Math.round(o.first + i * o.pitch) + (wide >= 0 && i > wide ? extra : 0);
  function put(i) {
    let c = made.get(i);
    if (!c) { c = o.make(i); made.set(i, c); }
    const at = `translate(${x(i)}px,0)`;
    if (c._x !== at) { c._x = at; c.style.transform = at; }
    return c;
  }
  const addFirst = () => { lo--; track.insertBefore(put(lo), track.firstChild); };
  const addLast = () => { track.appendChild(put(hi)); hi++; };
  function off(i) { const c = made.get(i); c.remove(); if (o.off) o.off(c); }
  /** Nothing in common with a to b: start again from there. */
  function start(a, b) { if (a < hi && b > lo) return; while (hi > lo) off(--hi); lo = hi = a; }
  const clip = (a, b) => { const q = Math.min(o.count, b); return [Math.max(0, Math.min(a, q)), q]; };

  return {
    track,
    to: mover.to,
    get pos() { return mover.pos; },
    get view() { return mover.view; },
    get count() { return o.count; },
    get wide() { return wide; },
    /** The cards on the page: from here up to, not including, end. */
    get from() { return lo; },
    get end() { return hi; },
    x,
    /** Card i if it's on the page. */
    at: (i) => (i >= lo && i < hi ? made.get(i) : null),
    /** Card i, put on the page with the ones up to it if it isn't there; null past either end. */
    card(i) {
      if (!(i >= 0 && i < o.count)) return null;
      if (i < lo - 1 || i > hi) start(i, i);
      while (lo > i) addFirst();
      while (hi <= i) addLast();
      return made.get(i);
    },
    /** Exactly the cards a up to (not including) b on the page. */
    keep(a, b) {
      [a, b] = clip(a, b);
      start(a, b);
      while (hi > b) off(--hi);
      while (lo < a) off(lo++);
      while (hi < b) addLast();
      while (lo > a) addFirst();
    },
    /** One more of the cards a to b, from `mid` on first. @returns false when they're all there */
    more(a, b, mid = a) {
      [a, b] = clip(a, b);
      if (a >= b) return false;
      if (a >= hi || b <= lo) start(Math.max(a, Math.min(mid, b - 1)), -1);
      if (hi < b) addLast(); else if (lo > a) addFirst(); else return false;
      return true;
    },
    /** The cards after card i make room for it, widened (-1: none is). They're there at once (to glide them: mover.js). */
    widen(i) {
      if (i === wide) return;
      wide = i;
      for (let c = lo; c < hi; c++) put(c);
    },
  };
}
