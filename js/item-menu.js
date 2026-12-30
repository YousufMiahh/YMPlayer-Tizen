// ItemMenu.java: Hold OK / ☰ on a film, series or episode: Favourite, Add to Queue, Mark as
// Watched (and for an episode, the whole season), Remove from Continue Watching.
import * as store from './store.js';
import { toggleFav } from './open.js';
import * as pictures from './pictures.js';
import { showDialog } from './ui/dialog.js';
import { toast } from './ui/toast.js';
import { EPISODE, SERIES, LIVE } from './item.js';
import { fmt, joinNonEmpty } from './home-rows.js';

/** The rows for this item, in order: [{label, run}]. `season` is the episode's season list, or null. */
export function menuItems(it, season = null) {
  const episode = it.type === EPISODE; const series = it.type === SERIES; const live = it.type === LIVE;
  const out = [];
  if (!episode) {
    out.push({ label: store.isFav(it) ? '♥  Remove from Favourites' : '♡  Add to Favourites', run: () => { toggleFav(it); } });
  }
  if (!series && !live) {
    const queued = store.inQueue(it);
    out.push({
      label: queued ? '−  Remove from Queue' : '＋  Add to Queue',
      run: () => {
        if (queued) store.queueRemove(it); else store.queueAdd(it);
        toast(`${queued ? 'Removed from your Queue — ' : 'Added to your Queue — '}${it.name || ''}`);
      },
    });
    const watched = store.isWatched(it);
    out.push({ label: watched ? '○  Mark as Unwatched' : '✓  Mark as Watched', run: () => store.setWatched(it, !watched) });
  }
  if (episode && season && season.length) {
    const all = store.watchedCount(season) === season.length;
    out.push({ label: all ? '○  Mark Season as Unwatched' : '✓  Mark Season as Watched', run: () => store.setWatched(season, !all) });
  }
  if (live && store.inHistory(it)) {
    out.push({ label: '✕  Remove from Recent Channels', run: () => store.removeHistory(it) });
  }
  if (!series && !live && (store.position(it) > 0 || store.isUpNext(it))) {
    out.push({ label: '✕  Remove from Continue Watching', run: () => store.setPosition(it, 0) });
  }
  return out;
}

export const menuTitle = (it) => (it.type === EPISODE && it.parentName ? `${it.parentName}  ·  ${it.name || ''}` : (it.name || ''));

/** What the options are for: its picture, its name, and "Film  ·  40:00 left". */
function header(it) {
  const el = (cls, text) => { const e = document.createElement('div'); e.className = cls; if (text != null) e.textContent = text; return e; };
  const h = el('dialog-about');
  const art = el(`da-art${it.type === LIVE ? ' live' : ''}`); const img = document.createElement('img'); img.alt = '';
  art.appendChild(img);
  pictures.load(img, it.icon || it.parentIcon || null, it, { wide: it.type !== LIVE });
  const col = document.createElement('div'); col.style.minWidth = '0';
  const pos = store.position(it); const dur = store.duration(it);
  const kind = { [LIVE]: 'Channel', [SERIES]: 'Series', [EPISODE]: 'Episode' }[it.type] || 'Film';
  col.append(el('da-name dialog-title', menuTitle(it)), el('da-sub', joinNonEmpty(kind, it.info, pos > 0 && dur > 0 ? `${fmt(Math.max(0, dur - pos))} left` : null)));
  h.append(art, col);
  return h;
}

/**
 * Show the menu. Resolves true when something was done (the caller refreshes its screen),
 * false when it was closed with Back.
 */
export async function showItemMenu(it, season = null) {
  const items = menuItems(it, season);
  const which = await showDialog({ header: header(it), items: items.map((x) => x.label) }).result;
  if (typeof which !== 'number' || !items[which]) return false;
  items[which].run();
  return true;
}
