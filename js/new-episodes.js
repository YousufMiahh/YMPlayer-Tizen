// "New Episode" (NewEpisodes.java): the series you watch or have as a favourite are looked at now
// and then, and an episode that wasn't there last time puts a badge on the series. If you'd seen
// everything before it, it goes into Continue Watching too. The badge goes once you've started it,
// or after two weeks.
//
// Kept on this TV, per series: b = the last episode known before (its place, see rank), t = the
// last one there now, n = the new ones' ids, f = when they were found, m = the provider's "last
// modified" and c = when it was looked at.
import * as store from './store.js';
import * as api from './api.js';
import * as repo from './repo.js';
import { SERIES, EPISODE } from './item.js';
import { followingEpisodes } from './detail.js';
import { work, still } from './quiet.js';

const DAY = 86400; // seconds
export const KEEP = 14 * DAY;
export const MOST = 40;
export const EVERY_MS = 3 * 3600000;
let gapMs = 250;
let lastRun = 0; let lastNs = null;
/** Tests. */
export function _reset(gap = 0) { lastRun = 0; lastNs = null; gapMs = gap; }

const nowS = () => Math.floor(Date.now() / 1000);
const unseen = (id) => { const x = { type: EPISODE, id: String(id) }; return !store.isWatched(x) && store.position(x) === 0; };
const fresh = (r, now = nowS()) => (r && now - (r.f || 0) <= KEEP && r.n || []);

/** Series ids with a new episode you haven't started (read once for a screenful of cards). */
export function seriesWithNew() {
  const out = new Set(); const now = nowS(); const not = store.unstarted();
  for (const [id, r] of Object.entries(store.newEpisodes())) if (fresh(r, now).some((e) => not(`${EPISODE}:${e}`))) out.add(id);
  return out;
}
const seriesOf = (it) => (it && it.type === SERIES ? it.id : it && it.type === EPISODE ? it.parentId : null);
/** True if this series (or this episode's series) has one. */
export function has(it, set = seriesWithNew()) { const s = seriesOf(it); return s != null && set.has(String(s)); }
/** True if it's this very episode that's new. */
export function is(ep) {
  if (!ep || ep.type !== EPISODE || ep.parentId == null) return false;
  return fresh(store.newEpisodes()[ep.parentId]).map(String).includes(String(ep.id)) && unseen(ep.id);
}

/** Where an episode comes in its series. */
export const rank = (ep) => Math.max(0, ep.season || 0) * 100000 + (Number.parseInt(ep.num, 10) || 0);

/**
 * What to remember about a series after looking at it (eps in order, specials left out).
 * @param was  what was remembered before; none the first time, when everything there counts as
 *             known, except episodes that came out by themselves in the last week
 */
export function look(was, eps, modified, now = nowS()) {
  let top = rank(eps[eps.length - 1]); let b; let f;
  if (!was) {
    const at = (i) => Number(eps[i].added) || 0;
    let i = eps.length;
    while (i > 0 && at(i - 1) > now - 7 * DAY) i--;
    const apart = i > 0 && i < eps.length && at(i - 1) > 0 && at(i) - at(i - 1) > DAY / 2;
    b = apart ? rank(eps[i - 1]) : top;
    f = apart ? now : 0;
  } else {
    const more = top > was.t;
    b = more && now - (was.f || 0) > KEEP ? was.t : was.b; // the last new ones have had their time
    f = more ? now : was.f || 0;
    top = Math.max(top, was.t); // one that went missing for a day isn't new when it's back
  }
  return { b, t: top, f, m: modified, c: now, n: eps.filter((e) => rank(e) > b).slice(0, 30).map((e) => String(e.id)) };
}

/** The first new one, if you'd watched the one before it and have nothing of this series on the go. */
function upNext(eps, ids) {
  if (store.continueWatching().some((c) => String(c.parentId) === String(eps[0].parentId))) return null;
  const i = eps.findIndex((e) => String(e.id) === ids[0]);
  return i > 0 && store.isWatched(eps[i - 1]) && unseen(eps[i].id) ? eps[i] : null;
}

/**
 * Looks at the series you follow: ones the provider has changed since last time, and any not
 * looked at for a day. At most every three hours, one at a time.
 * @returns true if a badge or Continue Watching changed
 */
export async function check() {
  const ns = store.accountNs(); const t = Date.now();
  if (ns === lastNs && t - lastRun < EVERY_MS) return false;
  lastRun = t; lastNs = ns;
  const follow = new Map();
  for (const s of [...store.continueSeries(), ...store.favs(SERIES)]) if (!follow.has(String(s.id))) follow.set(String(s.id), s);
  if (!follow.size) return false;
  const w = work(); await still();
  const modified = new Map();
  try {
    let all = repo.cached(SERIES);
    if (!all && repo.hasLibrary()) all = await repo.streams(SERIES);
    for (const s of all || []) {
      if (follow.has(String(s.id))) modified.set(String(s.id), Number(s.added) || 0);
      if (w.over()) await w.next();
    }
  } catch { /* without it, once a day */ }
  const seen = { ...store.newEpisodes() }; const next = [];
  let any = false; let asked = 0;
  for (const [id, s] of follow) {
    if (asked >= MOST || store.accountNs() !== ns) break;
    const was = seen[id]; const now = nowS(); const m = modified.get(id) || 0;
    if (was && now - was.c < DAY && was.m === m) continue;
    asked++;
    try {
      await w.next();
      const eps = followingEpisodes(await api.seriesInfo(id), { type: EPISODE, id: '', parentId: id, parentName: s.name, parentIcon: s.icon, tmdb: s.tmdb, season: 1 });
      if (!eps || !eps.length) continue;
      const r = look(was, eps, m, now);
      seen[id] = r;
      if (r.f === now) {
        any = true;
        const nx = upNext(eps, r.n);
        if (nx) next.push(nx);
      }
      await new Promise((ok) => { setTimeout(ok, gapMs); });
    } catch { /* can't be reached just now: next time */ }
  }
  if (!asked || store.accountNs() !== ns) return false; // switched account meanwhile
  for (const id of Object.keys(seen)) if (!follow.has(id)) delete seen[id];
  store.setNewEpisodes(seen);
  for (const nx of next.reverse()) store.markUpNext(nx); // the one watched last ends up first
  return any;
}
