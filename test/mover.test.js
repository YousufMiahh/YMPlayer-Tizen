// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { fit, createMover } from '../js/ui/mover.js';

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
});
