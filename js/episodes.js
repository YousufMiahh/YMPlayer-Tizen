// Episodes.java: what an episode is called, and filling in what the provider left out from TMDB.
const CODE = /^(.*?)\bS(\d{1,3})\s*[.x-]?\s*E(?:P)?\s*(\d{1,4})\b[\s\-–—:._|]*/i;
const bare = (n) => String(n).trim().replace(/^0+(?=\d)/, '');

/** "Episode 5", "E5", "05" when it is number 5 (another number is worth keeping: some count on through the seasons). */
function justNumber(n, num) {
  const m = /^(?:episode|ep|e)?\s*[.#]?\s*(\d+)$/i.exec(n);
  return !!m && (num == null ? /\D/.test(n) : bare(m[1]) === bare(num));
}

/**
 * The episode's own title: "Gangs of London - S03E05 - Homecoming" → "Homecoming". When the
 * provider's says nothing but the number ("Episode 5", "S03E05"), "Episode 5".
 */
export function episodeTitle(raw, num, series) {
  let n = raw == null ? '' : String(raw).trim();
  const m = CODE.exec(n);
  if (m) n = n.slice(m[0].length).trim();
  if (n === '' || n.toLowerCase() === String(series || '').trim().toLowerCase() || justNumber(n, num)) return num == null ? n || 'Episode' : `Episode ${num}`;
  return n;
}

/** True if all there is to call it is its number. */
export const unnamed = (ep) => !ep.name || justNumber(String(ep.name).trim(), ep.num);
/** "5.  Homecoming", or just "Episode 5". */
export const listed = (ep) => (ep.num == null || unnamed(ep) ? ep.name || '' : `${ep.num}.  ${ep.name}`);
/** "Episode 5  ·  Homecoming", or just "Episode 5". */
export const heading = (ep) => (ep.num == null || unnamed(ep) ? ep.name || '' : `Episode ${ep.num}  ·  ${ep.name}`);
/** "S3: E5 “Homecoming”" for the player; leaves out whatever isn't known. */
export function playingTitle(ep) {
  const s = ep.season >= 0 ? `S${ep.season}` : '';
  const code = `${s}${ep.num == null ? '' : `${s ? ': ' : ''}E${ep.num}`}`;
  if (ep.num != null && unnamed(ep)) return code;
  return code ? `${code}${ep.num == null ? ':' : ''} “${ep.name || ''}”` : ep.name || '';
}

/** Fills in what the provider left out (summary, name, picture) from tmdb.season(). True if anything was. */
export function fillEpisodes(eps, from) {
  let any = false;
  if (!eps || !from) return false;
  for (const ep of eps) {
    const x = Number.parseInt(ep.num, 10) > 0 ? from.episodes[Number.parseInt(ep.num, 10)] : null;
    if (!x) continue;
    if (x.overview && !(ep.plot || '').trim()) { ep.plot = x.overview; any = true; }
    if (x.name && unnamed(ep) && !justNumber(x.name, ep.num)) { ep.name = x.name; any = true; }
    if (x.still && !ep.icon) { ep.icon = x.still; any = true; }
  }
  return any;
}
