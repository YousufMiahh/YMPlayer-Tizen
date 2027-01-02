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
/** How far through its glide an animation is (0 to 1, easing included): reading it lays nothing out. */
function through(anim) {
  const p = anim.playState === 'finished' ? null : anim.effect.getComputedTiming().progress;
  return p === null || p === undefined ? 1 : p;
}

/**
 * @param view the element that clips; @param track what slides in it
 * @param length () => how big the view is, if that's known without asking the browser; @param ms how long a glide takes
 */
export function createMover(view, track, vertical, length = null, ms = MOVE_MS) {
  const timing = { duration: ms, easing: MOVE_EASE };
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
    const g = { from: p, anim: track.animate([{ transform: t(p) }, { transform: t(pos) }], timing) };
    g.anim.onfinish = () => { if (glide === g) glide = null; };
    glide = g;
  }
  return {
    track,
    get pos() { return pos; },
    get now() { return now(); },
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
      track.style.transition = smooth ? `transform ${ms}ms ${MOVE_EASE}` : 'none';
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

const running = new WeakMap(); // element -> its slide {anim, dy}

/** How far down an element is from its place because of a slide still running. */
export function offsetNow(el) { const r = running.get(el); return r ? r.dy * (1 - through(r.anim)) : 0; }

/** The element has just been put dy away from where it was: glide it over from there, in step with the page. */
export function slideFrom(el, dy) {
  const r = running.get(el);
  if (r) { r.anim.cancel(); running.delete(el); }
  if (Math.abs(dy) < 1 || !canAnimate(el)) return;
  const me = { dy, anim: el.animate([{ transform: `translate3d(0,${dy}px,0)` }, { transform: 'translate3d(0,0,0)' }], { duration: MOVE_MS, easing: MOVE_EASE }) };
  running.set(el, me);
  me.anim.onfinish = () => { if (running.get(el) === me) running.delete(el); };
}
