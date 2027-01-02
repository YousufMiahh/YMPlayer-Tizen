// A windowed ListView / GridView for the TV: only the rows on screen (plus a few either side) are
// in the DOM, so a category of 10 000 channels costs the same as one of 20. Rows have a fixed
// pitch; the body is moved with a transform (no native scrolling), exactly like ListView's own
// arrow scrolling: just enough to bring the selected row fully on screen.
//
// Moving with the arrows glides (o.glide): the body is one layer and the graphics chip slides it, so
// nothing is laid out or painted while it moves. With a key held down each press carries on from
// wherever the last has got to, at an even speed. Rows that leave one end are filled in again
// for the other (o.rebind) instead of being thrown away and made anew, and the rows further ahead are
// got ready once the press has been drawn.
//
// Selection is index based (AbsListView.getSelectedItemPosition): the view moves it with the
// D-pad keys via move(), and the selected cell is the one that holds DOM focus while the list has
// focus. Cells are built by `render(index)`, which returns a focusable element.
//
// Grid columns follow GridView AUTO_FIT + STRETCH_SPACING_UNIFORM: n = floor(width / colWidth),
// the leftover width is shared equally between the n + 1 gaps.

export const GLIDE_MS = 320; // the gliding highlight's (glider.js), so the two move as one
const GLIDE_EASE = 'var(--ease-out)'; const GLIDE_CURVE = [0.25, 1, 0.5, 1];
/** Held down: an even speed for as long as presses keep coming, and a soft stop after the last. */
const HOLD_CURVE = [0.7, 0.84, 0.75, 1]; const HOLD_X = 1.7; // times the gap between presses
const HOLD_EASE = `cubic-bezier(${HOLD_CURVE.join(', ')})`;
/** Presses closer together than this are a key held down. */
export const HELD_MS = 200;
const SPARE_MAX = 80;

/** How a press moves things. gap: ms since the last one. */
export function timing(gap) {
  if (gap >= HELD_MS) return { ms: GLIDE_MS, curve: GLIDE_CURVE, css: `transform ${GLIDE_MS}ms ${GLIDE_EASE}` };
  const ms = Math.round(Math.max(120, Math.min(GLIDE_MS, gap * HOLD_X)));
  return { ms, curve: HOLD_CURVE, css: `transform ${ms}ms ${HOLD_EASE}` };
}

/** How far along a CSS cubic-bezier is at time t (0–1). */
export function bezier([x1, y1, x2, y2], t) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const at = (a, b, k) => 3 * a * k * (1 - k) * (1 - k) + 3 * b * k * k * (1 - k) + k * k * k;
  let lo = 0; let hi = 1;
  for (let i = 0; i < 14; i++) { const k = (lo + hi) / 2; if (at(x1, x2, k) < t) lo = k; else hi = k; }
  return at(y1, y2, (lo + hi) / 2);
}

/**
 * @param o.scroller   element that clips the list (overflow hidden; gets the body appended)
 * @param o.pitch      px from one row's top to the next (cell height + divider/spacing)
 * @param o.cellHeight px (default pitch)
 * @param o.colWidth   px; set for a grid (AUTO_FIT columns), leave out for a one-column list
 * @param o.padTop / o.padBottom  list padding in px (clipToPadding false: rows scroll through it)
 * @param o.render     (index, cell?) => Element; with a cell (refresh), update it and return it
 * @param o.onSelect   (index, prev) => void, after the selection changes
 * @param o.overscan   rows kept either side of the visible window (default 3)
 * @param o.glide      moves with the arrows glide (the highlight keeps in step: glider.js's timing = list.timing)
 * @param o.rebind     (index, cell) => show item `index` in this used cell instead
 * @param o.cells      cells of an earlier list just like this one (what its destroy() returned)
 * @param o.steady     the scroller's size only changes when relayout() is called. o.size: { w, h } if it's known already
 * @param o.onRetire   (cell) => void, when it has gone off the screen for good (or until rebind)
 * @param o.onCells    (seen, rest) => void, after the rows were put in place: the cells on screen, then the
 *                     others, the ones that matter most first (all of them in `rest` while a key is held)
 * @param o.freeScroll only clamp the scroll at the top (EpgGrid: the caller picks the first row and
 *                     may leave space under the last one)
 */
export function createVList(o) {
  const scroller = o.scroller;
  const body = document.createElement('div');
  body.className = 'vl-body';
  scroller.appendChild(body);
  let pitch = o.pitch;
  let cellH = o.cellHeight || pitch;
  const padTop = o.padTop || 0; const padBottom = o.padBottom || 0;
  const overscan = o.overscan ?? 3;
  const live = new Map(); // index -> element

  let spare = o.rebind && o.cells ? o.cells.filter((el) => !el.isConnected) : []; // cells with nothing to show just now, for o.rebind
  let glide = null; // { from, to, t0, ms, curve }: where the body is on its way to y
  let tall = NaN; let movedAt = -1e9; let way = 1; let fast = false; let later = null;
  const clock = () => (globalThis.performance ? performance.now() : Date.now());

  let count = 0; let sel = 0; let y = 0; let cols = 1; let spacing = 0; let width = 0;

  // o.steady: nothing but relayout() changes the scroller's size, so it isn't asked for again and again
  // (each time, the whole page is laid out to answer)
  let box = o.size || null;
  const viewH = () => (o.steady && box ? box.h : scroller.clientHeight) || o.viewportHeight || 1080;
  const rows = () => Math.ceil(count / cols);
  const rowTop = (r) => padTop + r * pitch;
  const contentH = () => (count ? rowTop(rows() - 1) + cellH + padBottom : padTop + padBottom);

  function measure() {
    if (o.steady && !box && scroller.clientHeight) box = { w: scroller.clientWidth, h: scroller.clientHeight };
    width = (o.steady && box ? box.w : scroller.clientWidth) || o.viewportWidth || 0;
    if (o.colWidth) {
      cols = Math.max(1, Math.floor(width / o.colWidth) || 1);
      spacing = Math.max(0, (width - cols * o.colWidth) / (cols + 1));
    } else { cols = 1; spacing = 0; }
  }

  function place(el, i) {
    const r = Math.floor(i / cols); const c = i % cols;
    el.style.position = 'absolute';
    el.style.top = `${rowTop(r)}px`;
    el.style.height = `${cellH}px`;
    if (o.colWidth) {
      el.style.left = `${spacing + c * (o.colWidth + spacing)}px`;
      el.style.width = `${o.colWidth}px`;
    } else {
      el.style.left = '0px';
      el.style.right = '0px';
    }
  }

  /** A used cell for row i: the one that last showed it if it's still about. */
  function take(i) {
    if (!o.rebind || !spare.length) return null;
    let at = spare.findIndex((el) => el.dataset.index === String(i));
    if (at < 0) at = spare.length - 1;
    const el = spare.splice(at, 1)[0];
    o.rebind(i, el);
    return el;
  }

  function build(i) {
    const el = take(i) || o.render(i);
    el.dataset.index = String(i);
    place(el, i);
    return el;
  }

  /** Row i's cell isn't wanted any more. */
  function retire(i, el) {
    live.delete(i);
    if (o.onRetire) o.onRetire(el);
    if (o.rebind && el !== document.activeElement && spare.length < SPARE_MAX) spare.push(el); else el.remove();
  }

  let css = null; // the transition the last press moved things with
  let putAt = NaN; // where the body was last sent
  // (whole pixels: a layer that has glided to a fraction of one leaves its words slightly soft)
  function put() { putAt = y; body.style.transform = `translateY(${-Math.round(y)}px)`; }

  /** Where the body is on the screen right now (still gliding, perhaps). */
  function shown() {
    if (!glide) return y;
    const t = (clock() - glide.t0) / glide.ms;
    if (t >= 1) { glide = null; return y; }
    return glide.from + (glide.to - glide.from) * bezier(glide.curve, t);
  }

  /** Slides the body to y, carrying on from wherever it is. */
  function slide({ ms, curve, css }) {
    const from = shown();
    if (glide && glide.to === y) return; // on its way there already
    glide = Math.abs(from - y) < 0.5 ? null : { from, to: y, t0: clock(), ms, curve };
    body.style.transition = css;
    put();
  }
  /**
   * Put exactly the cells of the visible window (plus overscan, plus the selected one) in the DOM.
   * near: only make sure of the rows about to show; the rest follow once this press has been drawn.
   */
  function paint(force = false, near = false) {
    const h = viewH(); const over = near ? Math.min(1, overscan) : overscan;
    const now = shown(); const lo = Math.min(y, now); const hi = Math.max(y, now) + h;
    const from = (v, n) => Math.max(0, Math.floor((v - padTop) / pitch) - n);
    const to = (v, n) => Math.min(rows() - 1, Math.floor((v - padTop) / pitch) + n);
    let first = from(lo, over); let last = to(hi, over);
    if (!count) { first = 0; last = -1; }
    const want = new Set();
    for (let r = first; r <= last; r++) for (let c = 0; c < cols; c++) { const i = r * cols + c; if (i < count) want.add(i); }
    if (count) want.add(sel);
    const a = (from(lo, overscan)) * cols; const b = (to(hi, overscan) + 1) * cols;
    for (const [i, el] of [...live]) if (!want.has(i) && !(near && i >= a && i < b)) retire(i, el);
    for (const i of want) {
      const el = live.get(i);
      if (el && !force) continue;
      const fresh = el ? o.render(i, el) : null; // render(i, el) may update the cell in place
      if (el && fresh === el) { place(el, i); continue; }
      const made = fresh || build(i);
      made.dataset.index = String(i); place(made, i);
      if (el) {
        const focused = el === document.activeElement;
        el.replaceWith(made);
        if (focused) made.focus({ preventScroll: true });
      } else if (made.parentNode !== body) body.appendChild(made);
      live.set(i, made);
    }
    if (near) { soon(); return; }
    clearTimeout(later); later = null;
    for (const el of spare) if (el.parentNode) el.remove();
    if (tall !== contentH()) { tall = contentH(); body.style.height = `${tall}px`; }
    if (putAt !== y) { // not a glide: straight there
      glide = null;
      if (o.glide) body.style.transition = 'none';
      put();
    }
    if (o.onCells) tell();
  }

  /** The rest of the rows, once this press is on the screen. */
  let dead = false;
  function soon() {
    clearTimeout(later);
    const raf = globalThis.requestAnimationFrame;
    const run = () => { later = null; if (!dead) paint(); };
    later = setTimeout(() => { if (raf) { raf(() => { if (dead) return; clearTimeout(later); later = setTimeout(run, 0); }); later = setTimeout(run, 60); } else run(); }, 0);
  }

  /**
   * Which cells matter most. Held down, what you're passing is gone before its picture could come: the row
   * you're getting to and the ones after it come first, and once you stop it's what's on the screen.
   */
  let settled = null;
  function tell() {
    clearTimeout(settled); settled = null;
    const sliver = cellH * 0.2; // less of a row than this showing: it's as good as off the screen
    const r0 = Math.max(0, Math.ceil((y - padTop - cellH + sliver) / pitch)); const r1 = Math.floor((y + viewH() - padTop - sliver) / pitch);
    const held = clock() - movedAt < HELD_MS && fast;
    const seen = []; const rest = []; const at = Math.floor(sel / cols);
    for (const [i, el] of live) {
      const r = Math.floor(i / cols); const on = r >= r0 && r <= r1;
      const off = held ? (r - at) * way : r > r1 ? r - r1 : r0 - r;
      const ahead = held ? off >= -1 : (r > r1) === (way > 0);
      if (held || !on) rest.push([(ahead ? off + 1 : Math.abs(off) + 3 * overscan) * 1000 + (i % cols), el]); else seen.push([i, el]);
    }
    const order = (l) => l.sort((p, q) => p[0] - q[0]).map((x) => x[1]);
    o.onCells(order(seen), order(rest));
    if (held) settled = setTimeout(tell, HELD_MS);
  }

  function indexOf(el) {
    if (!el || !body.contains(el)) return -1;
    const cell = el.closest('[data-index]');
    return cell && cell.parentNode === body ? Number(cell.dataset.index) : -1;
  }

  function clampY(v) {
    if (o.freeScroll) return Math.max(0, v);
    return Math.max(0, Math.min(v, Math.max(0, contentH() - viewH())));
  }

  /** ListView arrow scrolling: the least movement that shows the whole selected row. */
  function reveal(i, mode = 'minimal') {
    const r = Math.floor(i / cols);
    const top = rowTop(r); const bottom = top + cellH; const h = viewH();
    if (mode === 'top') y = clampY(top - padTop);
    else if (typeof mode === 'number') y = clampY(top - mode);
    else if (r === 0) y = 0;
    else if (r === rows() - 1 && bottom + padBottom > y + h) y = clampY(bottom + padBottom - h);
    else if (top < y) y = clampY(top);
    else if (bottom > y + h) y = clampY(bottom - h);
  }

  const api = {
    body,
    get count() { return count; },
    get selected() { return sel; },
    get columns() { return cols; },
    get scrollY() { return y; },
    get pitch() { return pitch; },
    timing: () => css,
    /** The scroller's size, for the next list like this one (o.size). */
    get size() { return box; },
    hasFocus: () => indexOf(document.activeElement) >= 0,
    elementAt: (i) => live.get(i) || null,
    indexOf,
    /** Replace the data. keep = keep the selection index (clamped) and scroll; else back to the top. */
    setCount(n, keep = false) {
      const had = api.hasFocus();
      count = Math.max(0, n | 0);
      measure();
      if (!keep) { sel = 0; y = 0; } else { sel = Math.max(0, Math.min(sel, count - 1)); y = clampY(y); }
      glide = null;
      for (const [i, el] of [...live]) retire(i, el);
      spare.reverse(); // the first rows first, so they stay in order on the page
      if (count) reveal(sel);
      paint();
      if (had && count) api.focus();
    },
    /** A new row pitch (and cell height); call setCount or relayout after. */
    setPitch(p, cellHeight = p) { pitch = p; cellH = cellHeight; },
    /** Re-draw the cells on screen (favourite marks changed…), keeping focus where it was. */
    refresh() { paint(true); },
    /** Re-measure after the scroller changed size. */
    relayout() { box = null; measure(); for (const [i, el] of live) place(el, i); y = clampY(y); if (count) reveal(sel); glide = null; paint(); },
    /**
     * Select row i. opts.focus: give it DOM focus. opts.scroll: 'minimal' (default) | 'top' |
     * px offset from the top of the list (setSelectionFromTop). opts.silent: no onSelect.
     * opts.defer: the caller calls refresh() straight after, which draws the rows (once).
     */
    select(i, opts = {}) {
      if (!count) return false;
      const prev = sel;
      sel = Math.max(0, Math.min(count - 1, i));
      const was = y;
      reveal(sel, opts.scroll || 'minimal');
      if (opts.glide && o.glide) {
        const now = clock(); const gap = now - movedAt;
        movedAt = now; fast = gap < HELD_MS; if (sel !== prev) way = sel > prev ? 1 : -1;
        const how = timing(gap); css = how.css;
        paint(false, true);
        if (y !== was) slide(how);
        if (opts.focus) api.focus();
        if (!opts.silent && sel !== prev && o.onSelect) o.onSelect(sel, prev);
        return true;
      }
      glide = null; css = null;
      if (!opts.defer) paint();
      if (opts.focus) api.focus();
      if (!opts.silent && sel !== prev && o.onSelect) o.onSelect(sel, prev);
      return true;
    },
    focus() {
      if (!count) return false;
      if (!live.has(sel)) paint();
      const el = live.get(sel);
      if (el) el.focus({ preventScroll: true });
      return !!el;
    },
    /** D-pad inside the list. @returns false at an edge (the caller decides where focus goes). */
    move(dir) {
      if (!count) return false;
      const c = sel % cols;
      let to = sel;
      if (dir === 'up') to = sel - cols;
      else if (dir === 'down') {
        to = sel + cols;
        // GridView: ▼ on the row above a short last row lands on that row's last cell
        if (to >= count && Math.floor(sel / cols) < rows() - 1) to = count - 1;
      } else if (dir === 'left') { if (c === 0) return false; to = sel - 1; } else if (dir === 'right') { if (c === cols - 1 || sel + 1 >= count) return false; to = sel + 1; }
      if (to < 0 || to >= count) return false;
      api.select(to, { focus: true, glide: true });
      return true;
    },
    /** Top of row i on screen, relative to the scroller (for setSelectionFromTop-style restores). */
    offsetOf(i) { return rowTop(Math.floor(i / cols)) - y; },
    isVisible(i) { const t = api.offsetOf(i); return t >= 0 && t + cellH <= viewH(); },
    scrollTo(v) { y = clampY(v); glide = null; paint(); },
    destroy() {
      dead = true;
      clearTimeout(later); clearTimeout(settled); later = null; spare = []; glide = null;
      const cells = [...live.entries()].sort((a, b) => b[0] - a[0]).map((x) => x[1]); // the first last: that's the one taken first
      if (!body.closest('[data-leaving]')) { for (const el of live.values()) el.remove(); body.remove(); } // else it's fading out with its screen
      live.clear();
      return cells;
    },
  };
  measure();
  return api;
}
