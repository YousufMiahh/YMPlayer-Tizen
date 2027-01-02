// The lists store.js keeps ready are always what's really saved, whoever wrote it last.
import { it, expect } from 'vitest';
import * as store from '../js/store.js';
import { fromJson, key } from '../js/item.js';

it('reads the same as parsing storage every time, through changes of every kind', () => {
  let s = 7; const rnd = (n) => { s = (s * 1664525 + 1013904223) >>> 0; return Math.floor((s / 4294967296) * n); };
  localStorage.clear();
  for (const id of ['', 'a1']) store.saveAccount({ id, server: `http://${id}x`, user: 'u', pass: 'p', ok: true });
  store.setCurrent('');
  const arr = (k) => { try { const v = JSON.parse(localStorage.getItem((localStorage.getItem('current') ? `${localStorage.getItem('current')}_` : '') + k)); return Array.isArray(v) ? v : []; } catch { return []; } };
  const item = () => ({ type: ['movie', 'live', 'episode', 'series'][rnd(4)], id: String(rnd(12)), name: `n${rnd(3)}` });
  const ops = [() => store.toggleFav(item()), () => store.addHistory(item()), () => store.setWatched(item(), rnd(2)), () => store.queueAdd(item()), () => store.queueRemove(item()),
    () => store.markUpNext(item()), () => store.setPosition(item(), rnd(3) * 500), () => store.blockRec(key(item())), () => store.clearRecBlocks(), () => store.setCurrent(['', 'a1'][rnd(2)]),
    () => store.toggleFavCategory('movie', rnd(5)), () => store.setAccountList('hide_tags', [rnd(3)]), () => store.clearHistory(),
    () => localStorage.setItem(`${['', 'a1_'][rnd(2)]}fav_movie`, ['garbage', '[]', '{"a":1}', JSON.stringify([item(), { id: 5, type: 'movie', junk: 1 }])][rnd(4)]), // sync, or a damaged one
    () => localStorage.removeItem('watched'),
    // whoever gets a list may do as they like with it
    () => { const f = store.favs('movie'); f.forEach((x) => { x.name = 'spoilt'; }); f.length = 0; store.history(false).forEach((x) => { x.id = 'z'; }); store.queue().push(1); store.watchedKeys().add('x'); store.favIds('movie').clear(); store.accounts().forEach((a) => { a.server = 'bad'; }); store.favCategories('movie').push('q'); store.accountList('hide_tags').push('q'); }];
  for (let i = 0; i < 4000; i++) {
    ops[rnd(ops.length)]();
    const x = item(); const strs = (k) => arr(k).map(String); const live = x.type === 'live';
    expect(store.favs(x.type)).toEqual(arr(`fav_${x.type}`).map(fromJson));
    expect(store.isFav(x)).toBe(arr(`fav_${x.type}`).map(fromJson).some((f) => f.id === x.id));
    expect([...store.favIds(x.type)]).toEqual([...new Set(arr(`fav_${x.type}`).map((f) => fromJson(f).id))]);
    expect(store.isWatched(x)).toBe(strs('watched').includes(key(x))); expect([...store.watchedKeys()]).toEqual([...new Set(strs('watched'))]);
    expect(store.isUpNext(x)).toBe(strs('upnext').includes(key(x)));
    expect(store.queue()).toEqual(arr('queue').map(fromJson)); expect(store.inQueue(x)).toBe(arr('queue').some((q) => key(q) === key(x)));
    expect(store.history(live)).toEqual(arr(live ? 'hist_live' : 'hist_vod').map(fromJson)); expect(store.inHistory(x)).toBe(arr(live ? 'hist_live' : 'hist_vod').some((q) => key(q) === key(x)));
    expect(store.recBlocked(key(x))).toBe(strs('rec_block').includes(key(x)));
    expect(store.unstarted()(key(x))).toBe(!store.isWatched(x) && store.position(x) === 0);
    expect(store.accounts().map((a) => a.server)).toEqual(['http://x', 'http://a1x']);
  }
});
