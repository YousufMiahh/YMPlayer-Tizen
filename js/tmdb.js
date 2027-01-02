// Tmdb.java: The Movie Database (themoviedb.org). Finds a film's or series' TMDB id from its
// name, and fetches "people who liked this also liked" recommendations. Used for Skip Intro (the
// intro database is keyed by TMDB id) and for "Because you watched…" on Home.
// The key is the one the Android app ships with.
import * as api from './api.js';

const KEY = 'ec34788e4bc515bbf0c395f7f3441b78';
export const BASE = 'https://api.themoviedb.org/3';
export const TIMEOUT_MS = 15000;
export const MOVIE = 'movie';
export const TV = 'tv';

const YEAR = /[([]((?:19|20)\d{2})[)\]]|\S\s+((?:19|20)\d{2})\s*$/;
const CACHE_PREFIX = 'tmdb_';
const WEEK = 7 * 86400000;

let fetcher = (url, init) => globalThis.fetch(url, init);
/** Tests: swap the network. */
export function setFetch(fn) { fetcher = fn || ((url, init) => globalThis.fetch(url, init)); }

/** Set when a lookup failed because TMDB couldn't be reached (not "not found"). Recs resets it. */
export const state = { failed: false };

/** GET a JSON document, giving up after TIMEOUT_MS (AbortController: Chromium 94 has no AbortSignal.timeout). */
export async function getJson(url, ms = TIMEOUT_MS) {
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  let timer = null;
  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => { reject(new Error('timeout')); if (ctl) { try { ctl.abort(); } catch { /* done */ } } }, ms);
  });
  expired.catch(() => {});
  try {
    const res = await Promise.race([fetcher(url, ctl ? { signal: ctl.signal } : undefined), expired]);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await Promise.race([res.json(), expired]);
  } finally {
    clearTimeout(timer);
  }
}

// Look-ups made ahead of time (the cards next to the one you're on) go a couple at a time, the last asked
// for first; what's wanted now never waits behind them. A job is one look-up: { ahead } until it's wanted.
export const AHEAD_AT_ONCE = 2;
const WANTED = { ahead: false };
let out = 0; const queue = [];
function letIn() { while (out < AHEAD_AT_ONCE && queue.length) { out++; queue.pop().go(true); } }
/** Someone's on that card now: whatever it was waiting for starts at once. */
function promote(job) {
  job.ahead = false;
  for (let i = queue.length - 1; i >= 0; i--) if (queue[i].job === job) queue.splice(i, 1)[0].go(false);
}
async function lane(job, ask) {
  if (!job.ahead) return ask();
  const counted = await new Promise((go) => { queue.push({ job, go }); letIn(); });
  try { return await ask(); } finally { if (counted) { out--; letIn(); } }
}

const get = (path, job = WANTED) => lane(job, () => getJson(`${BASE}${path}${path.includes('?') ? '&' : '?'}api_key=${KEY}&language=en-GB`));

const IMDB = new Map();
/** A series' IMDb id ("tt0903747") from its TMDB id, for the skip-intro databases that use it; null if none. */
export async function imdbId(tvId) {
  if (IMDB.has(String(tvId))) return IMDB.get(String(tvId));
  let id = null;
  try {
    const v = String((await get(`/tv/${encodeURIComponent(tvId)}/external_ids`)).imdb_id || '');
    if (v.startsWith('tt')) id = v;
  } catch { return null; } // not kept: asked again next time
  IMDB.set(String(tvId), id);
  return id;
}
/** Tests. */
export function _resetImdb() { IMDB.clear(); }

/**
 * "EN - Breaking Bad (2008) [4K]" → ["Breaking Bad", "2008", …]. Only a provider's tag is taken
 * off the front ("EN - ", "UK: ", "NF | "), never part of a real title ("CSI: Miami",
 * "24: Legacy", "Thor: Ragnarok"), and a title that is a year ("1917") stays.
 * [2] is the name with an unbracketed trailing number kept ("Blade Runner 2049").
 */
export function cleanName(raw) {
  let n = raw == null ? '' : String(raw).trim();
  n = n.replace(/^[^|]{1,8}\|\s*/, '');                                                     // "NF | ", "EN| "
  const tagged = n;
  n = n.replace(/^(?:(?:4K|8K|UHD|FHD|HD|SD)[- ][A-Z0-9+&]{1,8}|[A-Z0-9]{1,8}\+|TOP|OSN|AMZN|VIP)\s+-\s+/, ''); // "4K-OSN+ - ", "D+ - ", "TOP - "
  if (n === tagged) n = n.replace(/^(?:[A-Z]{2}|(?:ENG|AMZ|DSNP|ATVP|VOD|MULTI|4K|UHD|FHD|HD|eng|amz|dsnp|atvp|vod|multi|4k|uhd|fhd|hd))\s*[:-]\s+/, ''); // "EN - ", "UK: "
  let year = null;
  const m = YEAR.exec(n);
  if (m) year = m[1] != null ? m[1] : m[2];
  n = n.replace(/\(.*?\)|\[.*?\]/g, ' ');                                                    // "(2008)", "[Multi-Sub]"
  n = n.replace(/\s+[-:]?\s*S\d{1,2}\s*E\d{1,3}\b.*$/i, '');                                 // " - S01E01 …"
  n = n.replace(/\s+(?:4K|UHD|FHD|HD|SD|MULTI|SUB|DUB|HEVC|H265)\b.*$/, '');                 // " 4K", " MULTI SUB"
  n = n.replace(/\s+/g, ' ').trim();
  const withNumber = n;
  if (year !== null) n = n.replace(new RegExp(`\\s*${year}\\s*$`), '').trim();
  if (n === '') { n = withNumber === '' ? (raw == null ? '' : String(raw).trim()) : withNumber; year = null; }
  return [n, year, withNumber];
}

const ls = () => globalThis.localStorage;

/**
 * TMDB id for a film or series. Uses the provider's id when it gives one; otherwise looks the
 * name up (remembered, so each title is only searched once). Null if it can't be found.
 */
export async function findId(kind, name, known, job = WANTED) {
  if (known != null && /^\d+$/.test(String(known)) && String(known) !== '0') return String(known);
  const cn = cleanName(name);
  if (cn[0] === '') return null;
  const ck = `${CACHE_PREFIX}${kind}:${cn[0].toLowerCase()}:${cn[1] === null ? '' : cn[1]}`;
  const hit = ls().getItem(ck);
  if (hit !== null && /^\d+$/.test(hit)) return hit;
  if (hit !== null && hit[0] === '-' && Date.now() - Number(hit.slice(1)) < WEEK) return null; // not there: asked again next week
  let id = null;
  try {
    const search = async (q, year) => {
      let path = `/search/${kind}?query=${encodeURIComponent(q)}`;
      if (year) path += `${kind === TV ? '&first_air_date_year=' : '&year='}${year}`;
      const r = (await get(path, job)).results;
      return Array.isArray(r) ? r : [];
    };
    let r = await search(cn[0], cn[1]);
    if (!r.length && cn[1] !== null && cn[2] !== cn[0]) r = await search(cn[2], null); // the number is part of the title
    if (!r.length && cn[1] !== null) r = await search(cn[0], null);                    // wrong year in the name: try without
    const bare = cn[0].replace(/^[A-Z0-9+&]{2,8}\s+-\s+/, ''); // a provider's tag we don't know: "XYZ - Name"
    if (!r.length && bare && bare !== cn[0]) r = await search(bare, cn[1]);
    if (r.length && r[0] && r[0].id != null) id = String(r[0].id);
  } catch {
    if (!job.ahead) state.failed = true;
    return null; // offline: try again next time
  }
  try { ls().setItem(ck, id === null ? `-${Date.now()}` : id); } catch { /* storage full: look it up again next time */ }
  return id;
}

/** Titles TMDB recommends for people who liked this one (both the English and original titles). */
export async function recommendations(kind, id) {
  const out = [];
  if (id == null) return out;
  try {
    for (let page = 1; page <= 2; page++) {
      const r = (await get(`/${kind}/${id}/recommendations?page=${page}`)).results;
      if (!Array.isArray(r)) break;
      for (const o of r) {
        const t = (o && o[kind === TV ? 'name' : 'title']) || '';
        const ot = (o && o[kind === TV ? 'original_name' : 'original_title']) || '';
        if (t) out.push(t);
        if (ot && ot !== t) out.push(ot);
      }
    }
  } catch {
    if (!out.length) state.failed = true;
  }
  return out;
}

/** The title's poster (or wide picture), for when the provider's own won't load; null if there's none. */
export async function picture(kind, id, wide) {
  if (id == null || id === '') return null;
  const ck = `${CACHE_PREFIX}pic:${kind}:${id}`;
  let v = ls().getItem(ck);
  if (v === null) {
    let r;
    try { r = await get(`/${kind}/${encodeURIComponent(id)}`); } catch { return null; } // try again next time
    v = `${r.poster_path || ''}|${r.backdrop_path || ''}`;
    try { ls().setItem(ck, v); } catch { /* storage full */ }
  }
  const [poster, back] = v.split('|');
  if (back && (wide || !poster)) return `https://image.tmdb.org/t/p/w780${back}`;
  return poster ? `https://image.tmdb.org/t/p/w342${poster}` : null;
}

/**
 * The title's logo (the transparent artwork Netflix and Apple TV show instead of the name), as an
 * image URL, or null. English first, then one with no words; remembered per title.
 */
export async function logo(kind, id) { return (await art(kind, id)).logo; }

/** {logo, backdrop}: from details() (one request for everything). */
export async function art(kind, id) {
  const d = await details(kind, id);
  return d ? { logo: d.logo, backdrop: d.backdrop } : { logo: null, backdrop: null };
}

/**
 * A season from TMDB: {overview, episodes: {5: {name, overview, still}}}. No episodes if TMDB
 * hasn't got it; null if it can't be reached. Kept for three days.
 */
export async function season(id, n) {
  if (id == null || id === '' || !(n >= 0)) return { overview: '', episodes: {} };
  const ck = `${CACHE_PREFIX}season:${id}:${n}`;
  try { const w = JSON.parse(ls().getItem(ck)); if (w && Date.now() - w.at < 3 * 86400000) return w.d; } catch { /* not saved */ }
  let r;
  try { r = await get(`/tv/${encodeURIComponent(id)}/season/${n}`); } catch (e) {
    if (!/HTTP 404/.test(e && e.message)) return null;
    r = {}; // no such season there
  }
  const d = { overview: (r.overview || '').trim(), episodes: {} };
  for (const e of Array.isArray(r.episodes) ? r.episodes : []) {
    if (e && e.episode_number > 0) d.episodes[e.episode_number] = { name: (e.name || '').trim(), overview: (e.overview || '').trim(), still: e.still_path ? `https://image.tmdb.org/t/p/w780${e.still_path}` : null };
  }
  try { ls().setItem(ck, JSON.stringify({ at: Date.now(), d })); } catch { /* storage full */ }
  return d;
}

const DETAILS = new Map();

/**
 * What Home shows under a card you're on, Netflix-style: {genres, year, seasons, runtime, cert,
 * overview, logo, backdrop}. One request (with the pictures and the UK age rating), remembered.
 */
export async function details(kind, id, job = WANTED) {
  if (id == null || id === '') return null;
  const ck = `${CACHE_PREFIX}details:${kind}:${id}`;
  if (DETAILS.has(ck)) return DETAILS.get(ck);
  let o = null;
  try { const w = JSON.parse(ls().getItem(ck)); if (w && Date.now() - w.at < WEEK) o = w.d; } catch { /* not saved */ }
  if (!o) {
    const tv = kind === TV;
    let r;
    try {
      r = await get(`/${kind}/${encodeURIComponent(id)}?append_to_response=images,${tv ? 'content_ratings' : 'release_dates'}&include_image_language=en,null`, job);
    } catch { return null; } // offline: try again next time
    o = {
      genres: (r.genres || []).map((g) => g && g.name).filter(Boolean),
      date: r.first_air_date || r.release_date || '',
      seasons: r.number_of_seasons || 0,
      runtime: r.runtime || 0,
      overview: r.overview || '',
      logo: pickLogo(r.images && r.images.logos),
      backdrop: pickBackdrop(r.images && r.images.backdrops),
      cert: ukRating(r, tv),
    };
    try { ls().setItem(ck, JSON.stringify({ at: Date.now(), d: o })); } catch { /* storage full */ }
  }
  const d = {
    genres: o.genres.map((g) => g.replace('Action & Adventure', 'Action').replace('Sci-Fi & Fantasy', 'Sci-Fi')),
    year: o.date && o.date.length >= 4 ? o.date.slice(0, 4) : '',
    seasons: o.seasons, overview: o.overview || '', logo: o.logo || null, backdrop: o.backdrop || null, cert: o.cert || '',
    runtime: o.runtime > 0 ? (o.runtime >= 60 ? `${Math.floor(o.runtime / 60)}h ${o.runtime % 60}m` : `${o.runtime}m`) : '',
  };
  DETAILS.set(ck, d);
  return d;
}

/**
 * The details for a card, from TMDB, or from the provider when TMDB doesn't know the title (or has
 * no summary for it). Always something: at the least "Film · 2022".
 */
const ABOUT = new Map(); const asking = new Map(); // what's known, and what's being looked up, by card
const cardKey = (it) => `${it.type === 'movie' ? 'm' : 's'}|${it.type === 'episode' ? it.parentId : it.id}|${(it.type === 'episode' && it.parentName) || it.name}|${it.tmdb || ''}`;

/** The same, if it's already known: no waiting. Null otherwise. */
export const aboutNow = (it) => ABOUT.get(cardKey(it)) || null;

/** Known from last time (js/saved-home.js). */
export function tell(it, d) { const k = cardKey(it); if (!ABOUT.has(k)) ABOUT.set(k, d); }

/** @param o.ahead  for a card you might go to next: waits its turn (see lane). Asking again without it puts it first. */
export function about(it, o = {}) {
  const k = cardKey(it);
  if (ABOUT.has(k)) return Promise.resolve(ABOUT.get(k));
  const now = asking.get(k);
  if (now) { if (!o.ahead && now.job.ahead) promote(now.job); return now.p; }
  const job = { ahead: !!o.ahead };
  const p = lookUp(it, job, (d) => { ABOUT.set(k, d); return d; }).finally(() => { asking.delete(k); });
  asking.set(k, { job, p });
  return p;
}

async function lookUp(it, job, keep) {
  const film = it.type === 'movie'; const ep = it.type === 'episode';
  const kind = film ? MOVIE : TV; const name = ep && it.parentName ? it.parentName : it.name;
  let d = await details(kind, await findId(kind, name, it.tmdb, job), job);
  if (!d && it.tmdb) d = await details(kind, await findId(kind, name, null, job), job); // the provider's id was wrong
  if (d && d.overview) return keep(d);
  const own = ep ? it.parentId : it.id; const ck = `own:${kind}:${own}`;
  if (DETAILS.has(ck)) return keep(DETAILS.get(ck));
  let info = null;
  try {
    const r = await lane(job, () => (film ? api.vodInfo(own) : api.seriesInfo(own)));
    info = r && r.info && typeof r.info === 'object' && !Array.isArray(r.info) ? r.info : null;
    if (!d && info) d = await details(kind, text(info.tmdb_id) || text(info.tmdb), job);
  } catch { /* the provider can't be reached: what the name says */ }
  const o = { genres: [], year: '', seasons: 0, overview: '', logo: null, backdrop: null, cert: '', runtime: '', ...(d || {}) };
  if (!o.year) o.year = cleanName(name)[1] || '';
  if (info) {
    if (!o.overview) o.overview = text(info.plot) || text(info.description);
    const date = text(info.releasedate) || text(info.releaseDate) || text(info.release_date);
    if (!o.year && /^(?:19|20)\d{2}/.test(date)) o.year = date.slice(0, 4);
    const genre = text(info.genre).split(/[,/|]/)[0].trim();
    if (!o.genres.length && genre) o.genres = [genre];
    const mins = Math.floor((Number(info.duration_secs) || 0) / 60);
    if (film && !o.runtime && mins > 0) o.runtime = mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`;
    DETAILS.set(ck, o); keep(o);
  }
  return o;
}
const text = (v) => { const s = v == null || typeof v === 'object' ? '' : String(v).trim(); return s === 'null' || s === '0' ? '' : s; };

/** "Series · Thriller · 2026 · 2 Seasons" (the age rating is drawn separately). */
export function detailsLine(d, series) {
  const p = [series ? 'Series' : 'Film'];
  if (d.genres[0]) p.push(d.genres[0]);
  if (d.year) p.push(d.year);
  if (series && d.seasons > 0) p.push(`${d.seasons} ${d.seasons === 1 ? 'Season' : 'Seasons'}`);
  if (!series && d.runtime) p.push(d.runtime);
  return p.join('  ·  ');
}

/** The UK (BBFC) rating: "U", "PG", "12", "12A", "15", "18", or "". */
export function ukRating(r, tv) {
  try {
    if (tv) {
      const x = (r.content_ratings.results || []).find((e) => e.iso_3166_1 === 'GB');
      return x ? x.rating || '' : '';
    }
    const x = (r.release_dates.results || []).find((e) => e.iso_3166_1 === 'GB');
    const c = x && (x.release_dates || []).find((e) => e.certification);
    return c ? c.certification : '';
  } catch { return ''; }
}

/** Tests. */
export function _resetDetails() { DETAILS.clear(); ABOUT.clear(); asking.clear(); }

/** A backdrop without words first (the logo goes on top), then an English one; most liked. */
export function pickBackdrop(list) {
  if (!Array.isArray(list) || !list.length) return null;
  const rank = (b) => (b.iso_639_1 == null || b.iso_639_1 === '' ? 0 : b.iso_639_1 === 'en' ? 1 : 9);
  const best = list.filter((b) => b && b.file_path && rank(b) < 9)
    .sort((a, b) => rank(a) - rank(b) || (b.vote_average || 0) - (a.vote_average || 0))[0];
  return best ? `https://image.tmdb.org/t/p/w780${best.file_path}` : null;
}

/** Best logo from TMDB's list: English (most liked) before language-free; PNG (SVGs are asked for as PNG). */
export function pickLogo(logos) {
  if (!Array.isArray(logos) || !logos.length) return null;
  const rank = (l) => (l.iso_639_1 === 'en' ? 0 : l.iso_639_1 == null || l.iso_639_1 === '' ? 1 : 9);
  const best = logos.filter((l) => l && l.file_path && rank(l) < 9)
    .sort((a, b) => rank(a) - rank(b) || (b.vote_average || 0) - (a.vote_average || 0))[0];
  if (!best) return null;
  return `https://image.tmdb.org/t/p/w500${String(best.file_path).replace(/\.svg$/i, '.png')}`;
}
