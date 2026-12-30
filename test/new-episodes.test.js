// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../js/api.js', async (orig) => ({ ...(await orig()), seriesInfo: vi.fn(), streams: vi.fn(async () => []) }));

import * as api from '../js/api.js';
import * as store from '../js/store.js';
import * as fresh from '../js/new-episodes.js';
import { cleanName } from '../js/tmdb.js';

const NOW = 1_800_000_000; const DAY = 86400;
const E = (num, added = 0) => ({ type: 'episode', id: `e${num}`, num: String(num), season: 1, parentId: '5', added });
const info = (n) => ({ info: {}, episodes: { 1: Array.from({ length: n }, (_, i) => ({ id: `e${i + 1}`, episode_num: i + 1, title: `Ep ${i + 1}`, container_extension: 'mp4', season: 1 })) } });
const SHOW = { type: 'series', id: '5', name: 'Dark' };

beforeEach(() => {
  localStorage.clear(); vi.clearAllMocks(); fresh._reset();
  store.saveAccount({ id: '', server: 'http://a.tv', user: 'ann', pass: 'p', ok: true });
});

describe('look()', () => {
  it('the first time, what is there is known, unless it came out by itself this week', () => {
    expect(fresh.look(null, [E(1), E(2)], 0, NOW).n).toEqual([]);
    expect(fresh.look(null, [E(1, NOW - 30 * DAY), E(2, NOW - DAY)], 0, NOW).n).toEqual(['e2']);
    expect(fresh.look(null, [E(1, NOW - DAY), E(2, NOW - DAY)], 0, NOW).n).toEqual([]); // the whole series just arrived
  });
  it('later, one past the last is new; it stays so until the next lot after two weeks', () => {
    const a = fresh.look(null, [E(1), E(2)], 0, NOW);
    const b = fresh.look(a, [E(1), E(2), E(3)], 1, NOW + DAY);
    expect(b.n).toEqual(['e3']);
    expect(fresh.look(b, [E(1), E(2), E(3), E(4)], 2, NOW + 3 * DAY).n).toEqual(['e3', 'e4']);
    expect(fresh.look(b, [E(1), E(2), E(3), E(4)], 2, NOW + 30 * DAY).n).toEqual(['e4']);
  });
});

describe('check()', () => {
  it('a favourite with a new episode gets the badge, until you start it', async () => {
    store.toggleFav(SHOW);
    api.seriesInfo.mockResolvedValue(info(2));
    expect(await fresh.check()).toBe(false);
    expect(await fresh.check()).toBe(false); // not again for three hours
    expect(api.seriesInfo).toHaveBeenCalledTimes(1);
    const seen = store.newEpisodes(); seen['5'].c -= 2 * DAY; store.setNewEpisodes(seen);
    fresh._reset();
    api.seriesInfo.mockResolvedValue(info(3));
    expect(await fresh.check()).toBe(true);
    expect(fresh.has(SHOW)).toBe(true);
    expect(fresh.is({ type: 'episode', id: 'e3', parentId: '5' })).toBe(true);
    expect(fresh.is({ type: 'episode', id: 'e2', parentId: '5' })).toBe(false);
    store.setPosition({ type: 'episode', id: 'e3', parentId: '5', name: 'Ep 3' }, 60000);
    expect(fresh.has(SHOW)).toBe(false);
  });
});

describe("the provider's tags come off a title before it's looked up", () => {
  it.each([['4K-OSN+ - Dune (2021)', 'Dune'], ['TOP - The Batman', 'The Batman'], ['D+ - Andor', 'Andor']])('%s', (a, b) => {
    const r = cleanName(a);
    expect(r.name || r.title || r[0]).toBe(b);
  });
});
