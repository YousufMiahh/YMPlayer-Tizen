// Small builders ported from Ui.java / Cards.java / Adapters.java / SettingsActivity.section().
// Styling lives in css/ui.css; these only produce the markup.
import * as pictures from '../pictures.js';

/** Ui.button(): translucent pill, white with dark text when focused, lifts 1.06. */
export function pillButton(label, attrs = {}) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'pill-btn';
  b.textContent = label;
  for (const [k, v] of Object.entries(attrs)) b.dataset[k] = v;
  return b;
}

/** Ui.input(): pill text field, TEXT3 hint. */
export function pillInput(hint, type = 'text') {
  const i = document.createElement('input');
  i.type = type;
  i.className = 'pill-input';
  i.placeholder = hint;
  i.autocomplete = 'off';
  return i;
}

/** SettingsActivity.section(): medium 14u, TEXT3, upper case, letter-spacing .1em. */
export function sectionHeading(text) {
  const h = document.createElement('div');
  h.className = 'section-heading';
  h.textContent = String(text).toUpperCase();
  return h;
}

/**
 * SettingsActivity.row(): the whole row is one pill, label on the left with a line about it under
 * it when there's something to say, value on the right (up to 2 lines), and "›" for one that does
 * something. Actionable rows take focus and OK; info rows can't be focused.
 */
export function settingsRow(label, value = '', actionable = true, about = '') {
  const r = document.createElement(actionable ? 'button' : 'div');
  if (actionable) r.type = 'button';
  r.className = `srow${actionable ? '' : ' info'}`;
  const names = document.createElement('span');
  names.className = 'srow-names';
  const l = document.createElement('span');
  l.className = 'srow-label'; l.textContent = label;
  names.appendChild(l);
  if (about) { const d = document.createElement('span'); d.className = 'srow-about'; d.textContent = about; names.appendChild(d); }
  const v = document.createElement('span');
  v.className = 'srow-value'; v.textContent = value;
  r.append(names, v);
  if (actionable) { const m = document.createElement('span'); m.className = 'srow-more'; m.textContent = '›'; m.setAttribute('aria-hidden', 'true'); r.appendChild(m); }
  return r;
}

/** An On / Off value drawn as a switch (the word stays, for what reads the screen out). */
export function asSwitch(v) {
  const paint = () => v.classList.toggle('on', v.textContent === 'On');
  v.classList.add('switch');
  v.nextElementSibling?.remove(); // no "›"
  new MutationObserver(paint).observe(v, { childList: true, characterData: true, subtree: true });
  paint();
}

/** Cards.shelf() title: SemiBold 22u, TEXT2. Optional hint in TEXT3 after a 6-space gap. */
export function shelfTitle(text, hint) {
  const h = document.createElement('h2');
  h.className = 'shelf-title';
  h.textContent = text;
  if (hint) {
    const s = document.createElement('span');
    s.className = 'shelf-hint';
    s.textContent = `      ${hint}`; // Cards.java: six spaces before the hint
    h.appendChild(s);
  }
  return h;
}

/** Cards.watchedBadge: the small "✓" in the corner of a card you've already watched. */
export function watchedBadge() {
  const b = document.createElement('span');
  b.className = 'watched-badge';
  b.textContent = '✓';
  return b;
}

/** Cards.newBadge: "New Episode", for a series that has one you haven't started. */
export function newBadge() {
  const b = document.createElement('span');
  b.className = 'new-badge';
  b.textContent = 'New Episode';
  return b;
}

/** Cards.initials(): punctuation out, then the first letter of the first two words, upper case. */
export function initials(name) {
  return String(name || '').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map((w) => [...w][0].toUpperCase()).join('');
}

/**
 * Adapters.RowCell: [num] [logo] title/sub [trail]. Focus (hot) = white pill (or the glider behind
 * it), active = SURFACE_HI pill. picture: false = the caller fetches the logo itself.
 */
export function rowCell({ title, sub, num, logo, item = null, trail, active, picture = true } = {}) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `row-cell${active ? ' active' : ''}`;
  if (num !== undefined && num !== null) {
    const n = document.createElement('span'); n.className = 'rc-num'; n.textContent = num; b.appendChild(n);
  }
  if (logo !== undefined) {
    const l = document.createElement('span'); l.className = 'rc-logo';
    if (logo || item) { const img = document.createElement('img'); img.alt = ''; img.decoding = 'async'; l.appendChild(img); if (picture) pictures.load(img, logo, item); }
    b.appendChild(l);
  }
  const col = document.createElement('span'); col.className = 'rc-col';
  const t = document.createElement('span'); t.className = 'rc-title'; t.textContent = title || '';
  col.appendChild(t);
  if (sub) { const s = document.createElement('span'); s.className = 'rc-sub'; s.textContent = sub; col.appendChild(s); }
  b.appendChild(col);
  if (trail) { const tr = document.createElement('span'); tr.className = 'rc-trail'; tr.textContent = trail; b.appendChild(tr); }
  return b;
}

/**
 * Cards.card(): rounded artwork (initials when there is none, except posters), a one-line title,
 * an optional one-line subtitle, and a progress bar along the bottom of the art when > 0.
 * Same markup and CSS (.card) as Home's shelves. wait: its picture is fetched when its turn comes (pictures.createFeed).
 */
export function card({ shape = 'landscape', image = null, item = null, title = '', sub = '', progress = 0, watched = false, fresh = false, wait = false } = {}) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `card ${shape}`;
  if (image) b.dataset.art = image;
  const art = document.createElement('span');
  art.className = 'art';
  let ph = null;
  if (!image && shape !== 'poster') {
    ph = document.createElement('span');
    ph.className = 'initials'; ph.textContent = initials(title);
  }
  if (image || item) {
    const img = document.createElement('img');
    img.alt = ''; img.decoding = 'async';
    art.appendChild(img);
    const go = (over) => pictures.load(img, image, item, { over, wide: shape === 'landscape', ok: () => { if (ph) ph.remove(); } });
    if (wait) b._pic = go; else go();
  }
  if (ph) art.appendChild(ph);
  if (progress > 0) {
    const bar = document.createElement('span');
    bar.className = 'progress';
    const fill = document.createElement('i');
    fill.style.width = `${Math.max(2, Math.min(100, progress * 100))}%`;
    bar.appendChild(fill);
    art.appendChild(bar);
  }
  if (watched) art.appendChild(watchedBadge());
  if (fresh) art.appendChild(newBadge());
  const t = document.createElement('span');
  t.className = 'title'; t.textContent = title || '';
  b.append(art, t);
  if (sub) {
    const s = document.createElement('span');
    s.className = 'sub'; s.textContent = sub;
    b.appendChild(s);
  }
  return b;
}
