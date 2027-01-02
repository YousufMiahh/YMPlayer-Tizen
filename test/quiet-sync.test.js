// Sync's short cuts: the sliced steps give what the plain ones do, nothing is redone when nothing has
// changed, and something you change while a sync is under way is never lost.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as core from '../js/sync-core.js';
import * as sync from '../js/sync.js';
import * as store from '../js/store.js';
import * as quiet from '../js/quiet.js';

const movie = (n) => ({ type: 'movie', id: String(n), name: `Film ${n}` });
const chan = (n) => ({ type: 'live', id: String(n), name: `Channel ${n}` });
let rows; let during;
function server() {
  rows = new Map(); during = null;
  return vi.fn(async (url, o) => {
    const b = JSON.parse(o.body); const fn = url.split('/').pop();
    if (during) { const d = during; during = null; d(fn); }
    const r = rows.get(b.p_id); let out;
    if (fn === 'ym_sync_get') out = r ? [r] : [];
    else if ((r ? r.version : 0) !== b.p_version) out = null;
    else { out = b.p_version + 1; rows.set(b.p_id, { data: b.p_data, version: out }); }
    return { ok: true, json: async () => out };
  });
}
const puts = () => fetch.mock.calls.filter(([u]) => u.endsWith('put')).length;
const online = () => { const k = core.deriveKeys('http://line.tv', 'me', 'x').key; return core.toState(core.decrypt(k, [...rows.values()][0].data)); };

beforeEach(() => {
  localStorage.clear(); quiet._reset();
  globalThis.fetch = server(); sync._configure('https://x', 'k');
  store.saveAccount({ id: '', server: 'http://line.tv', user: 'me', pass: 'x', ok: true }); store.setCurrent('');
  for (let i = 0; i < 300; i++) { store.setWatched(movie(i + 1000), true); }
  for (let i = 0; i < 5; i++) { store.toggleFav(movie(i)); store.toggleFav(chan(i)); store.addHistory(movie(i)); store.setPosition(movie(i), 60000 + i); }
});
afterEach(() => { vi.useRealTimers(); });

describe('sync when nothing has changed', () => {
  it('settles: nothing is read, written or announced again, but it still asks the server', async () => {
    for (let i = 0; i < 4; i++) await sync.syncNow();
    const told = vi.fn(); const off = sync.onChange(told);
    const sent = puts(); const asked = fetch.mock.calls.length;
    const set = vi.spyOn(Storage.prototype, 'setItem'); const key = vi.spyOn(Storage.prototype, 'key');
    expect(await sync.syncNow()).toBe(false);
    expect(set.mock.calls.map(([k]) => k)).toEqual(['sync_status']);
    expect(key).not.toHaveBeenCalled();
    set.mockRestore(); key.mockRestore();
    expect(puts()).toBe(sent); expect(fetch.mock.calls.length).toBe(asked + 1); expect(told).not.toHaveBeenCalled();
    off();
  });

  it('then a change here goes out, and one from another device comes in', async () => {
    for (let i = 0; i < 4; i++) await sync.syncNow();
    store.setPosition(movie(1), 999000);
    await sync.syncNow();
    expect(online().pos['movie:1'].p).toBe(999000);
    for (let i = 0; i < 3; i++) await sync.syncNow();
    const [id, r] = [...rows][0]; const k = core.deriveKeys('http://line.tv', 'me', 'x').key;
    const doc = core.decrypt(k, r.data); doc.watched['movie:77'] = { t: Date.now() };
    rows.set(id, { data: core.encrypt(k, doc), version: r.version + 1 });
    expect(await sync.syncNow()).toBe(true);
    expect(store.isWatched(movie(77))).toBe(true);
  });

  it('an old removal is still tidied away when its time is up', async () => {
    store.toggleFav(movie(3)); await sync.syncNow(); store.toggleFav(movie(3)); await sync.syncNow();
    for (let i = 0; i < 4; i++) await sync.syncNow();
    store.toggleFav(movie(2)); for (let i = 0; i < 4; i++) await sync.syncNow();
    const k = core.deriveKeys('http://line.tv', 'me', 'x').key; const gone = () => core.decrypt(k, [...rows.values()][0].data).fav['movie:2'];
    expect(gone().x).toBe(1);
    const sent = puts(); await sync.syncNow(); expect(puts()).toBe(sent);
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.now() + core.TOMBSTONE_MS + 1000);
    await sync.syncNow();
    expect(gone()).toBeUndefined();
  });
});

describe('a change made while a sync is under way', () => {
  for (const at of ['ym_sync_get', 'ym_sync_put']) {
    it(`is kept and sent next time (during ${at})`, async () => {
      for (let i = 0; i < 3; i++) await sync.syncNow();
      // another device took one favourite off and added one
      const [id, r] = [...rows][0]; const k = core.deriveKeys('http://line.tv', 'me', 'x').key;
      const doc = core.decrypt(k, r.data); const t = Date.now() + 1;
      doc.fav['movie:0'] = { x: 1, t }; doc.fav['movie:50'] = { o: t, i: movie(50), t };
      rows.set(id, { data: core.encrypt(k, doc), version: r.version + 1 });
      store.toggleFav(movie(61)); // so that there's something to send
      const mid = () => { store.toggleFav(movie(60)); store.toggleFav(movie(4)); store.setPosition(movie(2), 777000); };
      const hook = (fn) => { if (fn === at) mid(); else during = hook; };
      during = hook;
      await sync.syncNow();
      const ids = () => store.favs('movie').map((f) => f.id).sort();
      expect(ids()).toEqual(['1', '2', '3', '50', '60', '61']);
      expect(store.position(movie(2))).toBe(777000);
      await sync.syncNow();
      expect(Object.keys(online().fav).filter((x) => x.startsWith('movie')).sort()).toEqual(['movie:1', 'movie:2', 'movie:3', 'movie:50', 'movie:60', 'movie:61']);
      expect(online().pos['movie:2'].p).toBe(777000);
      expect(ids()).toEqual(['1', '2', '3', '50', '60', '61']);
    });
  }
});

describe('the sliced versions', () => {
  it('keys, text and encryption are the same as the plain ones', async () => {
    const a = core.deriveKeys('http://line.tv', 'me', 'x'); const b = await core.deriveKeysAsync('http://line.tv', 'me', 'x');
    expect(b.id).toBe(a.id); expect(core.hex(b.key)).toBe(core.hex(a.key));
    const doc = core.stamp(sync.readLocal(), null, 5000); doc.watched['odd "key" é😀'] = { t: 1, n: undefined };
    for (let i = 0; i < 3000; i++) doc.watched[`episode:${i}`] = { t: i };
    const text = quiet.straight(core.textSteps(doc));
    expect(text).toBe(JSON.stringify(doc));
    const nonce = new Uint8Array(12).fill(7); const blob = core.encrypt(a.key, doc, nonce);
    expect(await core.encryptText(a.key, text, undefined, nonce)).toBe(blob);
    expect(await core.decryptAsync(a.key, blob)).toEqual(JSON.parse(text));
    await expect(core.decryptAsync(core.deriveKeys('a', 'b', 'c').key, blob)).rejects.toThrow();
    // a TV without the browser's own
    const real = globalThis.crypto; vi.stubGlobal('crypto', { getRandomValues: (x) => real.getRandomValues(x) });
    expect(core.hex((await core.deriveKeysAsync('http://line.tv', 'me', 'x')).key)).toBe(core.hex(a.key));
    expect(await core.encryptText(a.key, text, undefined, nonce)).toBe(blob);
    expect(await core.decryptAsync(a.key, blob)).toEqual(JSON.parse(text));
    vi.unstubAllGlobals();
  });
});

describe('quiet', () => {
  const press = () => window.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 39 }));
  it('waits for the remote to be still, but not for ever; turns come one at a time', async () => {
    vi.useFakeTimers();
    let ok = false; quiet.still().then(() => { ok = true; });
    await vi.advanceTimersByTimeAsync(0); expect(ok).toBe(true); // nothing pressed: at once
    press(); ok = false; quiet.still().then(() => { ok = true; });
    await vi.advanceTimersByTimeAsync(500); press(); await vi.advanceTimersByTimeAsync(500); expect(ok).toBe(false);
    await vi.advanceTimersByTimeAsync(200); expect(ok).toBe(true);
    ok = false; quiet.still().then(() => { ok = true; });
    for (let i = 0; i < 40; i++) { press(); await vi.advanceTimersByTimeAsync(300); }
    expect(ok).toBe(true);
    await vi.advanceTimersByTimeAsync(2000); press();
    const got = []; for (const x of [1, 2, 3]) quiet.work().next().then(() => got.push([x, Date.now()]));
    await vi.advanceTimersByTimeAsync(200); expect(got).toEqual([]);
    await vi.advanceTimersByTimeAsync(200); expect(got.map(([x]) => x)).toEqual([1, 2, 3]);
    expect(new Set(got.map(([, t]) => t)).size).toBe(3);
  });
});
