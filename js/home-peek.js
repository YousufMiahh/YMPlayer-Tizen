// Home, Netflix-style: the film or series you're on is in the big card (ui/big-card.js), with its wide
// 16:9 picture (TMDB's backdrop with the title's logo over it, when there is one; its poster until then),
// then plays (muted) inside it as soon as you stop: from where you were, or a few minutes in.
// Settings → Film & Series Previews turns it off.
import * as store from './store.js';
import * as api from './api.js';
import { MOVIE, SERIES, EPISODE, key } from './item.js';
import { followingEpisodes } from './detail.js';
import { createPreview } from './live-preview.js';
import * as tmdb from './tmdb.js';
import * as newEps from './new-episodes.js';
import { newBadge } from './ui/widgets.js';
import { createBigCard } from './ui/big-card.js';

/** While a key is held down, nothing is asked for until you stop (what's here already is shown). */
export const STOP_AFTER_MS = 160;
/** Details that weren't ready when you came to the card come in once the row has stopped moving. */
export const DETAILS_AFTER_MS = 260;
/** Rested this long on a card, the wide pictures of the ones you could go to next are got ready. */
export const AHEAD_AFTER_MS = 300;
/** ... this many at once, and this many kept in all. */
const AHEAD_AT_ONCE = 2; const WIDE_MAX = 14;
export const PLAY_AFTER_MS = 450;
export const FILM_START_MS = 5 * 60000;
export const EPISODE_START_MS = 3 * 60000;

// ------------------------------------------------------------ wide pictures, ready before they're needed

const wides = new Map(); // item -> its wide picture and logo, the last used at the end

/** Fetched and decoded off to the side. @returns whether it can be shown */
function picture(img, url) {
  if (!url) return Promise.resolve(false);
  return new Promise((done) => {
    img.onload = () => { const ok = () => done(true); if (typeof img.decode === 'function') img.decode().then(ok, ok); else ok(); };
    img.onerror = () => done(false);
    img.src = url;
  });
}

const wideKey = (it) => `${key(it)}|${it.name}`; // the name too: another account's ids mean other titles
/** What there is of an item's wide picture already (undefined: it hasn't been asked for). */
const wideNow = (it) => wides.get(wideKey(it));
/**
 * An item's wide picture and logo, asked for now if they haven't been: {back, logo (images, kept so they stay
 * decoded), backOk, logoOk (here), info (what about gave, once known), about, backDone, logoDone, done (promises)}.
 */
function wideOf(it, ahead = false) {
  const k = wideKey(it);
  let w = wides.get(k);
  if (w) {
    if (!ahead && !w.known) tmdb.about(it); // you're on it now: it goes in front of the others
    wides.delete(k); wides.set(k, w); return w;
  }
  w = { back: document.createElement('img'), logo: document.createElement('img'), info: null, known: false };
  w.about = tmdb.about(it, { ahead }).catch(() => null).then((d) => { w.info = d; w.known = true; return d; });
  w.backDone = w.about.then((d) => picture(w.back, d && d.backdrop)).then((ok) => { w.backOk = ok; return ok; });
  w.logoDone = w.about.then((d) => picture(w.logo, d && d.logo)).then((ok) => { w.logoOk = ok; return ok; });
  w.done = Promise.all([w.about, w.backDone, w.logoDone]).then(([d, b, l]) => { // something didn't come: asked for again next time
    if ((!d || (d.backdrop && !b) || (d.logo && !l)) && wides.get(k) === w) wides.delete(k);
  });
  wides.set(k, w);
  if (wides.size > WIDE_MAX) wides.delete(wides.keys().next().value);
  return w;
}
/** Tests. */
export function _resetWides() { wides.clear(); }

/** "Series · Thriller · 2026 · 2 Seasons (15)" and the summary, like Netflix. */
function details(d, it) {
  const box = document.createElement('div'); box.className = 'row-info';
  const meta = document.createElement('div'); meta.className = 'ri-meta';
  const line = document.createElement('span'); line.textContent = tmdb.detailsLine(d, it.type !== MOVIE);
  meta.appendChild(line);
  if (d.cert) {
    const b = document.createElement('span');
    b.className = `ri-cert c${d.cert.toUpperCase().replace(/[^A-Z0-9]/g, '')}`;
    b.textContent = d.cert;
    meta.appendChild(b);
  }
  if (newEps.has(it)) meta.appendChild(newBadge()); // instead of on the card, where the logo goes
  box.appendChild(meta);
  if (d.overview) { const s = document.createElement('p'); s.className = 'ri-sum'; s.textContent = d.overview; box.appendChild(s); }
  return box;
}

/**
 * @param o.near    (card) => the cards the arrows lead to from it, likeliest first
 * @param o.itemOf  (card) => the item behind a Home card, or null
 * @param o.none    (row) => there turned out to be no details for the title you're on: no room needed for them
 */
export function createHomePeek(o) {
  let card = null; let big = null; let preview = null; let seq = 0;
  let stopTimer = null; let playTimer = null; let aheadTimer = null;
  let told = null; // the card whose details are under the big one

  const peekable = (el) => {
    if (!el || !el.classList || !el.classList.contains('card')) return null;
    if (!el.classList.contains('poster') && !el.classList.contains('landscape')) return null;
    const it = o.itemOf(el);
    return it && (it.type === MOVIE || it.type === SERIES || it.type === EPISODE) ? it : null;
  };

  /** What to play for this card, and from where. */
  async function what(it) {
    if (it.type === MOVIE || it.type === EPISODE) {
      const pos = store.position(it);
      return { item: it, from: pos > 0 ? pos : (it.type === MOVIE ? FILM_START_MS : EPISODE_START_MS) };
    }
    // A series: the episode you were on, or its first
    const last = store.history(false).find((h) => h.type === EPISODE && String(h.parentId) === String(it.id));
    if (last) { const pos = store.position(last); return { item: last, from: pos > 0 ? pos : EPISODE_START_MS }; }
    const r = await api.seriesInfo(it.id).catch(() => null);
    const eps = followingEpisodes(r, { parentId: it.id, parentName: it.name, parentIcon: it.icon, season: 1 });
    return eps && eps.length ? { item: eps[0], from: EPISODE_START_MS } : null;
  }

  // One preview for the whole of Home: moving on hides its video at once and closes the player a
  // moment later (or just before the next one plays), so the move itself never waits on it.
  function getPreview() {
    if (!preview) {
      preview = createPreview({
        box: { getBoundingClientRect: () => big.art.getBoundingClientRect(), get el() { return big && big.art; } },
        logo: { style: {} }, // the picture over it fades by itself (.pv-through)
        radius: 'css', // the card's own rounded corners
        holes: () => [document.getElementById('backdrop')],
        enabled: () => store.homePreviews() !== 0,
        muted: () => store.homePreviews() !== 2,
        // finished, or the stream dropped: back to the picture, still on this card
        over: () => { if (big) big.el.classList.remove('playing'); },
      });
    }
    return preview;
  }

  /** Nothing pending, nothing playing; the big card stays. @param now  close the player straight away (leaving Home, the app hidden) */
  function rest(now = false) {
    seq++; card = null;
    clearTimeout(stopTimer); clearTimeout(playTimer); clearTimeout(aheadTimer);
    if (preview) { preview.stop(!now); if (now) preview = null; }
    if (big) big.el.classList.remove('playing');
  }

  /** All there is of this title so far, in the big card; the rest of it is as on its own card. */
  function paint(el, it, smooth) {
    const w = wideNow(it); const img = el.querySelector('.art img');
    const own = img && img.complete && img.naturalWidth ? img.src : null;
    const text = (q) => { const e = el.querySelector(q); return e ? e.textContent : ''; };
    const bar = el.querySelector('.progress > i');
    big.show({
      picture: w && w.backOk ? w.back.src : own, logo: w && w.logoOk ? w.logo.src : null,
      initials: text('.initials'), progress: bar ? bar.style.width : '', watched: !!el.querySelector('.watched-badge'),
    }, smooth);
  }

  /** @param quick  one of a run of quick presses; @param smooth  false: there at once */
  function focus(el, quick = false, smooth = true) {
    if (el === card) return;
    rest();
    const it = store.homePreviews() === 0 ? null : peekable(el); const my = seq;
    const row = it && el.closest('.home-row');
    if (big && big.row !== row) { big.away(smooth); big = null; told = null; }
    if (!it) { if (store.homePreviews() !== 0) aheadTimer = setTimeout(() => lookAhead(el, my), AHEAD_AFTER_MS); return; } // a channel, or the top bar
    card = el;
    if (!big) big = createBigCard(row);
    const w = wideNow(it);
    paint(el, it, smooth);
    if (told !== el) {
      told = w && w.known ? el : null;
      const sub = el.querySelector('.sub');
      big.say(it.name || '', sub ? sub.textContent : '', told && w.info ? details(w.info, it) : null, smooth);
    }
    if (quick) stopTimer = setTimeout(stopped, STOP_AFTER_MS, el, it, my); else stopped(el, it, my);
  }

  /** You've stopped on it: what isn't here yet is fetched, and it plays. */
  function stopped(el, it, my) {
    const more = () => { if (my === seq) paint(el, it, true); };
    const w = wideOf(it);
    if (!w.backOk) w.backDone.then(more);
    if (!w.logoOk) w.logoDone.then(more);
    const img = el.querySelector('.art img');
    if (img && !img.naturalWidth) img.addEventListener('load', more, { once: true });
    if (told !== el) tell(w, el, it, my);
    aheadTimer = setTimeout(() => lookAhead(el, my), AHEAD_AFTER_MS);
    playTimer = setTimeout(async () => {
      const x = await what(it);
      if (!x || my !== seq || el !== document.activeElement) return;
      big.el.classList.add('playing');
      getPreview().start(x.item, x.from);
    }, PLAY_AFTER_MS);
  }
  async function tell(w, el, it, my) {
    const settled = new Promise((r) => { setTimeout(r, DETAILS_AFTER_MS); });
    const d = await w.about;
    await settled;
    if (my !== seq) return;
    told = el;
    if (d) big.tell(details(d, it)); else if (o.none) o.none(big.row);
  }

  /** You've stopped here: get the pictures of the cards you could go to. Moving on ends it. */
  function lookAhead(c, my) {
    if (my !== seq || !o.near) return;
    const list = o.near(c).map(peekable).filter(Boolean);
    const next = async () => {
      while (my === seq && list.length) await wideOf(list.shift(), true).done;
    };
    for (let i = 0; i < AHEAD_AT_ONCE; i++) next();
  }

  return {
    focus,
    /** Whether this card is shown in the big one when you're on it. */
    wants: (el) => store.homePreviews() !== 0 && !!peekable(el),
    /** Whether there are details to go under it, as far as is known. */
    hasDetails: (el) => { const w = wideNow(peekable(el)); return !w || !w.known || !!w.info; },
    leave: () => rest(),
    release: () => rest(true),
    get card() { return card; },
    get big() { return big; },
    get playing() { return !!preview && preview.playing; },
  };
}
