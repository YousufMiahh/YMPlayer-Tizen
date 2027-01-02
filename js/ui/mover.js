// Scrolling done by the TV's graphics chip. The content is one layer that slides (a transform with
// a CSS transition) inside a clipping view, so a scroll never lays out or repaints the page, and
// changing your mind half way glides on from wherever it is. Home's rows and Home itself use it.

export const MOVE_MS = 300;
export const MOVE_EASE = 'cubic-bezier(0.2, 0.62, 0.33, 1)'; // --ease-focus

/** Where to scroll so start..end shows, moving as little as possible (the end wins if it can't all fit). */
export function fit(pos, view, start, end, content) {
  let p = pos;
  if (start < p) p = start;
  if (end > p + view) p = end - view;
  return Math.max(0, Math.min(p, Math.max(0, content - view)));
}

const reduced = () => !!(globalThis.matchMedia && globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches);
export const canAnimate = (el) => typeof el.animate === 'function' && !reduced();
const TIMING = { duration: MOVE_MS, easing: MOVE_EASE };
/** How far through its glide an animation is (0 to 1, easing included): reading it lays nothing out. */
function through(anim) {
  const p = anim.playState === 'finished' ? null : anim.effect.getComputedTiming().progress;
  return p === null || p === undefined ? 1 : p;
}

/** @param view the element that clips; @param track what slides in it; @param length () => how big the view is, if that's known without asking the browser */
export function createMover(view, track, vertical, length = null) {
  let pos = 0; let glide = null; // {anim, from}: the glide to pos that's running
  const at = (p) => (p ? `translate3d(${vertical ? `0,${-p}px` : `${-p}px,0`},0)` : 'none');
  const put = (p) => { track.style.transform = at(p); };
  const size = (el) => (vertical ? el.offsetHeight : el.offsetWidth);
  /** Where it is on screen right now, mid-glide too. */
  const now = () => (glide ? glide.from + (pos - glide.from) * through(glide.anim) : pos);
  const stop = () => { if (glide) { glide.anim.cancel(); glide = null; } };
  /** From p to its place, on the graphics chip; nothing has to be worked out in between. */
  function glideFrom(p) {
    stop();
    track.style.transition = 'none';
    put(pos);
    if (Math.abs(p - pos) < 0.5) return;
    const t = (q) => `translate3d(${vertical ? `0,${-q}px` : `${-q}px,0`},0)`;
    const g = { from: p, anim: track.animate([{ transform: t(p) }, { transform: t(pos) }], TIMING) };
    g.anim.onfinish = () => { if (glide === g) glide = null; };
    glide = g;
  }
  return {
    track,
    get pos() { return pos; },
    get view() { return (length ? length() : size(view)) || (vertical ? 1080 : 1920); },
    get content() { return size(track); },
    /** Go to p, gliding or at once. @returns whether it moved */
    to(p, smooth = true) {
      const n = Math.max(0, Math.round(p));
      if (n === pos && smooth) return false;
      const was = now();
      pos = n;
      if (smooth && canAnimate(track)) { glideFrom(was); return true; }
      stop();
      track.style.transition = smooth ? `transform ${MOVE_MS}ms ${MOVE_EASE}` : 'none';
      put(pos);
      return true;
    },
    /** What's inside moved by d (a row above changed height): follow it, so nothing jumps on screen. */
    shift(d) {
      if (!d) return;
      const was = now(); const gliding = !!glide;
      pos += d;
      if (gliding) glideFrom(was + d); else { track.style.transition = 'none'; put(pos); }
    },
    /** Show start..end (px in the content) with `margin` round it. */
    show(start, end, margin = 0, smooth = true) {
      return this.to(fit(pos, this.view, start - margin, end + margin, this.content), smooth);
    },
  };
}

const running = new WeakMap(); // element -> its slide {anim, dx}

/** How far an element is from its place because of a slide still running. */
export function offsetNow(el) { const r = running.get(el); return r ? r.dx * (1 - through(r.anim)) : 0; }

/** The element has just been put dx away from where it was: glide it over from there. x: where its own transform has it. */
export function slideFrom(el, dx, x = 0) {
  const r = running.get(el);
  if (r) { r.anim.cancel(); running.delete(el); }
  if (Math.abs(dx) < 1 || !canAnimate(el)) return;
  const me = { dx, anim: el.animate([{ transform: `translate3d(${x + dx}px,0,0)` }, { transform: `translate3d(${x}px,0,0)` }], TIMING) };
  running.set(el, me);
  me.anim.onfinish = () => { if (running.get(el) === me) running.delete(el); };
}

const curtains = new WeakMap(); // card -> {anims, from, to, done}

/** How wide a card looks: 0 its usual width, 1 widened, between the two while it's on its way. */
export function opened(card, rest) { const c = curtains.get(card); return c ? c.from + (c.to - c.from) * through(c.anims[0]) : rest; }

/** Ends it where it is: the card shows as it's laid out. */
export function drop(card) { const c = curtains.get(card); if (c) { curtains.delete(card); c.anims.forEach((a) => a.cancel()); } }

/**
 * A card growing into its wide shape (to = 1) or going back (0), without laying out or repainting
 * a thing: it's laid out wide all along, and its frame slides back over it (what's in the frame is
 * slid the other way, so it stays put) to uncover it or cover it up. The corners stay round, and
 * its right edge keeps in step with the cards beside it, which glide with the same timing.
 * @param p.frame  clips; @param p.art what's in it; @param p.pic the poster, always as wide as what shows
 * @param p.picWidth  how wide the poster is laid out (scaled up or down from there)
 * @param p.edges  what belongs to the right-hand edge; @param p.wide, p.extra  px: widened, and how much of that is new
 * @param p.done   the card may be laid out as it will stay (called at once where nothing can move)
 */
export function curtain(card, from, to, p) {
  drop(card);
  if (from === to || !canAnimate(card)) { p.done(); return; }
  const keep = { ...TIMING, fill: 'forwards' }; // until done() has changed the layout to match
  const x = (e, sign) => `translate3d(${sign * (1 - e) * p.extra}px,0,0)`;
  const s = (e) => `scale(${(p.wide - (1 - e) * p.extra) / (p.picWidth || p.wide)})`;
  const go = (el, f) => el.animate([{ transform: f(from) }, { transform: f(to) }], keep);
  const anims = [go(p.frame, (e) => x(e, -1)), go(p.art, (e) => x(e, 1)), ...p.edges.map((el) => go(el, (e) => x(e, -1)))];
  if (p.pic) anims.push(go(p.pic, s));
  const me = { anims, from, to };
  curtains.set(card, me);
  anims[0].onfinish = () => {
    if (curtains.get(card) !== me) return;
    curtains.delete(card);
    p.done();
    anims.forEach((a) => a.cancel());
  };
}
