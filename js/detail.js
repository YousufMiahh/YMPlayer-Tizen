// The data side of the movie and series pages (MovieActivity.java, SeriesActivity.java):
// get_vod_info / get_series_info parsing, the meta and credits lines, the button labels.
// Pure functions over js/store.js, so the views stay thin and this is tested on its own.
import { episodeTitle, listed } from './episodes.js';
import * as store from './store.js';
import { EPISODE } from './item.js';
import { fmt, joinNonEmpty } from './home-rows.js';
import { youtubeId } from './trailer.js';

/** MovieActivity.str: trimmed text, or def when missing, blank or "null". */
export function str(o, k, def = null) {
  if (!o || o[k] === undefined || o[k] === null) return def;
  if (typeof o[k] === 'object') return def;
  const s = String(o[k]).trim();
  return s === '' || s === 'null' ? def : s;
}

/** XtreamApi.rating: "★ 7.5" (one decimal), or null for nothing / 0 / not a number. */
export function rating(r) {
  if (r === null || r === undefined) return null;
  const s = String(r).trim();
  if (s === '' || s === '0' || s === 'null') return null;
  const d = Number(s);
  if (!Number.isFinite(d) || d <= 0) return null;
  return `★ ${(Math.round(d * 10 + 1e-9) / 10).toFixed(1)}`;
}

/** MovieActivity.shortDuration: "01:45:00" -> "1 hr 45 min", "00:52:00" -> "52 min". */
export function shortDuration(hms) {
  const p = String(hms).split(':');
  const int = /^[+-]?\d+$/;
  if (p.length < 2 || !int.test(p[0]) || !int.test(p[1])) return hms; // Integer.parseInt throws
  const h = Number.parseInt(p[0], 10); const m = Number.parseInt(p[1], 10);
  return h > 0 ? `${h} hr ${m} min` : `${m} min`;
}

const year4 = (y) => (y != null && y.length >= 4 ? y.slice(0, 4) : y);

// ------------------------------------------------------------ movie page

/**
 * MovieActivity.loadInfo, from one get_vod_info answer: what changes on the page.
 * Every field is null when Android would leave that part as it was.
 */
export function movieInfo(r, item) {
  const info = r && typeof r.info === 'object' && r.info && !Array.isArray(r.info) ? r.info : null;
  if (!info) return null;
  const plot = str(info, 'plot', str(info, 'description', null));
  const year = year4(str(info, 'releasedate', str(info, 'release_date', null)));
  let dur = str(info, 'duration', null);
  if (dur !== null && dur.startsWith('0') && dur.length === 8) dur = shortDuration(dur);
  const meta = joinNonEmpty(year, dur, str(info, 'genre', null), rating(str(info, 'rating', null)));
  const director = str(info, 'director', null);
  const cast = str(info, 'cast', str(info, 'actors', null));
  const credits = joinNonEmpty(director === null ? null : `Director: ${director}`, cast === null ? null : `Cast: ${cast}`);
  let backdrop = null;
  if (Array.isArray(info.backdrop_path) && info.backdrop_path.length) {
    const b = info.backdrop_path[0];
    backdrop = b === null || b === undefined ? null : String(b);
  }
  if (!backdrop) backdrop = str(info, 'movie_image', item && item.icon ? item.icon : null);
  const trailer = youtubeId(str(info, 'youtube_trailer', str(info, 'trailer', null)));
  const data = r.movie_data && typeof r.movie_data === 'object' ? r.movie_data : null;
  const ext = data ? str(data, 'container_extension', null) : null;
  const tmdb = str(info, 'tmdb_id', str(info, 'tmdb', null));
  return { plot, meta, credits: credits || '', backdrop, trailer, ext, tmdb };
}

/** The Netflix-style labels on both pages. */
export const RESTART_LABEL = '↻  Play From Beginning';
export const AUDIO_SUBS_LABEL = 'Audio & Subtitles';
export const MORE_LABEL = 'Episodes & More';

/**
 * MovieActivity.buildButtons: [{action, label, hero?, progress?}] in order. Netflix-style: the big
 * stacked ones first (Resume with its progress + Play From Beginning, or Play + Audio & Subtitles),
 * then Trailer, Favourite, Queue, Watched on a line.
 */
export function movieButtons(item, trailer) {
  const pos = store.position(item); const dur = store.duration(item);
  const out = [];
  if (pos > 0) {
    out.push({ action: 'play', label: '▶  Resume', hero: true, progress: dur > 0 ? pos / dur : -1 });
    out.push({ action: 'over', label: RESTART_LABEL, hero: true });
  } else {
    out.push({ action: 'play', label: '▶  Play', hero: true });
    out.push({ action: 'audio', label: AUDIO_SUBS_LABEL, hero: true });
  }
  if (trailer) out.push({ action: 'trailer', label: '▶  Trailer' });
  out.push({ action: 'fav', label: favLabel(item) });
  out.push({ action: 'queue', label: queueLabel(item) });
  out.push({ action: 'watched', label: watchedLabel(item) });
  return out;
}

/** The movie page's Queue and Watched buttons. */
export const queueLabel = (item) => (store.inQueue(item) ? '✓  In Queue' : '＋  Queue');
export const watchedLabel = (item) => (store.isWatched(item) ? '✓  Watched' : '○  Mark Watched');

/** The Favourite button on both pages. */
export const favLabel = (item) => (store.isFav(item) ? '♥  In Favourites' : '♡  Favourite');

// ------------------------------------------------------------ series page

/** SeriesActivity.parse (the info half): plot, meta, backdrop, cover, trailer. */
export function seriesInfo(r, series) {
  const info = r && typeof r.info === 'object' && r.info && !Array.isArray(r.info) ? r.info : null;
  if (!info) return { meta: series.info || '', plot: null, backdrop: null, cover: null, trailer: null, tmdb: null };
  const plot = str(info, 'plot', null);
  const year = year4(str(info, 'releaseDate', str(info, 'releasedate', null)));
  const meta = joinNonEmpty(year, str(info, 'genre', null), rating(str(info, 'rating', null))) || '';
  const bd = Array.isArray(info.backdrop_path) && info.backdrop_path.length ? info.backdrop_path[0] : null;
  const cover = str(info, 'cover', null);
  let backdrop = null;
  if (bd !== null && bd !== undefined && String(bd) !== '') backdrop = String(bd);
  else if (!series.icon) backdrop = cover;
  const trailer = youtubeId(str(info, 'youtube_trailer', str(info, 'trailer', null)));
  return { meta, plot, backdrop, cover, trailer, tmdb: seriesTmdb(r) };
}

/** The series' TMDB id when the provider gives one (for Skip Intro). */
export function seriesTmdb(r) {
  const info = r && typeof r.info === 'object' && r.info && !Array.isArray(r.info) ? r.info : null;
  return info ? str(info, 'tmdb', str(info, 'tmdb_id', null)) : null;
}

const toInt = (v, def) => {
  if (v === null || v === undefined) return def;
  const n = Number(String(v).trim());
  return Number.isFinite(n) ? Math.trunc(n) : def;
};

/**
 * SeriesActivity.parse (the episodes half) + addEpisodes: [{season, episodes}] by season number
 * (TreeMap order, so Specials (0) first), episodes in the provider's order. `episodes` may be an
 * object keyed by season or an array (index + 1); an episode's own `season` field wins.
 */
export function parseSeasons(r, series) {
  const map = new Map();
  const tmdb = seriesTmdb(r) || series.tmdb || null;
  const add = (arr, fallbackSeason) => {
    if (!Array.isArray(arr)) return;
    arr.forEach((e, i) => {
      if (!e || typeof e !== 'object' || Array.isArray(e)) return;
      const season = 'season' in e ? toInt(e.season, fallbackSeason) : fallbackSeason;
      const id = e.id === undefined || e.id === null ? '' : String(e.id);
      if (id === '') return;
      const ep = {
        type: EPISODE, id,
        num: str(e, 'episode_num', String(i + 1)),
        name: episodeTitle(str(e, 'title', null), str(e, 'episode_num', String(i + 1)), series.name),
        ext: str(e, 'container_extension', 'mp4'),
        parentId: String(series.id), parentName: series.name, season,
      };
      if (tmdb) ep.tmdb = tmdb;
      if (series.icon) ep.parentIcon = series.icon;
      if (Number(e.added) > 0) ep.added = Number(e.added);
      const ei = e.info && typeof e.info === 'object' && !Array.isArray(e.info) ? e.info : null;
      if (ei) {
        let d = str(ei, 'duration', null);
        if (d !== null && d.length === 8) d = shortDuration(d);
        if (d !== null) ep.duration = d;
        const p = str(ei, 'plot', null);
        if (p !== null) ep.plot = p;
        const img = str(ei, 'movie_image', null);
        if (img !== null) ep.icon = img;
      }
      if (!map.has(season)) map.set(season, []);
      map.get(season).push(ep);
    });
  };
  const eps = r ? r.episodes : null;
  if (Array.isArray(eps)) {
    eps.forEach((x, i) => {
      if (Array.isArray(x)) add(x, i + 1);
      else if (x && typeof x === 'object') add([x], 0);
    });
  } else if (eps && typeof eps === 'object') {
    for (const k of Object.keys(eps)) add(eps[k], toInt(k, 0));
  }
  return [...map.keys()].sort((a, b) => a - b).map((season) => ({ season, episodes: map.get(season) }));
}

/** The season pill text. */
export const seasonLabel = (n) => (n === 0 ? 'Specials' : `Season ${n}`);

/** SeriesActivity.updatePillLabels: "Season 2  ✓" when it's all watched, "Season 2  3/10" part way through. */
export function seasonPillLabel(s) {
  const base = seasonLabel(s.season);
  const n = store.watchedCount(s.episodes);
  return n === 0 ? base : n === s.episodes.length ? `${base}  ✓` : `${base}  ${n}/${s.episodes.length}`;
}

/**
 * Episodes.following: all the episodes of this episode's series, in order, for the player, so
 * an episode started on its own (Continue Watching, the Queue, the last of a season) still knows
 * what comes next. Specials don't run into the main seasons. Null when there is nothing to go on.
 */
export function followingEpisodes(r, ep) {
  if (!r || ep.parentId == null) return null;
  const series = { id: String(ep.parentId), name: ep.parentName || '' };
  if (ep.parentIcon) series.icon = ep.parentIcon;
  if (ep.tmdb) series.tmdb = ep.tmdb;
  const special = ep.season === 0;
  const out = [];
  for (const s of parseSeasons(r, series)) if ((s.season === 0) === special) out.push(...s.episodes);
  return out;
}

/** SeriesActivity.lastWatched: the newest episode of this series in the watch history. */
export function lastWatched(series) {
  return store.history(false).find((h) => h.type === EPISODE && String(h.parentId) === String(series.id)) || null;
}

export function findEpisode(seasons, id) {
  for (const s of seasons) for (const e of s.episodes) if (e.id === String(id)) return e;
  return null;
}

/** SeriesActivity.shortName: "S2 · E5". */
export function shortName(seasons, ep) {
  const s = seasons.find((x) => x.episodes.includes(ep));
  return s ? `S${s.season} · E${ep.num}` : `E${ep.num}`;
}

/** SeriesActivity.buildButtons' first label: "▶  Play", or "▶  Resume S1 · E3" / "▶  Play S1 · E4". */
export function seriesPlayLabel(seasons, last) {
  if (!last) return '▶  Play';
  const match = findEpisode(seasons, last.id);
  return `▶  ${store.position(last) > 0 ? 'Resume ' : 'Play '}${match ? shortName(seasons, match) : ''}`.trim();
}

/** The episode after this one (into the next season, not Specials), or null. */
export function episodeAfter(seasons, ep) {
  let next = false;
  for (const s of seasons) {
    if (s.season === 0) continue;
    for (const x of s.episodes) {
      if (next) return x;
      if (x === ep) next = true;
    }
  }
  return null;
}

/**
 * The top of the Netflix-style series page: which episode Resume / Play starts (the one you were
 * on, or the next once it's finished), and the buttons:
 *   watching:  ▶  Resume S1: Ep. 3 (progress) | ↻  Play From Beginning | Episodes & More
 *   new:       ▶  Play S1: E1 | Episodes & More | Audio & Subtitles
 */
export function seriesHero(seasons, last) {
  const match = last ? findEpisode(seasons, last.id) : null;
  const main = seasons.find((s) => s.season > 0 && s.episodes.length) || seasons.find((s) => s.episodes.length);
  const first = main ? main.episodes[0] : null;
  let target = match || first;
  if (match && store.isWatched(match)) target = episodeAfter(seasons, match) || match;
  const pos = target ? store.position(target) : 0; const dur = target ? store.duration(target) : 0;
  const resume = !!target && (pos > 0 || store.isUpNext(target) || (!!match && target !== first));
  let name = target ? shortName(seasons, target).replace(' · E', resume ? ': Ep. ' : ': E') : '';
  const buttons = [{ action: 'play', label: `▶  ${resume || (!target && last) ? 'Resume' : 'Play'} ${name}`.trim(), hero: true, progress: resume && pos > 0 && dur > 0 ? pos / dur : -1 }];
  if (resume) buttons.push({ action: 'over', label: RESTART_LABEL, hero: true });
  buttons.push({ action: 'more', label: MORE_LABEL, hero: true });
  if (!resume) buttons.push({ action: 'audio', label: AUDIO_SUBS_LABEL, hero: true });
  return { target, resume, name, buttons };
}

/** Audio & Subtitles before you start: the choices, and what each sets. */
export function audioSubtitleChoices() {
  const sl = store.subtitleLanguage(); const al = store.audioLanguage();
  const rows = [
    ['Subtitles: Off', sl === 'off', () => store.setSubtitleLanguage('off')],
    ['Subtitles: English', sl === 'en', () => store.setSubtitleLanguage('en')],
    ['Subtitles: as the stream sets them', sl === '', () => store.setSubtitleLanguage('')],
    ['Audio: English', al === 'en', () => store.setAudioLanguage('en')],
    ['Audio: Original (as the stream sets it)', al === '', () => store.setAudioLanguage('')],
  ];
  return rows.map(([label, on, run]) => ({ label: `${on ? '✓  ' : '     '}${label}`, run }));
}

/** What Play plays: the last-watched episode, else the first episode of the first season. */
export function playTargetEpisode(seasons, last) {
  let t = last ? findEpisode(seasons, last.id) : null;
  if (!t && seasons.length) t = seasons[0].episodes[0];
  return t || null;
}

/** The season the page opens on: the last-watched episode's, else the first. */
export function startSeason(seasons, last) {
  if (!seasons.length) return null;
  const ep = last ? findEpisode(seasons, last.id) : null;
  const s = ep ? seasons.find((x) => x.episodes.includes(ep)) : null;
  return (s || seasons[0]).season;
}

/** SeriesActivity.buildEpisodes: one card's title, subtitle and progress. */
export function episodeCard(ep, series) {
  const pos = store.position(ep); const dur = store.duration(ep);
  const watched = store.isWatched(ep);
  return {
    image: ep.icon || series.icon || null,
    title: listed(ep),
    sub: watched ? '✓ Watched' : pos > 0 && dur > 0 ? `${fmt(Math.max(0, dur - pos))} left` : (ep.duration || ''),
    progress: dur > 0 ? pos / dur : 0,
    watched,
  };
}
