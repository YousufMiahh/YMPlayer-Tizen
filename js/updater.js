// Updater.java, as far as a Samsung TV allows: the app asks GitHub for the newest release and says
// when there's one. An app can't install anything on a Samsung TV, so this points at the way it was
// put on in the first place.
import { getJson } from './tmdb.js';
import { appVersion } from './version.js';
import { showDialog } from './ui/dialog.js';
import { toast, LONG } from './ui/toast.js';

export const RELEASE_URL = 'https://api.github.com/repos/YousufMiahh/ymplayer-tizen/releases/latest';
const SEEN = 'update_seen'; // the newest release you've been told about

/** "v19" or "1.0.19" → 19 */
export const number = (v) => Number((String(v || '').match(/(\d+)\s*$/) || [])[1]) || 0;

let busy = false;
/** @param manual  from Settings: say so when there's nothing new. On launch each release is mentioned once. */
export async function check(manual = false, ok = () => true) {
  const mine = number(appVersion());
  if (busy || (!manual && !mine)) return; // a development build
  busy = true;
  if (manual) toast('Checking for updates…');
  let r = null;
  try { r = await getJson(RELEASE_URL); } catch { r = null; }
  busy = false;
  if (!ok()) return;
  const n = number(r && r.tag_name);
  if (!n) { if (manual) toast("Couldn't check for updates — try again later", LONG); return; }
  if (n <= mine) { if (manual) toast(`You're up to date (YM Player ${appVersion()})`, LONG); return; }
  const ls = globalThis.localStorage;
  if (!manual && number(ls.getItem(SEEN)) >= n) return;
  try { ls.setItem(SEEN, String(n)); } catch { /* storage full: mentioned again next time */ }
  await showDialog({
    title: 'Update available',
    message: `YM Player 1.0.${n} is out; this TV has ${appVersion()}. Samsung TVs don't let an app update itself, `
      + 'so install it from your computer the same way as last time. Your accounts, favourites and history stay as they are.',
    positive: 'OK',
  }).result;
}
