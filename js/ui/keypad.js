// The on-screen keyboard for searching, Netflix-style (KeyPad.java): Space and Delete across the
// top, then a–z and 0–9 six to a row. It types straight into a search box, so the TV's own
// keyboard never comes up (the box is read-only and can't take focus). Hold OK on Delete, or press
// Menu on it, to clear everything.
export const KEYS = 'abcdefghijklmnopqrstuvwxyz1234567890'.split('');
export const COLS = 6;
export const CLEAR_HOLD_MS = 600;
const ENTER = 13; const MENU = 10133;

/** @param o.cols keys to a row; 7 (Search) also puts Space, Delete and Clear along the bottom */
export function createKeypad(input, { cols = COLS } = {}) {
  const wide = cols > COLS;
  input.readOnly = true;
  input.tabIndex = -1;
  input.setAttribute('inputmode', 'none');
  const el = document.createElement('div');
  el.className = 'keypad';
  const btn = (label, k, extra = '') => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `kp-key ${extra}`.trim();
    b.textContent = label;
    b.dataset.key = k;
    return b;
  };
  const top = document.createElement('div');
  top.className = 'kp-row kp-top';
  top.append(btn('Space', ' ', 'kp-wide'), btn('Delete', 'del', 'kp-wide'));
  if (!wide) el.appendChild(top);
  for (let i = 0; i < KEYS.length; i += cols) {
    const r = document.createElement('div');
    r.className = 'kp-row';
    const row = KEYS.slice(i, i + cols);
    r.append(...row.map((c) => btn(c, c)));
    for (let n = row.length; n < cols; n++) { const g = document.createElement('span'); g.className = 'kp-gap'; r.appendChild(g); } // the last row's keys stay the same size
    el.appendChild(r);
  }
  if (wide) { top.appendChild(btn('Clear', 'clear', 'kp-wide')); el.appendChild(top); }

  const changed = () => input.dispatchEvent(new Event('input', { bubbles: true }));
  function press(k) {
    if (k === 'clear') { clear(); return; }
    if (k === 'del') { if (input.value) { input.value = input.value.slice(0, -1); changed(); } return; }
    if (k === ' ' && (!input.value || input.value.endsWith(' '))) return;
    input.value += k;
    changed();
  }
  function clear() {
    if (!input.value) return;
    input.value = '';
    changed();
  }

  // Pointer / mouse
  el.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-key]');
    if (b && e.detail !== -1) press(b.dataset.key);
  });

  let holdTimer = null; let held = false;
  const onUp = (e) => {
    if (e.keyCode !== ENTER || holdTimer === null && !held) return;
    const wasHeld = held;
    clearTimeout(holdTimer); holdTimer = null; held = false;
    const f = document.activeElement;
    if (!wasHeld && f && el.contains(f) && f.dataset.key === 'del') press('del');
  };
  document.addEventListener('keyup', onUp);

  const rows = () => [...el.querySelectorAll('.kp-row')].map((r) => [...r.querySelectorAll('button')]);
  /** Where a key's middle is along the keyboard, 0–1 (Space, Delete and Clear are wider). */
  const midOf = (row, i) => (row[0].parentNode === top ? (i + 0.5) / row.length : (i + 0.5) / cols);

  return {
    el,
    /**
     * ◀ ▶ ▲ ▼ inside the keyboard, for screens that move focus themselves (Live TV, Movies,
     * Series). @returns false at an edge, so the screen can move on (the categories, the results).
     */
    move(dir) {
      const f = document.activeElement;
      const rs = rows();
      const r = rs.findIndex((row) => row.includes(f));
      if (r < 0) return false;
      const i = rs[r].indexOf(f);
      let target = null;
      if (dir === 'left' && i > 0) target = rs[r][i - 1];
      else if (dir === 'right' && i < rs[r].length - 1) target = rs[r][i + 1];
      else if (dir === 'up' || dir === 'down') {
        const step = dir === 'up' ? -1 : 1; const x = midOf(rs[r], i);
        for (let to = r + step; rs[to] && !target; to += step) { // the key above / below; past a short row's end, the row after it
          const at = Math.min(Math.floor(x * (rs[to][0].parentNode === top ? rs[to].length : cols) + 1e-6), cols);
          target = rs[to][at] || null;
        }
      }
      if (!target) return false;
      target.focus({ preventScroll: true });
      return true;
    },
    first: () => el.querySelector('[data-key="a"]'),
    focusFirst() { const b = el.querySelector('[data-key="a"]'); if (b) b.focus({ preventScroll: true }); },
    has: (node) => !!node && el.contains(node),
    /**
     * The remote's keys while a key has focus. OK types the letter at once; on Delete it's decided
     * on release (a hold clears). @returns true when the key was used.
     */
    handleKey(e) {
      const f = document.activeElement;
      if (!f || !el.contains(f) || !f.dataset || f.dataset.key === undefined) return false;
      const k = f.dataset.key;
      if (e.keyCode === MENU && k === 'del') { e.preventDefault(); clear(); return true; }
      if (e.keyCode !== ENTER) return false;
      e.preventDefault();
      if (k !== 'del') { if (!e.repeat) press(k); return true; }
      if (!e.repeat && holdTimer === null && !held) {
        holdTimer = setTimeout(() => { holdTimer = null; held = true; clear(); }, CLEAR_HOLD_MS);
      }
      return true;
    },
    destroy() {
      clearTimeout(holdTimer);
      document.removeEventListener('keyup', onUp);
    },
  };
}
