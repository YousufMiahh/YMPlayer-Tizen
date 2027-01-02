// Xtream Codes API client: port of XtreamApi.java. Reads server/user/pass/UA from the current account.
import * as store from './store.js';
import { LIVE, MOVIE, SERIES, EPISODE, CATEGORY } from './item.js';
import { normalize } from './url.js';
import { work } from './quiet.js';

export { normalize } from './url.js';

/** Accepts a server or a pasted get.php M3U link -> {server, user, pass}. */
export function parseLink(text) {
  const raw = (text ?? '').trim();
  const out = { server: normalize(raw), user: '', pass: '' };
  const q = raw.indexOf('?');
  if (q >= 0) {
    const p = new URLSearchParams(raw.slice(q + 1));
    out.user = p.get('username') ?? '';
    out.pass = p.get('password') ?? '';
  }
  return out;
}

const enc = encodeURIComponent;
const base = () => normalize(store.server());

function apiUrl(action, extra) {
  let u = `${base()}/player_api.php?username=${enc(store.user())}&password=${enc(store.pass())}`;
  if (action) u += `&action=${action}`;
  if (extra) u += extra;
  return u;
}

// Http.java: setConnectTimeout(15000) / setReadTimeout(45000). fetch() has no timeouts of its own,
// so a server that accepts the connection and then says nothing would hang Login and Setup for
// ever. Here: the answer must START within `headersMs` (login: the connect timeout; the big list
// downloads: connect + one read, since a provider may take a while to build the list before its
// first byte, which Android's read timeout allows), and after that the body may never go quiet
// for longer than the read timeout. (AbortController, not AbortSignal.timeout: Chromium 94.)
export const CONNECT_TIMEOUT_MS = 15000;
export const READ_TIMEOUT_MS = 45000;

function timeoutError() {
  const e = new Error('The server took too long to answer');
  e.name = 'TimeoutError';
  return e;
}

/** One request's timer: arm(ms) (re)starts it; when it runs out the request is aborted and `race` rejects. */
function watchdog() {
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  let timer = null; let fail;
  const expired = new Promise((_, reject) => { fail = reject; });
  expired.catch(() => {}); // only ever observed through race()
  return {
    signal: ctl ? ctl.signal : undefined,
    arm(ms) {
      clearTimeout(timer);
      timer = setTimeout(() => { timer = null; fail(timeoutError()); if (ctl) { try { ctl.abort(); } catch { /* already done */ } } }, ms);
    },
    done() { clearTimeout(timer); timer = null; },
    /** p, unless the timer runs out first (also when fetch ignores the abort signal). */
    race: (p) => Promise.race([p, expired]),
  };
}

// Browsers (and the Tizen webview) treat User-Agent as a forbidden header and silently drop it,
// so this is best-effort: providers that insist on a specific UA need a native/proxy layer.
/** @returns {{ res: Response, w }} the response once its headers are in; the caller reads the body and calls w.done(). */
async function get(url, headersMs = CONNECT_TIMEOUT_MS + READ_TIMEOUT_MS) {
  const w = watchdog();
  w.arm(headersMs);
  let res;
  try {
    res = await w.race(fetch(url, { headers: { 'User-Agent': store.userAgent() }, signal: w.signal }));
  } catch (e) { w.done(); throw e; }
  if (!res.ok) { w.done(); throw new Error(`Server returned HTTP ${res.status}`); }
  return { res, w };
}

/** The whole body as text, failing if it goes quiet for longer than the read timeout. */
async function bodyText({ res, w }) {
  try {
    if (!res.body || !res.body.getReader) { // no streams: one read timeout for the whole body
      w.arm(READ_TIMEOUT_MS);
      return await w.race(res.text());
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder('utf-8');
    let out = '';
    for (;;) {
      w.arm(READ_TIMEOUT_MS);
      const { done, value } = await w.race(reader.read());
      if (done) break;
      out += dec.decode(value, { stream: true });
    }
    return out + dec.decode();
  } finally { w.done(); }
}

async function getText(url, headersMs) {
  return (await bodyText(await get(url, headersMs))).trim();
}

async function getObject(url) {
  const body = await getText(url);
  if (!body.startsWith('{')) return {};
  try { return JSON.parse(body); } catch { return {}; }
}

/**
 * Incrementally parses a top-level JSON array of objects from the response body, calling
 * onObject(parsed) for each one so the full (possibly huge) array text is never held at once.
 * Anything that is not an array (e.g. an error object) yields nothing.
 * @param quiet  nobody's waiting for it: read only while the remote is still
 */
async function readArray(url, onObject, quiet = false) {
  const r = await get(url);
  const { res, w } = r;
  if (!res.body || !res.body.getReader) {
    const text = await bodyText(r); // a timeout is an error, not an empty list
    let arr;
    try { arr = JSON.parse(text); } catch { return; }
    if (Array.isArray(arr)) for (const o of arr) if (o && typeof o === 'object') onObject(o);
    return;
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder('utf-8');
  let started = false; // saw the opening '['
  let depth = 0; // object/array nesting inside the top-level array
  let inStr = false;
  let esc = false;
  let buf = ''; // text of the object currently being read
  const feed = (chunk) => {
    let start = 0; // where the pending slice of `chunk` begins (when depth > 0)
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk.charCodeAt(i); // (numbers, not letters: this looks at every character of the library)
      if (!started) {
        if (c === OPEN) started = true;
        else if (!/[\s\uFEFF]/.test(chunk[i])) return false; // not an array (BOM/whitespace tolerated)
        start = i + 1;
        continue;
      }
      if (depth === 0) {
        if (c === BRACE) { depth = 1; start = i; }
        else if (c === CLOSE) return false;
        continue;
      }
      if (inStr) {
        if (esc) esc = false;
        else if (c === SLASH) esc = true;
        else if (c === QUOTE) inStr = false;
      } else if (c === QUOTE) inStr = true;
      else if (c === BRACE || c === OPEN) depth++;
      else if (c === BRACE_END || c === CLOSE) {
        depth--;
        if (depth === 0) {
          const text = buf + chunk.slice(start, i + 1);
          buf = '';
          try { const o = JSON.parse(text); if (o && typeof o === 'object') onObject(o); } catch { /* skip bad entry */ }
        }
      }
    }
    if (depth > 0) buf += chunk.slice(start);
    return true;
  };
  const turns = work({ hurry: !quiet });
  try {
    for (;;) {
      w.arm(READ_TIMEOUT_MS); // idle timeout: restarted by every piece that arrives
      const { done, value } = await w.race(reader.read());
      if (done) break;
      w.done(); // (not while we're the ones taking our time)
      const text = dec.decode(value, { stream: true });
      for (let i = 0; i < text.length; i += PIECE) {
        if (turns.over()) await turns.next();
        if (!feed(text.slice(i, i + PIECE))) { reader.cancel().catch(() => {}); return; }
      }
    }
  } finally { w.done(); }
}

const [OPEN, CLOSE, BRACE, BRACE_END, QUOTE, SLASH] = [...'[]{}"\\'].map((c) => c.charCodeAt(0));
const PIECE = 8192;

// ---------------------------------------------------------------- account

export async function login() {
  const body = await getText(apiUrl(), CONNECT_TIMEOUT_MS);
  if (!body.startsWith('{')) throw new Error("This doesn't look like an Xtream server");
  return JSON.parse(body);
}

/**
 * LoginActivity.loginOnce: one player_api.php request with explicit details (no saved account
 * needed). Resolves with the parsed object; rejects on HTTP/network errors or a non-object body.
 */
export async function loginAt(serverBase, user, pass) {
  const url = `${serverBase}/player_api.php?username=${enc(user)}&password=${enc(pass)}`;
  const body = await getText(url, CONNECT_TIMEOUT_MS);
  if (!body.startsWith('{')) throw new Error("This doesn't look like an Xtream server");
  return JSON.parse(body);
}

/**
 * Async.message(e). fetch() reports every network failure (unknown host, refused, TLS) as a bare
 * TypeError, so they all read as Android's ConnectException text.
 */
export function errorMessage(e) {
  if (!e) return '';
  if (e.name === 'TypeError' && /fetch|network|load/i.test(e.message || '')) return "Couldn't connect to the server";
  if (e.name === 'AbortError' || e.name === 'TimeoutError') return 'The server took too long to answer';
  return e.message || String(e);
}

/** True for errors where no other user agent could help (LoginActivity's UnknownHost/Connect/SSL). */
export function isUnreachable(e) {
  return !!e && e.name === 'TypeError';
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function describeAccount(r) {
  const u = r && r.user_info;
  if (!u || typeof u !== 'object') return '';
  const parts = [`Status: ${u.status ?? '?'}`];
  const exp = u.exp_date === undefined || u.exp_date === null ? '' : String(u.exp_date);
  if (exp === '' || exp === 'null' || exp === 'never') {
    parts.push('Expires: never');
  } else if (/^\d+$/.test(exp)) {
    const d = new Date(Number(exp) * 1000);
    parts.push(`Expires: ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`);
  }
  const act = u.active_cons === undefined || u.active_cons === null ? '' : String(u.active_cons);
  const max = u.max_connections === undefined || u.max_connections === null ? '' : String(u.max_connections);
  if (max !== '') parts.push(`Connections: ${act === '' ? '0' : act}/${max}`);
  return parts.join('  ·  ');
}

// ---------------------------------------------------------------- lists

const str = (v) => (v === undefined || v === null ? '' : String(v));
const num = (v) => { const n = parseInt(str(v).trim(), 10); return Number.isNaN(n) ? 0 : n; };

function rating(r) {
  const d = parseFloat(str(r));
  return Number.isNaN(d) || d <= 0 ? undefined : `★ ${d.toFixed(1)}`;
}

function joinNonEmpty(...parts) {
  const p = parts.filter((s) => s && s.trim() && s !== 'null').map((s) => s.trim());
  return p.length ? p.join('  ·  ') : undefined;
}

const CAT_ACTION = { [LIVE]: 'get_live_categories', [MOVIE]: 'get_vod_categories', [SERIES]: 'get_series_categories' };
const STREAM_ACTION = { [LIVE]: 'get_live_streams', [MOVIE]: 'get_vod_streams', [SERIES]: 'get_series' };

/** @returns {Promise<Item[]>} category items (type "cat"); [] on an error-object response. */
export async function categories(type) {
  const out = [];
  await readArray(apiUrl(CAT_ACTION[type] ?? CAT_ACTION[SERIES]), (o) => {
    const id = str(o.category_id);
    if (id) out.push({ type: CATEGORY, id, name: str(o.category_name).trim() });
  });
  return out;
}

/**
 * XtreamApi.PROGRESS: items read so far by the whole-list download of each type (the Setup
 * screen polls it every 300 ms). Reset when a new whole-list download starts.
 */
const PROGRESS = {};
export const progress = (type) => PROGRESS[type] || 0;

/** @param categoryId omit/null for every item of that type.  @param quiet  see readArray */
export async function streams(type, categoryId = null, quiet = false) {
  const whole = categoryId === null || categoryId === undefined;
  const extra = whole ? null : `&category_id=${enc(categoryId)}`;
  const out = [];
  if (whole) PROGRESS[type] = 0;
  await readArray(apiUrl(STREAM_ACTION[type] ?? STREAM_ACTION[SERIES], extra), (o) => {
    if (whole) PROGRESS[type] = (PROGRESS[type] || 0) + 1;
    let item;
    if (type === SERIES) {
      item = { type, id: str(o.series_id), name: str(o.name).trim() };
      if (o.cover) item.icon = str(o.cover);
      if (o.plot) item.plot = str(o.plot);
      const info = joinNonEmpty(str(o.genre), rating(o.rating));
      if (info) item.info = info;
    } else {
      item = { type, id: str(o.stream_id), name: str(o.name).trim() };
      if (o.stream_icon) item.icon = str(o.stream_icon);
      if (o.num !== undefined && o.num !== null) item.num = str(o.num);
      if (o.container_extension) item.ext = str(o.container_extension);
      if (type === MOVIE) {
        const r = rating(o.rating);
        if (r) item.info = r;
      }
    }
    if (!item.id) return;
    if (o.category_id !== undefined && o.category_id !== null) item.categoryId = str(o.category_id);
    item.added = num(type === SERIES ? o.last_modified : o.added);
    out.push(item);
  }, quiet);
  return out;
}

export const seriesInfo = (id) => getObject(apiUrl('get_series_info', `&series_id=${enc(id)}`));
export const vodInfo = (id) => getObject(apiUrl('get_vod_info', `&vod_id=${enc(id)}`));

// ---------------------------------------------------------------- EPG

const pad = (n) => String(n).padStart(2, '0');
const hm = (sec) => { const d = new Date(sec * 1000); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

/** Decodes base64 text; text that is not valid base64/UTF-8 is returned as-is. */
function b64(s) {
  if (!s) return '';
  try {
    const bin = atob(s.replace(/\s+/g, ''));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const out = new TextDecoder('utf-8', { fatal: true }).decode(bytes).trim();
    // Plain text that merely looks like base64 decodes to junk: keep the original then.
    return /[\x00-\x08\x0e-\x1f\uFFFD]/.test(out) ? s : out;
  } catch {
    return s;
  }
}

function programme(e) {
  const start = Number(e.start_timestamp) || 0;
  const stop = Number(e.stop_timestamp) || 0;
  return {
    title: b64(str(e.title)),
    desc: b64(str(e.description)),
    start,
    stop,
    timeRange() { return start <= 0 ? '' : `${hm(start)} – ${hm(stop)}`; },
    progress() {
      if (stop <= start) return 0;
      const now = Date.now() / 1000;
      return Math.max(0, Math.min(1, (now - start) / (stop - start)));
    },
  };
}

/** Current and upcoming programmes (empty on any failure). */
export async function epg(streamId, limit = 6) {
  try {
    const o = await getObject(apiUrl('get_short_epg', `&stream_id=${enc(streamId)}&limit=${limit}`));
    if (!Array.isArray(o.epg_listings)) return [];
    const now = Date.now() / 1000;
    return o.epg_listings.map(programme).filter((p) => p.stop === 0 || p.stop >= now);
  } catch {
    return [];
  }
}

/** @returns {Promise<[string|null, string|null]>} "Now" and "Next" lines. */
export async function shortEpg(streamId) {
  const l = await epg(streamId);
  return [0, 1].map((i) => {
    if (!l[i]) return null;
    const t = l[i].timeRange();
    return `${t ? `${t}  ` : ''}${l[i].title}`;
  });
}

// ---------------------------------------------------------------- playback

export function playUrl(item, liveFormat = 'ts') {
  const root = `${base()}`;
  const cred = `${enc(store.user())}/${enc(store.pass())}`;
  if (item.type === LIVE) return `${root}/live/${cred}/${item.id}.${liveFormat}`;
  const ext = item.ext || 'mp4';
  const kind = item.type === EPISODE ? 'series' : 'movie';
  return `${root}/${kind}/${cred}/${item.id}.${ext}`;
}
