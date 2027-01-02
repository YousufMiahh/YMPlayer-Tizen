// @vitest-environment jsdom
// Home's rows: the cards on the page, and how they stand round the big card.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createStrip } from '../js/ui/strip.js';

let view; let strip;
const FIRST = 90; const PITCH = 300; const EXTRA = 458;
const make = (count, extra = EXTRA) => createStrip({ view, count, first: FIRST, pitch: PITCH, extra, make: (i) => { const b = document.createElement('button'); b.className = 'card'; b.textContent = i; return b; } });
const numbers = () => [...view.querySelectorAll('.card')].map((c) => Number(c.textContent));
const px = (s) => Number((/-?[\d.]+/.exec(s.replace('translate3d', '')) || [0])[0]);
/** Where card i shows, from the left of the view. */
function x(i) {
  const c = strip.at(i); const after = c.parentNode === strip.track ? null : c.parentNode;
  return px(c.style.left) + px(strip.track.style.transform) + (after ? px(after.style.left) + px(after.style.transform) : 0);
}
beforeEach(() => { document.body.innerHTML = '<div id="v"></div>'; view = document.getElementById('v'); });

describe('strip', () => {
  it('has only the cards asked for on the page, in order, and keeps the ones it made', () => {
    strip = make(100); strip.keep(0, 8);
    expect(numbers()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    const c = strip.at(5);
    strip.keep(40, 45); expect(numbers()).toEqual([40, 41, 42, 43, 44]);
    expect(strip.card(39).textContent).toBe('39'); expect(strip.card(100)).toBeNull(); expect(strip.card(-1)).toBeNull();
    strip.keep(4, 7); expect(strip.at(5)).toBe(c);
  });

  it('every card stands a pitch from the next; those after the big one make room for it', () => {
    strip = make(20); strip.keep(0, 9);
    expect([0, 1, 2].map(x)).toEqual([90, 390, 690]); // nobody's here
    strip.choose(0, false); strip.to(0, false);
    expect([1, 2].map(x)).toEqual([390 + EXTRA, 690 + EXTRA]);
    for (const i of [1, 2, 3, 2, 1, 5]) {
      strip.choose(i, false); strip.to(i, false);
      expect(x(i - 1)).toBe(FIRST - PITCH); // the sliver of the one before
      expect(x(i + 1)).toBe(FIRST + PITCH + EXTRA);
      expect([FIRST, FIRST + EXTRA]).toContain(x(i)); // behind the big card, at either end of it
      expect(view.querySelectorAll('.under')).toHaveLength(1); expect(strip.at(i).classList.contains('under')).toBe(true);
      expect(numbers()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    }
    strip.close(false);
    expect([4, 5, 6].map(x)).toEqual([FIRST - PITCH, FIRST, FIRST + PITCH]); expect(view.querySelector('.under')).toBeNull();
  });

  it('the card with the focus is never moved on the page (that would lose it)', () => {
    strip = make(20); strip.keep(0, 9); strip.choose(0, false);
    for (const i of [1, 2, 3, 2, 1, 0, 1]) { strip.at(i).focus(); strip.choose(i, true); expect(document.activeElement).toBe(strip.at(i)); }
  });

  it('coming to a row, the card hides only once the big one has faded in over it', () => {
    vi.useFakeTimers();
    try {
      strip = make(20); strip.keep(0, 9); strip.choose(0, true, 110);
      expect(view.querySelector('.under')).toBeNull();
      vi.advanceTimersByTime(110); expect(view.querySelector('.under')).toBe(strip.at(0));
      strip.close(true); strip.choose(0, true, 110); strip.choose(1, true); // on along the row before it was done
      vi.advanceTimersByTime(500); expect([...view.querySelectorAll('.under')]).toEqual([strip.at(1)]);
    } finally { vi.useRealTimers(); }
  });

  it('where the big card is no wider than the others, nothing has to make room', () => {
    strip = make(6, 0); strip.keep(0, 6); strip.choose(2, false); strip.to(2, false);
    expect([1, 2, 3].map(x)).toEqual([-210, 90, 390]); strip.close(false); expect([1, 2, 3].map(x)).toEqual([-210, 90, 390]);
  });
});
