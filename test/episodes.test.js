// What an episode is called, and filling in what the provider left out from TMDB.
import { describe, it, expect } from 'vitest';
import { episodeTitle, listed, heading, playingTitle, fillEpisodes } from '../js/episodes.js';
import * as tmdb from '../js/tmdb.js';

describe('episode names', () => {
  it('takes the show and the number off the front, and knows when there is nothing else', () => {
    expect(episodeTitle('Gangs of London - S03E05 - Homecoming', '5', 'Gangs of London')).toBe('Homecoming');
    expect(episodeTitle('Gangs of London S03 E05', '5', 'Gangs of London')).toBe('Episode 5');
    expect(episodeTitle('Episode 05', '5', 'X')).toBe('Episode 5');
    expect(episodeTitle('Low Tide', '5', 'X')).toBe('Low Tide');
    expect(episodeTitle('Episode 23', '3', 'X')).toBe('Episode 23'); // counts on through the seasons
    expect(episodeTitle(null, '2', 'X')).toBe('Episode 2');
    expect(episodeTitle('1917', '4', 'X')).toBe('1917');
  });
  it('never says the number twice, or "null"', () => {
    const plain = { num: '8', name: 'Episode 8', season: 3 }; const named = { num: '8', name: 'Low Tide', season: 3 };
    expect([listed(plain), heading(plain), playingTitle(plain)]).toEqual(['Episode 8', 'Episode 8', 'S3: E8']);
    expect([listed(named), heading(named), playingTitle(named)]).toEqual(['8.  Low Tide', 'Episode 8  ·  Low Tide', 'S3: E8 “Low Tide”']);
    expect(playingTitle({ name: 'Low Tide', season: 2 })).toBe('S2: “Low Tide”');
    expect(playingTitle({ name: 'Low Tide' })).toBe('Low Tide');
  });
  it('fills in only what is missing', () => {
    const eps = [{ num: '1', name: 'Episode 1' }, { num: '2', name: 'Mine', plot: 'Mine', icon: 'mine' }, { num: '3', name: 'Episode 3' }];
    const x = (n) => ({ name: `Name ${n}`, overview: `About ${n}`, still: `s${n}` });
    expect(fillEpisodes(eps, { episodes: { 1: x('one'), 2: x('two') } })).toBe(true);
    expect(eps[0]).toEqual({ num: '1', name: 'Name one', plot: 'About one', icon: 's1'.replace('1', 'one') });
    expect(eps[1]).toEqual({ num: '2', name: 'Mine', plot: 'Mine', icon: 'mine' });
    expect(eps[2]).toEqual({ num: '3', name: 'Episode 3' });
    expect(fillEpisodes(eps, null)).toBe(false);
  });
  it('a season from TMDB: kept, empty when it has none, null when it cannot be reached', async () => {
    localStorage.clear();
    let n = 0;
    tmdb.setFetch(async (u) => { n += 1; expect(u).toContain('/tv/85021/season/3'); return { ok: true, json: async () => ({ overview: 'S', episodes: [{ episode_number: 1, name: 'A', overview: 'B', still_path: '/c.jpg' }] }) }; });
    const want = { overview: 'S', episodes: { 1: { name: 'A', overview: 'B', still: 'https://image.tmdb.org/t/p/w780/c.jpg' } } };
    expect(await tmdb.season('85021', 3)).toEqual(want);
    expect(await tmdb.season('85021', 3)).toEqual(want);
    expect(n).toBe(1);
    tmdb.setFetch(async () => ({ ok: false, status: 404 }));
    expect(await tmdb.season('85021', 9)).toEqual({ overview: '', episodes: {} });
    tmdb.setFetch(async () => { throw new Error('offline'); });
    expect(await tmdb.season('85021', 4)).toBe(null);
    tmdb.setFetch(null);
  });
});
