// @vitest-environment jsdom
// Home as it was last time, kept on the TV: the pictures (js/saved-pictures.js) and the rows (js/saved-home.js).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../js/api.js', () => ({ streams: vi.fn(async () => []), categories: vi.fn(async () => []), vodInfo: vi.fn(async () => ({})), seriesInfo: vi.fn(async () => ({})) }));

import * as store from '../js/store.js';
import * as repo from '../js/repo.js';
import * as tmdb from '../js/tmdb.js';
import * as recs from '../js/recs.js';
import * as filters from '../js/filters.js';
import * as pictures from '../js/pictures.js';
import * as saved from '../js/saved-pictures.js';
import * as savedHome from '../js/saved-home.js';
import { _resetWides } from '../js/home-peek.js';
import { homeView, _memo, _reset as resetHome } from '../js/views/home.js';
import { router } from '../js/router.js';
import { seedLibrary } from './helpers.js';

/** Just enough of IndexedDB: answers come later, and a transaction that fails changes nothing. */
function fakeIdb() {
  const disk = { pics: new Map(), misc: new Map() }; const idb = { disk, puts: 0, refuse: false };
  const db = {
    createObjectStore() {}, close() {},
    transaction() {
      const t = { error: null }; let open = 0; const todo = [];
      const ask = (fn, change) => {
        const r = {}; open++;
        setTimeout(() => {
          if (change) todo.push(fn); else r.result = fn();
          if (r.onsuccess) r.onsuccess();
          if (--open) return;
          setTimeout(() => { if (idb.refuse && todo.length) { t.error = new Error('QuotaExceededError'); t.onabort(); return; } todo.forEach((f) => f()); t.oncomplete(); });
        });
        return r;
      };
      t.objectStore = (n) => ({
        get: (k) => ask(() => disk[n].get(k)), delete: (k) => ask(() => disk[n].delete(k), true), clear: () => ask(() => disk[n].clear(), true),
        put: (v, k) => { if (n === 'pics') idb.puts++; const c = n === 'pics' ? v : structuredClone(v); return ask(() => disk[n].set(k, c), true); },
      });
      return t;
    },
  };
  idb.open = () => { const q = { result: db }; setTimeout(() => { q.onupgradeneeded?.(); q.onsuccess(); }); return q; };
  return idb;
}

const A = (n) => `http://my.tv/${n}.jpg`;
const pic = (size = 1000, type = 'image/jpeg') => ({ size, type });
const answer = (b = pic(), status = 200) => ({ ok: status < 400, status, blob: async () => b });
const step = (ms = 100) => vi.advanceTimersByTimeAsync(ms);
let idb; let made; let revoked;
/** The app is closed and opened again: only what's on the disk is left. */
async function reopen() {
  await step(6000);
  saved._reset(); savedHome._reset(); pictures._reset(); tmdb._resetDetails(); _resetWides(); resetHome(); recs._reset(); repo._reset(true);
  const o = saved.open(); await step(); return o;
}

beforeEach(async () => {
  vi.useFakeTimers(); localStorage.clear(); document.body.innerHTML = '<div id="root"></div>';
  made = 0; revoked = [];
  URL.createObjectURL = vi.fn(() => `blob:${++made}`); URL.revokeObjectURL = vi.fn((u) => revoked.push(u));
  globalThis.fetch = vi.fn(async () => answer());
  idb = fakeIdb(); globalThis.indexedDB = idb;
  saved._reset(); savedHome._reset(); pictures._reset(); tmdb._resetDetails(); _resetWides();
  repo._setBackend(repo.memoryBackend());
  const o = saved.open(); await step(); await o;
});
afterEach(() => { router.reset(); savedHome._reset(); saved._reset(); delete globalThis.indexedDB; vi.useRealTimers(); });

describe('pictures', () => {
  it('downloaded once whoever asks, saved, and there next time without the network', async () => {
    const two = [saved.get(A(1), { keep: true }), saved.get(A(1), { keep: true })]; await step();
    expect(await two[0]).toBe('blob:1'); expect(await two[1]).toBe('blob:1');
    expect(fetch).toHaveBeenCalledTimes(1);
    await step(1000); expect(idb.disk.pics.has(A(1))).toBe(true);
    await reopen(); fetch.mockClear();
    const g = saved.get(A(1)); await step(); expect(await g).toMatch(/^blob:/);
    expect(saved.at(A(1))).toBe(await g); expect(fetch).not.toHaveBeenCalled();
  });

  it('waits for the remote to be still before saving', async () => {
    saved.get(A(1), { keep: true });
    for (let i = 0; i < 10; i++) { window.dispatchEvent(new Event('keydown')); await step(200); }
    expect(idb.puts).toBe(0);
    await step(1500); expect(idb.puts).toBe(1);
  });

  it('never more than the most: the longest unused go, what Home opens with stays, an address still shown is left', async () => {
    saved.pin([A(0)]);
    for (let i = 0; i < saved.MOST; i++) { saved.get(A(i), { keep: true }); await step(60); }
    await step(5000); expect(idb.disk.pics.size).toBe(saved.MOST);
    document.body.innerHTML = '<img>'; document.querySelector('img').src = saved.at(A(1)); const shown = saved.at(A(1));
    saved._state().index.get(A(1)).at = 1; // (looked at just now: made the oldest again)
    const second = saved._state().live.get(A(2)).url;
    for (const n of ['x', 'y']) { saved.get(A(n), { keep: true }); await step(1000); }
    expect(idb.disk.pics.size).toBe(saved.MOST); expect(idb.disk.pics.has(A(0))).toBe(true);
    expect([A(1), A(2)].map((a) => idb.disk.pics.has(a))).toEqual([false, false]);
    expect(revoked).toContain(second); expect(revoked).not.toContain(shown);
    document.querySelector('img').remove(); saved.get(A('z'), { keep: true }); await step(1000);
    expect(revoked).toContain(shown);
  });

  it('nor more than the most bytes, and nothing huge', async () => {
    fetch.mockImplementation(async () => answer(pic(2.9e6)));
    for (let i = 0; i < 25; i++) { saved.get(A(i), { keep: true }); await step(300); }
    await step(3000);
    expect(idb.disk.pics.size).toBe(Math.floor(saved.MOST_BYTES / 2.9e6)); expect(idb.disk.pics.has(A(24))).toBe(true); expect(idb.disk.pics.has(A(0))).toBe(false);
    fetch.mockImplementation(async () => answer(pic(saved.BIG_BYTES + 1)));
    const g = saved.get(A('big'), { keep: true }); await step(1000);
    expect(await g).toMatch(/^blob:/); expect(idb.disk.pics.has(A('big'))).toBe(false);
  });

  it("a server that won't let its pictures be read: straight into the <img>, and it isn't tried again", async () => {
    fetch.mockRejectedValue(new TypeError('Failed to fetch'));
    const load = async (n) => { const i = document.createElement('img'); document.body.appendChild(i); pictures.load(i, A(n), null, { keep: true }); await step(); return i.getAttribute('src'); };
    expect(await load(1)).toBe(A(1)); expect(await load(2)).toBe(A(2));
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('no storage at all: as if none of this were here', async () => {
    saved._reset(); globalThis.indexedDB = { open() { throw new Error('denied'); } };
    expect(await saved.open()).toBe(false);
    const i = document.createElement('img'); pictures.load(i, A(1), null, { keep: true });
    expect(i.getAttribute('src')).toBe(A(1)); expect(fetch).not.toHaveBeenCalled();
  });

  it('storage full: what was downloaded is shown, and from then on pictures go straight into the <img>', async () => {
    idb.refuse = true;
    const g = saved.get(A(1), { keep: true }); await step(1000); expect(await g).toBe('blob:1');
    expect(saved._state().full).toBe(true); fetch.mockClear();
    const i = document.createElement('img'); pictures.load(i, A(2), null, { keep: true });
    expect(i.getAttribute('src')).toBe(A(2)); expect(fetch).not.toHaveBeenCalled();
  });

  it('a damaged list is thrown away; a picture that has gone from the disk, or is no picture, comes from its server', async () => {
    saved.get(A(1), { keep: true }); saved.get(A(2), { keep: true }); await reopen();
    idb.disk.pics.delete(A(1));
    const i = document.createElement('img'); pictures.load(i, A(1), null); await step();
    expect(i.getAttribute('src')).toBe(A(1));
    pictures.load(i, A(2), null); await step(); expect(i.getAttribute('src')).toMatch(/^blob:/);
    i.onerror(); expect(i.getAttribute('src')).toBe(A(2)); expect(saved.has(A(2))).toBe(false);
    for (const bad of ['junk', [1, 2], [[A(1), null]], { a: 1 }]) {
      idb.disk.misc.set('index', bad); await reopen();
      expect(saved.on()).toBe(true); expect(saved.has(A(1))).toBe(false);
    }
  });

  it("the one that stood in for a picture that won't load is used straight away next time; a 404 is only asked once", async () => {
    vi.spyOn(tmdb, 'findId'); localStorage.setItem('tmdb_pic:movie:7', '/p.jpg|'); const B = 'https://image.tmdb.org/t/p/w342/p.jpg';
    const it7 = { type: 'movie', id: '1', name: 'Heat', tmdb: '7' };
    fetch.mockImplementation(async (a) => (a === A(1) ? answer(pic(), 404) : answer()));
    const i = document.createElement('img'); document.body.appendChild(i);
    pictures.load(i, A(1), it7, { keep: true }); await step(300);
    expect(fetch.mock.calls.map((c) => c[0])).toEqual([A(1), B]); i.onload();
    await reopen(); fetch.mockClear();
    expect(pictures.addressOf(A(1), it7)).toBe(B);
    const j = document.createElement('img'); pictures.load(j, A(1), it7, { keep: true }); await step();
    expect(j.getAttribute('src')).toMatch(/^blob:/); expect(fetch).not.toHaveBeenCalled();
  });
});

describe('rows', () => {
  const M = (id, cat = 'c1') => ({ type: 'movie', id, name: `Film ${id}`, icon: A(`m${id}`), categoryId: cat, added: id });
  const acc = (o = {}) => ({ id: '', server: 'http://h', user: 'u', pass: 'p', ok: true, ...o });
  const films = ['5', '4', '3', '2'].map((n) => M(n, n === '3' ? 'c2' : 'c1'));
  const cats = { movie: [{ type: 'cat', id: 'c1', name: 'UK| Films' }, { type: 'cat', id: 'c2', name: 'FR| Films' }] };
  const rec = [{ title: 'Because you watched Heat', items: [M('5'), M('2')], sourceKey: 'movie:9', sourceName: 'Heat' }];
  const m = () => ({ acct: store.login(), topMovies: [M('4')], topSeries: null, newMovies: films, newSeries: [], recRows: rec });
  const save = async (x = m()) => { savedHome.changed(x, () => true); await step(12000); };
  /** What Home gets when the app opens. */
  const opened = async () => { const p = savedHome.prepare(); await step(1000); await p; return savedHome.take(store.login()); };
  const ids = (l) => l && l.map((i) => i.id);

  beforeEach(() => { store.saveAccount(acc()); store.setCurrent(''); store.setLastRefresh(Date.now()); seedLibrary({ movie: films, cats }); });

  it('first run: nothing saved, nothing given', async () => { expect(await opened()).toBeNull(); });

  it('there when the app opens, with their pictures decoded and ready', async () => {
    await save(); await reopen(); fetch.mockClear();
    const r = await opened();
    expect(ids(r.newMovies)).toEqual(['5', '4', '3', '2']); expect(ids(r.topMovies)).toEqual(['4']); expect(r.recRows[0]).toMatchObject({ title: rec[0].title, sourceKey: 'movie:9' });
    for (const f of films) { expect(saved.at(f.icon)).toMatch(/^blob:/); expect(saved.decoded(f.icon)).toBe(true); }
    expect(fetch).not.toHaveBeenCalled();
    expect(savedHome.take(store.login())).toBeNull(); // once: a Home later on has its own
  });

  it("Home's first rows are there before the library has answered", async () => {
    await save(); await reopen();
    const p = savedHome.prepare(); await step(1000); await p;
    router.init(document.getElementById('root')); router.register('home', homeView); router.go('home');
    expect([...document.querySelectorAll('.home-row')].map((r) => r.dataset.row)).toEqual(['top_movies', 'rec_0', 'new_movies']);
    expect(document.activeElement.querySelector('img').getAttribute('src')).toMatch(/^blob:/);
    const first = document.querySelector('.home-row[data-row="new_movies"]');
    await step(2000);
    expect(document.querySelector('.home-row[data-row="new_movies"]')).toBe(first); // the real one is the same: left alone
  });

  it('a category or a country hidden since is left out, and so is what has been watched', async () => {
    await save();
    filters.setHiddenTags(['FR']); store.setWatched(M('5'), true); await reopen();
    const r = await opened();
    expect(ids(r.newMovies)).toEqual(['5', '4', '2']); expect(ids(r.recRows[0].items)).toEqual(['2']);
    filters.setHiddenTags([]); filters.setCategoryHidden('movie', 'c1', true); await reopen();
    expect(ids((await opened()).newMovies)).toEqual(['3']);
  });

  it('signed out: the rows go, and with the last account the pictures; signing in again starts afresh', async () => {
    await save(); expect(idb.disk.misc.has(store.login())).toBe(true); expect(idb.disk.pics.size).toBeGreaterThan(0);
    const k = store.login(); const was = idb.disk.misc.get(k);
    store.removeAccount(''); await step(1000);
    expect(idb.disk.misc.has(k)).toBe(false); expect(idb.disk.pics.size).toBe(0); expect(localStorage.getItem('homesaved')).toBeNull();
    idb.disk.misc.set(k, was); // (even if the TV was switched off before that was done)
    store.saveAccount(acc()); store.setCurrent(''); await reopen();
    expect(await opened()).toBeNull(); expect(idb.disk.misc.has(k)).toBe(false);
  });

  it.each([0, 3990, 4010, 4050, 4200])('signed out %i ms into saving: nothing is left', async (ms) => {
    const k = store.login(); savedHome.changed(m(), () => true); await step(ms);
    store.removeAccount(''); await step(15000);
    expect(idb.disk.misc.has(k)).toBe(false); expect(idb.disk.pics.size).toBe(0);
  });

  it("each account has its own; another's are never shown, and stay when one is removed", async () => {
    await save(); const one = store.login();
    store.saveAccount(acc({ id: 'a2', user: 'two' })); store.setCurrent('a2'); seedLibrary({ movie: films, cats }); await reopen();
    expect(await opened()).toBeNull();
    await save({ ...m(), newMovies: [M('2')] }); const two = store.login();
    savedHome.changed({ ...m(), newMovies: [] }, () => true); store.setCurrent(''); await step(12000); // switched while it was waiting
    expect(ids(idb.disk.misc.get(one).rows.newMovies)).toEqual(['5', '4', '3', '2']); expect(ids(idb.disk.misc.get(two).rows.newMovies)).toEqual(['2']);
    store.setCurrent('a2'); store.removeAccount('a2'); await step(1000);
    expect([idb.disk.misc.has(one), idb.disk.misc.has(two)]).toEqual([true, false]);
    await reopen(); expect(ids((await opened()).newMovies)).toEqual(['5', '4', '3', '2']);
  });

  it('a damaged record is thrown away; damaged parts of one are left out', async () => {
    await save(); const k = store.login(); const good = idb.disk.misc.get(k);
    for (const bad of ['x', 5, {}, { ...good, v: 99 }, { ...good, rows: null }]) {
      idb.disk.misc.set(k, bad); await reopen();
      expect(await opened()).toBeNull(); expect(idb.disk.misc.has(k)).toBe(false);
    }
    idb.disk.misc.set(k, { ...good, rows: { newMovies: [null, 7, {}, M('2')], topMovies: 'no', recRows: [null, { title: 1 }] }, about: { a: null } }); await reopen();
    const r = await opened(); expect(ids(r.newMovies)).toEqual(['2']); expect(r.topMovies).toBeNull(); expect(r.recRows).toEqual([]);
  });

  it("TMDB out of reach: the saved rows stay, without what the library no longer has, and as it has it now", async () => {
    store.addHistory(M('9')); store.setWatched(M('9'), true);
    await save(); seedLibrary({ movie: [{ ...M('2'), icon: A('new') }, M('4')], cats }); await reopen();
    const r = { ...(await opened()) }; tmdb.state.failed = true;
    const go = async (p) => { await step(500); return p; };
    const now = await go(savedHome.recsOf(r, [])); expect(now).toHaveLength(1); expect(now[0].items).toEqual([{ ...M('2'), icon: A('new') }]);
    expect(ids((await go(savedHome.topOf(r)))[0])).toEqual(['4']);
    tmdb.state.failed = false; expect(await go(savedHome.recsOf(r, []))).toEqual([]);
  });

  it('coming back to Home from a section: the rows are there at once, unless something was hidden meanwhile', async () => {
    router.init(document.getElementById('root')); router.register('home', homeView); router.register('movies', () => ({ mount() {}, unmount() {} }));
    router.go('home'); await step(2000); expect(ids(_memo().newMovies)).toEqual(['5', '4', '3', '2']);
    router.replace('movies'); router.replace('home'); expect(document.querySelector('.home-row[data-row="new_movies"]')).not.toBeNull();
    router.replace('movies'); filters.setHiddenTags(['FR']); router.replace('home'); expect(document.querySelector('.home-row[data-row="new_movies"]')).toBeNull();
    await step(2000); expect(ids(_memo().newMovies)).toEqual(['5', '4', '2']);
  });
});
