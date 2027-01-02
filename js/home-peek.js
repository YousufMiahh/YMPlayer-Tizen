// Home, Netflix-style: the film or series card you're on widens straight away into a 16:9 picture
// (its TMDB backdrop with the title's logo over it, when there is one), then plays (muted) inside
// the card as soon as you stop on it: from where you were, or a few minutes in. Moving on puts it
// back and widens the next at once. Settings → Film & Series Previews turns it off.
import * as store from './store.js';
import * as api from './api.js';
import { MOVIE, SERIES, EPISODE, key } from './item.js';
import { followingEpisodes } from './detail.js';
import { createPreview } from './live-preview.js';
import * as tmdb from './tmdb.js';
import * as newEps from './new-episodes.js';
import { newBadge } from './ui/widgets.js';
import { drop, canAnimate } from './ui/mover.js';

/** While a key is held down, a card widens only once you stop on it. */
export const WIDEN_AFTER_MS = 160;
/** Details that weren't ready when the card widened come in once the row has stopped moving. */
export const DRESS_AFTER_MS = 260;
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

/**
 * An item's wide picture and logo, asked for now if they haven't been:
 * {back, layer (the logo), about, backDone, logoDone (promises: here and decoded), info (what about gave, once known)}.
 */
function wideOf(it, ahead = false) {
  const k = `${key(it)}|${it.name}`; // the name too: another account's ids mean other titles
  let w = wides.get(k);
  if (w) {
    if (!ahead && !w.known) tmdb.about(it); // you're on it now: it goes in front of the others
    wides.delete(k); wides.set(k, w); return w;
  }
  const back = document.createElement('img'); back.className = 'peek-back'; back.alt = '';
  const layer = document.createElement('span'); layer.className = 'peek-logo';
  const logo = document.createElement('img'); logo.alt = '';
  layer.appendChild(logo);
  w = { back, layer, info: null, known: false };
  w.about = tmdb.about(it, { ahead }).catch(() => null).then((d) => { w.info = d; w.known = true; return d; });
  w.backDone = w.about.then((d) => picture(back, d && d.backdrop)).then((ok) => { w.backOk = ok; return ok; });
  w.logoDone = w.about.then((d) => picture(logo, d && d.logo)).then((ok) => { w.logoOk = ok; return ok; });
  w.done = Promise.all([w.about, w.backDone, w.logoDone]).then(([d, b, l]) => { // something didn't come: asked for again next time
    if ((!d || (d.backdrop && !b) || (d.logo && !l)) && wides.get(k) === w) wides.delete(k);
  });
  wides.set(k, w);
  if (wides.size > WIDE_MAX) wides.delete(wides.keys().next().value);
  return w;
}
/** Tests. */
export function _resetWides() { wides.clear(); }

/** The fade css/ui.css gives .shown, for one that's shown as it's put in. */
function fadeIn(el, ms) { if (canAnimate(el)) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms, easing: 'ease' }); }

/** Back to a plain poster: nothing of the widened card left on it. */
export function undress(card) {
  drop(card);
  card.classList.remove('peek', 'peek-out', 'peek-playing');
  const art = card.querySelector('.art');
  if (art) art.classList.remove('has-wide', 'crisp');
  for (const el of card.querySelectorAll('.peek-back, .peek-logo, .edge')) el.remove();
}

/**
 * @param o.near    (card) => the cards the arrows lead to from it, likeliest first
 * @param o.itemOf  (card) => the item behind a Home card, or null
 * @param o.widen   (card, change) => runs change (the card widens), gliding the cards beside it along
 * @param o.folds   the caller glides a card that's left back to its own width (.peek-out) and undresses it then
 * @param o.revealInfo  the details under the row turned out taller than the room kept for them
 * @param o.resized  (row) => the details under this row have come, gone or changed
 */
export function createHomePeek(o) {
  let card = null; let widenTimer = null; let playTimer = null; let aheadTimer = null; let preview = null; let seq = 0;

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

  // One preview for the whole of Home: moving off a card hides its video at once and closes the
  // player a moment later (or just before the next card plays), so the move itself never waits on it.
  function getPreview() {
    if (!preview) {
      preview = createPreview({
        box: {
          getBoundingClientRect: () => (box ? box.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 }),
          get el() { return box; },
        },
        logo: { style: {} }, // the pictures over it fade by themselves (.pv-through)
        radius: 'css', // the card's own rounded corners
        holes: () => [document.getElementById('backdrop')],
        enabled: () => store.homePreviews() !== 0,
        muted: () => store.homePreviews() !== 2,
        // finished, or the stream dropped: back to the picture, still on this card
        over: () => { if (card) card.classList.remove('peek-playing'); },
      });
    }
    return preview;
  }
  let box = null;

  /** @param now  close the player straight away (leaving Home, the app hidden) */
  function leave(now = false, fold = false) {
    seq++;
    clearTimeout(widenTimer); widenTimer = null;
    clearTimeout(playTimer); playTimer = null;
    clearTimeout(aheadTimer); aheadTimer = null;
    if (preview) { preview.stop(!now); if (now) preview = null; }
    box = null;
    if (card && fold && card.classList.contains('peek') && card.classList.contains('poster')) {
      card.classList.remove('peek', 'peek-playing');
      card.classList.add('peek-out');
      const art = card.querySelector('.art');
      if (art) art.classList.remove('has-wide', 'crisp');
      for (const el of card.querySelectorAll('.peek-logo, .edge')) el.remove();
      for (const el of card.querySelectorAll('.peek-back')) el.classList.remove('shown'); // the poster again, as it closes
    } else if (card) undress(card);
    card = null;
  }

  /**
   * Room for the details as soon as you land on a card, so one scroll shows everything (they
   * arrive a moment later). The last card's stay until then.
   */
  function makeRoom(c) {
    const box = infoOf(c);
    if (!box || !box.hidden) return;
    box.replaceChildren();
    box.classList.add('room');
    box.hidden = false;
    shownInfo = box;
    resized(box);
  }
  const resized = (box) => { if (o.resized) o.resized(box.closest('.home-row')); };
  /** The details under a row go. */
  function hideInfo(box) { box.hidden = true; resized(box); }

  let shownInfo = null;
  const infoOf = (el) => (el && el.closest ? el.closest('.home-row')?.querySelector('.row-info') || null : null);

  /** Under the row, like Netflix: "Series · Thriller · 2026 · 2 Seasons (15)" and the summary. */
  function showInfo(c, d, series, it, later) {
    const box = infoOf(c);
    if (!box) return;
    box.replaceChildren();
    const meta = document.createElement('div'); meta.className = 'ri-meta';
    const line = document.createElement('span'); line.textContent = tmdb.detailsLine(d, series);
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
    if (shownInfo && shownInfo !== box) hideInfo(shownInfo);
    shownInfo = box;
    box.classList.remove('room');
    box.hidden = false;
    resized(box);
    if (later && o.revealInfo) o.revealInfo(box); // only moves if they turned out taller than the room kept for them
  }

  /** @param later  one of a run of quick presses: widen when they stop */
  function focus(el, later = false) {
    if (el === card) return;
    // the details under a row stay while you move along it (the next card's replace them)
    if (shownInfo && infoOf(el) !== shownInfo) { hideInfo(shownInfo); shownInfo = null; }
    leave(false, !!o.folds);
    if (store.homePreviews() === 0) return;
    const it = peekable(el);
    const my = seq;
    if (!it) { aheadTimer = setTimeout(() => lookAhead(el, my), AHEAD_AFTER_MS); return; } // a channel, or the top bar
    card = el;
    const widen = () => {
      widenTimer = null;
      if (my !== seq || card !== document.activeElement) return;
      const change = () => { card.classList.remove('peek-out'); card.classList.add('peek'); dress(card, it, my); };
      if (later && o.widen) o.widen(card, change); else change();
      playTimer = setTimeout(async () => {
        playTimer = null;
        if (my !== seq) return;
        const w = await what(it);
        if (!w || my !== seq || !card || card !== document.activeElement) return;
        box = card.querySelector('.art');
        const p = getPreview();
        card.classList.add('peek-playing');
        p.start(w.item, w.from);
      }, PLAY_AFTER_MS);
    };
    makeRoom(card);
    if (later) widenTimer = setTimeout(widen, WIDEN_AFTER_MS); else widen();
  }

  /**
   * The widened card's picture: TMDB's wide backdrop and the title's logo, over the card's own, which
   * fills it until they've faded in. Got ready ahead, they and the details are in from the first frame.
   */
  async function dress(c, it, my) {
    const art = c.querySelector('.art');
    if (!art) return;
    const w = wideOf(it); const fresh = w.back.parentNode !== art;
    if (fresh) { // (it may still be there, if you've come straight back)
      for (const el of art.querySelectorAll('.peek-back')) el.remove();
      w.back.classList.remove('shown');
      const first = art.querySelector('img');
      if (first && first.nextSibling) art.insertBefore(w.back, first.nextSibling); else art.appendChild(w.back);
    }
    w.layer.classList.remove('shown');
    art.appendChild(w.layer);
    const showBack = () => { w.back.classList.add('shown'); art.classList.add('has-wide'); };
    const showLogo = () => w.layer.classList.add('shown');
    if (w.backOk) { // here already: it fades in from the first frame
      showBack();
      if (fresh) fadeIn(w.back, 240);
    } else w.backDone.then((ok) => { if (ok && my === seq) showBack(); });
    if (w.logoOk) { showLogo(); fadeIn(w.layer, 260); } else w.logoDone.then((ok) => { if (ok && my === seq) showLogo(); });
    aheadTimer = setTimeout(() => lookAhead(c, my), AHEAD_AFTER_MS);
    if (w.known) { details(c, w.info, it, false); return; } // laid out with the row, not half way through its move
    const settled = new Promise((r) => { setTimeout(r, DRESS_AFTER_MS); });
    const d = await w.about;
    await settled;
    if (my === seq) details(c, d, it, true);
  }

  function details(c, d, it, later) {
    if (d) { showInfo(c, d, it.type !== MOVIE, it, later); return; }
    const row = infoOf(c); // none: not the last one's
    if (row) { row.replaceChildren(); hideInfo(row); if (shownInfo === row) shownInfo = null; }
  }

  /** You've stopped here: get the pictures of the cards you could go to. Moving on ends it. */
  function lookAhead(c, my) {
    aheadTimer = null;
    if (my !== seq || !o.near) return;
    const list = o.near(c).map(peekable).filter(Boolean);
    const next = async () => {
      while (my === seq && list.length) await wideOf(list.shift(), true).done;
    };
    for (let i = 0; i < AHEAD_AT_ONCE; i++) next();
  }

  return {
    focus,
    leave: () => leave(false),
    release: () => leave(true),
    get card() { return card; },
    get playing() { return !!preview && preview.playing; },
  };
}
