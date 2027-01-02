// Home's big card: the film or series you're on, in the row's first place. It stands still while the row
// slides along behind it (strip.js); what's on it changes by fading the next title's picture in over the last
// one's. Each picture, with its logo, tick, outline and round corners, is a single layer, so a change
// is one fade for the graphics chip, and there's always a whole picture there: the old one until the new one covers it.
import { canAnimate } from './mover.js';
import { watchedBadge } from './widgets.js';

export const FADE_MS = 110;
/** The title and details: the old ones go at once, the new ones come in a little quicker than the picture. */
export const WORDS_MS = 90;
/** Leaving a row it takes a little longer, while the others close up to where it was. */
export const AWAY_MS = 180;
const EASE = 'cubic-bezier(0.33, 0.67, 0.67, 1)';
/** With keys coming quicker than the fades, no more pictures than this over one another. */
const FACES = 3;

const make = (tag, name, text) => { const e = document.createElement(tag); e.className = name; if (text) e.textContent = text; return e; };
/** The very <img> it was got ready in (its bytes may be let go of once nothing shows them), or a copy of one that's on the page. */
function picture(name, img) {
  const i = img.isConnected ? img.cloneNode() : img;
  i.className = name; i.alt = ''; i.decoding = 'sync'; // it's been decoded already: never a frame without it
  return i;
}
function fade(el, from, ms) { return canAnimate(el) ? el.animate([{ opacity: from }, { opacity: 1 - from }], { duration: ms, easing: EASE, fill: from ? 'forwards' : 'none' }) : null; }

/** @param row  the .home-row it's for (its shape says how big it is: css/home.css) */
export function createBigCard(row) {
  const el = make('div', 'big');
  const art = make('div', 'art'); // where it is, and its corners: what shows is in its faces
  let words = null; let shown = '';
  el.appendChild(art);
  row.appendChild(el);

  return {
    el, art, row,
    /** @param f  {picture, logo (<img>s), initials (for when there's no picture), progress (css width), watched}: nothing happens if that's what it shows */
    show(f, smooth) {
      const s = JSON.stringify({ ...f, picture: f.picture && f.picture.src, logo: f.logo && f.logo.src });
      if (s === shown) return;
      shown = s;
      const face = make('div', 'face');
      if (f.picture) face.appendChild(picture('pic', f.picture));
      else if (f.initials) face.appendChild(make('span', 'initials', f.initials));
      if (f.progress) { const bar = make('span', 'progress'); const i = make('i', ''); i.style.width = f.progress; bar.appendChild(i); face.appendChild(bar); }
      if (f.watched) face.appendChild(watchedBadge());
      if (f.logo) { const l = make('span', 'logo'); l.appendChild(picture('', f.logo)); face.appendChild(l); }
      const a = smooth ? fade(face, 0, FADE_MS) : null;
      if (!a) { art.replaceChildren(face); return; }
      art.appendChild(face);
      if (art.children.length > FACES) art.firstChild.remove();
      a.onfinish = () => { while (face.parentNode === art && art.firstChild !== face) art.firstChild.remove(); };
    },
    /** What's under it. @param info  the line of details and the summary, or null (not known yet, or none) */
    say(title, sub, info, smooth) {
      const w = make('div', 'words');
      w.appendChild(make('span', 'title', title));
      if (sub) w.appendChild(make('span', 'sub', sub));
      if (info) w.appendChild(info);
      if (words) words.replaceWith(w); else el.appendChild(w);
      words = w;
      if (smooth) fade(w, 0, WORDS_MS);
    },
    /** The details have arrived. */
    tell(info) { words.appendChild(info); fade(info, 0, WORDS_MS); },
    /** You've left this row. */
    away(smooth) {
      const going = smooth ? [...art.children, words].filter(Boolean).map((x) => fade(x, 1, AWAY_MS)).filter(Boolean) : [];
      if (going.length) going[going.length - 1].onfinish = () => el.remove(); else el.remove();
    },
  };
}
