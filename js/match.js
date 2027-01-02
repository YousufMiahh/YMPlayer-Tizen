// Text helpers from Item.java (squash / fold / compact / words) and the search ranking from
// Match.java. Top 10 matching (js/top10.js) uses squash/compact; Search can use rank().

import { breathe } from './quiet.js';

const LETTER_OR_DIGIT = /[\p{L}\p{Nd}]/u;
const MARK = /\p{Mn}/u;
const SPLIT = /[^\p{L}\p{N}]+/u;

/**
 * Item.squash: lower-case, drop accents and keep only letters and digits.
 * Plain loop on the ASCII path so tens of thousands of titles stay quick.
 */
export function squash(s) {
  s = s == null ? '' : String(s);
  let ascii = true;
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 127) { ascii = false; break; }
  let out = '';
  if (ascii) {
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c >= 48 && c <= 57) out += s[i];
      else if (c >= 97 && c <= 122) out += s[i];
      else if (c >= 65 && c <= 90) out += String.fromCharCode(c + 32);
    }
    return out;
  }
  for (const ch of s.normalize('NFKD')) if (LETTER_OR_DIGIT.test(ch)) out += ch.toLowerCase();
  return out;
}

/** Item.fold: lower-case and strip accents (é -> e); keeps spaces and punctuation. */
export function fold(s) {
  const n = String(s == null ? '' : s).toLowerCase().normalize('NFKD');
  let out = '';
  for (const ch of n) if (!MARK.test(ch)) out += ch;
  return out;
}

// Per-item caches (Item.compact / Item.words are computed once per Item on Android).
const COMPACT = new WeakMap();
const WORDS = new WeakMap();

/** Item.compact: the squashed name, computed once. */
export function compact(it) {
  let c = COMPACT.get(it);
  if (c === undefined) { c = squash(it.name || ''); COMPACT.set(it, c); }
  return c;
}

/** A name's words, folded and squashed. A plain loop while it's only plain letters. */
function split(s) {
  const out = []; let from = -1;
  for (let i = 0; i <= s.length; i++) {
    const c = i < s.length ? s.charCodeAt(i) : 32;
    if (c > 127) return fold(s).split(SPLIT).map(squash).filter(Boolean);
    if ((c >= 48 && c <= 57) || (c >= 97 && c <= 122) || (c >= 65 && c <= 90)) { if (from < 0) from = i; }
    else if (from >= 0) { out.push(s.slice(from, i).toLowerCase()); from = -1; }
  }
  return out;
}

/** Item.words: "UK: Premier Sports 1" -> [uk, premier, sports, 1]. */
export function words(it) {
  let w = WORDS.get(it);
  if (!w) {
    w = split(it.name || '');
    WORDS.set(it, w);
  }
  return w;
}

/** Match.Query: a search, prepared once. */
export function query(text) {
  const w = split(text == null ? '' : String(text));
  return { words: w, whole: w.join(''), usable: w.join('').length >= 2 };
}

const TAGS = new Set(['uk', 'us', 'usa', 'ca', 'au', 'ie', 'en', 'fr', 'de', 'es', 'it', 'nl', 'pl', 'pt',
  'tr', 'ar', 'in', '4k', '8k', 'hd', 'fhd', 'uhd', 'sd', 'vip', 'eu', 'nz', 'za', 'multi', 'sub', 'dub']);

/** Leading provider tags ("UK", "4K", "EN"…): short tokens before the real name, max 2. */
export function tagLength(t) {
  let i = 0;
  while (i < t.length - 1 && i < 2 && t[i].length <= 3 && TAGS.has(t[i])) i++;
  return i;
}

function phraseAt(c, t, from, q) {
  outer:
  for (let i = from; i + q.length <= t.length; i++) {
    for (let k = 0; k < q.length; k++) {
      const last = k === q.length - 1;
      if (last ? !t[i + k].startsWith(q[k]) : t[i + k] !== q[k]) continue outer;
    }
    return i - from;
  }
  if (q.length === 1) { // "spiderman" typed as one word for "Spider-Man"
    let at = 0;
    for (let i = 0; i < t.length; i++) {
      if (i >= from && c.startsWith(q[0], at)) return i - from;
      at += t[i].length;
    }
  }
  return -1;
}

function allWordStarts(t, q) {
  return q.every((w) => t.some((x) => x.startsWith(w)));
}

/** Match.score: 0 for no match, higher is better. */
export function score(it, q) {
  if (!q.usable) return 0;
  const c = compact(it);
  for (const w of q.words) if (!c.includes(w)) return 0;
  const t = words(it);
  const start = tagLength(t);
  let tag = 0; // c is the words joined up; the name proper starts at `tag`
  for (let i = 0; i < start; i++) tag += t[i].length;
  const core = c.startsWith(q.whole, tag); const full = c.startsWith(q.whole);
  if ((core && c.length - tag === q.whole.length) || (full && c.length === q.whole.length)) return 1000;
  if (core || full) return 900;
  let phrase = phraseAt(c, t, start, q.words);
  if (phrase < 0 && start > 0) phrase = phraseAt(c, t, 0, q.words);
  if (phrase >= 0) return 800 - Math.min(phrase, 50);
  if (allWordStarts(t, q.words)) return 600;
  if (c.includes(q.whole)) return 400;
  return 200;
}

const byBest = (a, b) => (b.s - a.s) || (a.n - b.n) || (a.i - b.i);
/**
 * The best `max` of everything offered, best first. Two letters can match half the library, and putting
 * all that in order took longer than finding it: only what could still be shown is kept.
 */
function podium(max) {
  let hits = []; let last = null; const most = Math.max(4 * max, 200);
  const trim = () => { hits.sort(byBest); if (hits.length > max) hits = hits.slice(0, max); };
  return {
    offer(it, i, s) {
      const h = { it, s, i, n: compact(it).length };
      if (last && byBest(last, h) < 0) return;
      hits.push(h);
      if (hits.length >= most) { trim(); last = hits[max - 1] || last; }
    },
    get list() { trim(); return hits.map((h) => h.it); },
  };
}

/** Match.rank: best score first, then shorter names, otherwise the provider's order. */
export function rank(all, text, max) {
  const q = query(text);
  if (!q.usable || !all) return [];
  const best = podium(max);
  all.forEach((it, i) => { const s = score(it, q); if (s > 0) best.offer(it, i, s); });
  return best.list;
}

/** The remote gets a turn this often (ms) while a search goes through everything. */
export const RANK_MS = 4;

/** Whether everything `next` finds was also found by `before` ("doct" after "doc", "doctor s" after "doctor"). */
export function narrows(before, next) {
  const a = query(before); const b = query(next);
  return a.usable && a.words.every((w) => b.words.some((x) => x.includes(w)));
}

/** Gets every name ready to be searched, in idle moments. */
export async function warm(all, stop = () => false) {
  for (let i = 0; all && i < all.length;) {
    const t = Date.now();
    while (i < all.length && Date.now() - t < 4) for (let n = 0; n < 50 && i < all.length; n++) compact(all[i++]);
    await new Promise((r) => { setTimeout(r, 8); });
    if (stop()) return;
  }
}

/**
 * rank() in slices, yielding between them (as top10.matchAsync does), so the first search over a
 * library of tens of thousands (every name is squashed and split on first use) never holds up
 * the remote. Same hits in the same order as rank().
 * @param o.slice     items per slice (otherwise by the clock)
 * @param o.cancelled () => bool, checked between slices: a newer search has replaced this one
 * @param o.keep      an array to fill with everything that matched, in the list's own order: what
 *                    you type next can only be in there (see narrows)
 * @returns the hits, or null when cancelled
 */
export async function rankAsync(all, text, max, o = {}) {
  const q = query(text);
  if (!q.usable || !all) return [];
  const best = podium(max); const clock = () => (globalThis.performance || Date).now();
  if (!o.slice && all.length > 2000) { await breathe(); if (o.cancelled && o.cancelled()) return null; } // (the three sections start together)
  let since = clock();
  for (let i = 0; i < all.length; i++) {
    const s = score(all[i], q);
    if (s > 0) { best.offer(all[i], i, s); if (o.keep) o.keep.push(all[i]); }
    if ((o.slice ? (i + 1) % o.slice === 0 : i % 32 === 0 && clock() - since > RANK_MS) && i + 1 < all.length) {
      await breathe();
      if (o.cancelled && o.cancelled()) return null;
      since = clock();
    }
  }
  return best.list;
}
