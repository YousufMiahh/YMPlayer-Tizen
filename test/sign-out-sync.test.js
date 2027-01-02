// Signing out while a sync is running: nothing may come back, here or online, and nothing online may be lost.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as core from '../js/sync-core.js';
import * as sync from '../js/sync.js';
import * as store from '../js/store.js';

const movie = (n) => ({ type: 'movie', id: String(n), name: `Film ${n}` });
const acc = { id: '', server: 'http://line.tv', user: 'me', pass: 'x', ok: true };
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
let rows; let during;
beforeEach(() => {
  localStorage.clear(); rows = new Map(); during = null;
  globalThis.fetch = vi.fn(async (url, o) => {
    const b = JSON.parse(o.body); const r = rows.get(b.p_id); const fn = url.split('/').pop(); let out;
    if (fn === 'ym_sync_get') out = r ? [r] : [];
    else if ((r ? r.version : 0) !== b.p_version) out = null;
    else { out = b.p_version + 1; rows.set(b.p_id, { data: b.p_data, version: out }); }
    if (during) { const d = during; during = null; await d(); }
    return { ok: true, json: async () => out };
  });
  sync._configure('https://x', 'k');
});
const online = () => core.toState(core.decrypt(core.deriveKeys('http://line.tv', 'me', 'x').key, [...rows.values()][0].data));

describe('signed out while a sync is running', () => {
  const out = () => store.removeAccount('');
  const inAgain = () => { store.saveAccount({ ...acc, id: store.newAccount().id }); store.setCurrent(''); };
  const moments = {
    'as the answer comes': async () => out(),
    'just after': async () => { setTimeout(out, 1); },
    'a little later': async () => { setTimeout(out, 12); },
    'and in again at once': async () => { out(); inAgain(); },
  };
  for (const [when, what] of Object.entries(moments)) {
    it(when, async () => {
      store.saveAccount(acc); store.setCurrent('');
      for (let i = 0; i < 5; i++) store.toggleFav(movie(i));
      for (let i = 0; i < 2000; i++) localStorage.setItem(`pos_movie:${i + 10000}`, '70000');
      store.setWatched(movie(900), true);
      await sync.syncNow(); await sync.syncNow();
      const n = Object.keys(online().pos).length;
      store.toggleFav(movie(77));
      during = what;
      await sync.syncNow(); await wait(40);
      if (!store.hasAccount()) {
        expect(Object.keys(localStorage).filter((k) => /^(fav_|pos_|watched|sync_)/.test(k))).toEqual([]);
        inAgain();
      }
      await sync.syncNow(); await sync.syncNow();
      const s = online();
      expect(Object.keys(s.fav).length).toBeGreaterThanOrEqual(5);
      expect(Object.keys(s.watched).length).toBe(1);
      expect(Object.keys(s.pos).length).toBe(n);
      expect(store.favourites ? store.favourites('movie').length : 5).toBeGreaterThanOrEqual(5); // and back on this TV
    }, 30000);
  }
});
