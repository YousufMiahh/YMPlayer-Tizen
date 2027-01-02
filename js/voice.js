// Voice search with the microphone on the Samsung remote. The TV listens and works out the words;
// through webapis.voiceinteraction (Tizen 6 and later) it then hands this app what to look for.
// Samsung has described that API two ways over the years, so this reads whatever arrives, and a
// TV that doesn't offer it is left alone.
import { router } from './router.js';

const api = () => { const w = globalThis.webapis; return w && w.voiceinteraction ? w.voiceinteraction : null; };
const NOT_HERE = new Set(['splash', 'login', 'setup']);
const STATES = { home: 'Home', search: 'Search', settings: 'Setting', 'player-live': 'Player', 'player-vod': 'Player', trailer: 'Player' };

/** "Search for The Bear on YM Player" → "The Bear". */
export function spokenQuery(text) {
  const t = String(text || '').trim().replace(/[.?!]+$/, '')
    .replace(/^(?:please\s+)?(?:(?:can|could) you\s+)?(?:search(?:\s+for)?|find(?:\s+me)?|look(?:\s+for|\s+up)|show(?:\s+me)?|play|watch|put on)\s+(?=\S)/i, '')
    .replace(/\s+(?:on|in|from|with)\s+(?:the\s+)?(?:y\s?m|why\s?em)\s?player$/i, '');
  return t.trim();
}

/** The words in what the TV sent: the title if it picked one out, else everything that was said. */
export function termText(term, get = null) {
  if (typeof term === 'string') return term;
  for (const field of ['SEARCH_TERM_TITLE', 'SEARCH_TERM_UTTERANCE']) {
    try { const v = get && get(term, field); if (typeof v === 'string' && v.trim()) return v; } catch { /* not that field */ }
  }
  const found = {};
  const walk = (x) => {
    if (Array.isArray(x)) { x.forEach(walk); return; }
    if (!x || typeof x !== 'object') return;
    const key = x.key || x.field || x.type; const v = x.value !== undefined ? x.value : x.text;
    if (typeof key === 'string' && typeof v === 'string') found[key.toUpperCase()] = v;
    for (const [k, y] of Object.entries(x)) if (typeof y === 'string') found[k.toUpperCase()] = y; else walk(y);
  };
  walk(term);
  for (const want of ['TITLE', 'UTTERANCE', 'KEYWORD']) {
    const k = Object.keys(found).find((n) => n.includes(want) && found[n].trim());
    if (k) return found[k];
  }
  return '';
}

/** Opens Search with these words in it. False if there's nothing to look for, or nowhere to look yet. */
export function searchFor(text) {
  const q = spokenQuery(text); const cur = router.current();
  if (q.length < 2 || !cur || NOT_HERE.has(cur.name)) return false;
  setTimeout(() => { // the TV wants its answer first
    const now = router.current();
    const params = { query: q, filter: 0, spoken: true };
    if (now && now.name === 'search') { router.replace('search', params); return; }
    router.backTo('home');
    router.go('search', params);
  }, 0);
  return true;
}

export function start() {
  const v = api();
  if (!v) return false;
  try {
    v.setCallback({
      onupdatestate: () => { const c = router.current(); return !c || NOT_HERE.has(c.name) ? 'None' : STATES[c.name] || 'List'; },
      onsearch: (term) => searchFor(termText(term, v.getDataFromSearchTerm ? (t, f) => v.getDataFromSearchTerm(t, f) : null)),
      ontitleselection: (title) => searchFor(title),
    });
    if (typeof v.listen === 'function') v.listen();
    return true;
  } catch (e) {
    console.warn('voice search is not available', e && e.name);
    return false;
  }
}
