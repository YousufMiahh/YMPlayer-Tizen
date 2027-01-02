// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { fit, createMover, slideFrom, offsetNow, curtain, opened } from '../js/ui/mover.js';

const box = (size) => { const e = document.createElement('div'); Object.defineProperty(e, 'offsetHeight', { value: size }); Object.defineProperty(e, 'offsetWidth', { value: size }); return e; };
describe('mover', () => {
  it('moves only as far as it must, never past the ends', () => {
    expect(fit(0, 100, 20, 60, 500)).toBe(0);
    expect(fit(0, 100, 80, 140, 500)).toBe(40);
    expect(fit(200, 100, 150, 190, 500)).toBe(150);
    expect(fit(0, 100, 460, 560, 500)).toBe(400);
    expect(fit(0, 100, 50, 190, 500)).toBe(90); // too big for the view: the end wins
    expect(fit(30, 100, 0, 40, 60)).toBe(0); // all of it fits
  });
  it('slides the content with a transform, glided or at once', () => {
    const t = box(1000); const m = createMover(box(300), t, true);
    m.show(400, 500, 16);
    expect(m.pos).toBe(216); expect(t.style.transform).toBe('translate3d(0,-216px,0)'); expect(t.style.transition).toContain('transform');
    m.to(0, false); expect(t.style.transform).toBe('none'); expect(t.style.transition).toBe('none');
    m.to(100, false); m.shift(-40); expect(m.pos).toBe(60);
  });

  /** Elements that animate, all at the same point (jsdom's don't). */
  function moving() {
    const clock = { at: 0 }; const made = [];
    const el = (e = document.createElement('div')) => {
      e.animate = (frames) => { const a = { frames, el: e, playState: 'running', cancelled: false, cancel() { this.cancelled = true; }, effect: { getComputedTiming: () => ({ progress: clock.at }) } }; made.push(a); return a; };
      return e;
    };
    return { clock, made, el };
  }
  it('changing its mind half way glides on from where it is, without reading the page', () => {
    const { clock, made, el } = moving(); const t = el(box(1000)); const m = createMover(box(300), t, false);
    const read = vi.spyOn(globalThis, 'getComputedStyle');
    m.to(200); expect(made[0].frames[0].transform).toBe('translate3d(0px,0,0)');
    clock.at = 0.5; m.to(300);
    expect(made[0].cancelled).toBe(true);
    expect(made[1].frames.map((f) => f.transform)).toEqual(['translate3d(-100px,0,0)', 'translate3d(-300px,0,0)']);
    clock.at = 0; m.shift(-50); // a row above went away: where it is and where it's going both move with it
    expect(m.pos).toBe(250); expect(made[2].frames[0].transform).toBe('translate3d(-50px,0,0)');
    const c = el(); slideFrom(c, 80); clock.at = 0.25; expect(offsetNow(c)).toBe(60);
    expect(read).not.toHaveBeenCalled(); read.mockRestore();
  });
  it('a card is uncovered from the width it shows now, and only laid out again once it has closed', () => {
    const { clock, made, el } = moving(); const c = el(); const done = vi.fn();
    const p = { frame: el(), art: el(), pic: el(), edges: [el()], wide: 500, extra: 300, done };
    curtain(c, 0, 1, p);
    expect(made.map((a) => a.frames[0].transform)).toEqual(['translate3d(-300px,0,0)', 'translate3d(300px,0,0)', 'translate3d(-300px,0,0)', 'scale(0.4)']);
    expect(made[3].frames[1].transform).toBe('scale(1)');
    clock.at = 0.5; expect(opened(c, 1)).toBe(0.5);
    curtain(c, opened(c, 1), 0, p); // back before it was open
    expect(made[0].cancelled).toBe(true); expect(made[4].frames[0].transform).toBe('translate3d(-150px,0,0)');
    expect(done).not.toHaveBeenCalled();
    made[4].onfinish(); expect(done).toHaveBeenCalledTimes(1); expect(opened(c, 0)).toBe(0);
  });
  it('where nothing can animate, the card is simply there', () => {
    const done = vi.fn(); curtain(document.createElement('div'), 0, 1, { done }); expect(done).toHaveBeenCalled();
  });
});
