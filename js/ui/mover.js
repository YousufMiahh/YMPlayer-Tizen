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

/** The translation on screen right now (mid-glide too). */
export function shiftOf(el, vertical) {
  const t = getComputedStyle(el).transform;
  if (!t || t === 'none') return 0;
  const m = /^matrix(3d)?\((.+)\)$/.exec(t);
  if (!m) return 0;
  const v = m[2].split(',').map(Number);
  return m[1] ? v[vertical ? 13 : 12] : v[vertical ? 5 : 4];
}

/** @param view the element that clips; @param track what slides in it */
export function createMover(view, track, vertical) {
  let pos = 0;
  const put = (p) => { track.style.transform = p ? `translate3d(${vertical ? `0,${-p}px` : `${-p}px,0`},0)` : 'none'; };
  const size = (el) => (vertical ? el.offsetHeight : el.offsetWidth);
  return {
    track,
    get pos() { return pos; },
    get view() { return size(view) || (vertical ? 1080 : 1920); },
    get content() { return size(track); },
    /** Go to p, gliding or at once. @returns whether it moved */
    to(p, smooth = true) {
      const n = Math.max(0, Math.round(p));
      if (n === pos && smooth) return false;
      pos = n;
      track.style.transition = smooth ? `transform ${MOVE_MS}ms ${MOVE_EASE}` : 'none';
      put(pos);
      return true;
    },
    /** What's inside moved by d (a row above changed height): follow it, so nothing jumps on screen. */
    shift(d) {
      if (!d) return;
      const now = -shiftOf(track, vertical);
      const gliding = Math.abs(now - pos) > 0.5; const goal = pos + d;
      track.style.transition = 'none';
      put(now + d);
      pos = goal;
      if (gliding) { void track.offsetWidth; track.style.transition = `transform ${MOVE_MS}ms ${MOVE_EASE}`; put(pos); }
    },
    /** Show start..end (px in the content) with `margin` round it. */
    show(start, end, margin = 0, smooth = true) {
      return this.to(fit(pos, this.view, start - margin, end + margin, this.content), smooth);
    },
  };
}

const reduced = () => !!(globalThis.matchMedia && globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches);
const canAnimate = (el) => typeof el.animate === 'function' && !reduced();
const running = new WeakMap(); // element -> its slide

/** How far an element is from its place because of a slide still running. */
export const offsetNow = (el) => (running.has(el) ? shiftOf(el, false) : 0);

/** The element has just been laid out dx away from where it was: glide it over from there. */
export function slideFrom(el, dx) {
  const r = running.get(el);
  if (r) { r.cancel(); running.delete(el); }
  if (Math.abs(dx) < 1 || !canAnimate(el)) return;
  const anim = el.animate([{ transform: `translate3d(${dx}px,0,0)` }, { transform: 'translate3d(0,0,0)' }], { duration: MOVE_MS, easing: MOVE_EASE });
  running.set(el, anim);
  anim.onfinish = () => { if (running.get(el) === anim) running.delete(el); };
}
