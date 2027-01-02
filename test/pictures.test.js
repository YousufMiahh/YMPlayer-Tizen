// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';

vi.mock('../js/tmdb.js', async (orig) => ({ ...(await orig()), MOVIE: 'movie', TV: 'tv', findId: vi.fn(async () => '7'), picture: vi.fn(async (k, id, wide) => `https://image.tmdb.org/t/p/${wide ? 'w780' : 'w342'}/${k}${id}.jpg`) }));
import * as tmdb from '../js/tmdb.js';
import * as pictures from '../js/pictures.js';

const text = readFileSync('assets/channel_logos.txt', 'utf8');
const map = pictures.parseLogos(text);
let img;
/** The server answers: urls containing one of `bad` fail. */
const answer = (bad = []) => { if (bad.some((b) => img.src.includes(b))) img.onerror?.(); else img.onload?.(); };
const step = (ms = 1) => vi.advanceTimersByTimeAsync(ms);
beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks(); pictures._reset(); pictures._setLogos(async () => text); document.body.innerHTML = '<img>'; img = document.querySelector('img'); });
afterEach(() => vi.useRealTimers());

describe('channel logos by name', () => {
  it.each([
    ['UK: BBC One FHD 50FPS', 'united-kingdom/'], ['BBC Two HD', 'united-kingdom/'], ['UK | ITV1 Granada', 'united-kingdom/'],
    ['Channel 4 +1', 'united-kingdom/'], ['US: CNN HD', 'united-states/'],
  ])('%s', (name, at) => { expect(pictures.logoPath(map, name)).toMatch(new RegExp(`^${at}`)); });
  it('is never a guess', () => { for (const n of ['', 'X', 'Some Made Up Channel', '24/7 Friends', 'FR: BBC One']) expect(pictures.logoPath(map, n)).toBeNull(); });
  it('regions share the logo, numbers and words match', () => {
    expect(pictures.logoPath(map, 'BBC One London')).toBe(pictures.logoPath(map, 'UK: BBC 1 HD'));
    expect(pictures.logoKey('BBC One FHD 50FPS')).toBe('bbc1');
    expect(pictures.logoKey('Channel 4 +1')).toBe('channel4plus1');
  });
});

describe('loading', () => {
  it("TMDB's own posters are asked for at the size they are shown; others are left alone", () => {
    expect(pictures.sized('https://image.tmdb.org/t/p/w600_and_h900_bestv2/a.jpg')).toBe('https://image.tmdb.org/t/p/w342/a.jpg');
    expect(pictures.sized('http://image.tmdb.org/t/p/original/a.jpg', true)).toBe('http://image.tmdb.org/t/p/w780/a.jpg');
    expect(pictures.sized('http://my.tv/images/a.jpg')).toBe('http://my.tv/images/a.jpg');
  });
  it('a poster that fails is replaced by TMDB\'s', async () => {
    const ok = vi.fn();
    pictures.load(img, 'http://my.tv/a.jpg', { type: 'movie', name: 'Heat' }, { ok });
    answer(['my.tv']); await step();
    expect(img.src).toBe('https://image.tmdb.org/t/p/w342/movie7.jpg');
    answer(); await step();
    expect(ok).toHaveBeenCalledTimes(1);
    expect(pictures.report()).toBe("1 loaded, 1 failed, 1 from the backup (TMDB, channel logos). Last problem: my.tv: couldn't load the picture");
  });
  it('a channel with no logo at all gets the collection\'s; an episode its series\' picture', async () => {
    pictures.load(img, '', { type: 'live', name: 'UK: BBC One HD' }); await step(pictures.PASS_MS);
    expect(img.src).toMatch(/^https:\/\/raw\.githubusercontent\.com\/tv-logo\/tv-logos\/[0-9a-f]{40}\/countries\/united-kingdom\/.+\.png$/);
    pictures.load(img, null, { type: 'episode', name: 'Pilot', parentName: 'Lost' }, { wide: true }); await step(pictures.PASS_MS);
    expect(tmdb.findId).toHaveBeenLastCalledWith('tv', 'Lost', undefined);
    expect(img.src).toContain('/w780/');
  });
  it('a server that keeps failing isn\'t waited for: straight to the backup', async () => {
    for (let i = 0; i < pictures.DOWN_AFTER; i++) { pictures.load(img, `http://my.tv/${i}.jpg`, { type: 'movie', name: 'Heat' }); answer(['my.tv']); await step(); answer(); await step(); }
    pictures.load(img, 'http://my.tv/x.jpg', { type: 'movie', name: 'Heat' }); await step(pictures.PASS_MS);
    expect(img.src).toContain('image.tmdb.org');
  });
  it('nothing found: emptied, and tried again later while it is on screen', async () => {
    tmdb.picture.mockResolvedValueOnce(null);
    const none = vi.fn();
    pictures.load(img, 'http://my.tv/a.jpg', { type: 'movie', name: 'Heat' }, { none });
    answer(['my.tv']); await step();
    expect(img.hasAttribute('src')).toBe(false); expect(none).toHaveBeenCalled();
    await step(pictures.RETRY_MS);
    expect(img.src).toBe('http://my.tv/a.jpg');
    tmdb.picture.mockClear(); img.remove(); answer(['my.tv']); await step(pictures.RETRY_MS * 5);
    expect(tmdb.picture).not.toHaveBeenCalled(); // off the screen: nothing more is looked up
  });
  it('an <img> given to something else ignores the first answer', async () => {
    const ok = vi.fn();
    pictures.load(img, 'http://a/1.jpg', null, { ok }); const first = img.onload;
    pictures.load(img, 'http://a/2.jpg', null); first(); await step();
    expect(ok).not.toHaveBeenCalled(); expect(img.src).toBe('http://a/2.jpg');
  });
});

describe('a few at a time', () => {
  const cellOf = (n) => { const c = document.createElement('div'); const im = document.createElement('img'); c.appendChild(im); document.body.appendChild(c); c._img = im; c._pic = (over) => pictures.load(im, `http://my.tv/${n}.jpg`, null, { over }); return c; };
  const asked = (l) => l.filter((c) => c._img.hasAttribute('src')).length;
  it('everything on the screen at once; the others take turns; what is gone gives up its place', async () => {
    const seen = [1, 2, 3].map(cellOf); const rest = Array.from({ length: 20 }, (_, i) => cellOf(10 + i));
    const feed = pictures.createFeed(); feed.want(seen, rest);
    expect(asked(seen)).toBe(3); expect(asked(rest)).toBe(pictures.AT_ONCE - 3);
    seen[0]._img.onload(); await step();
    expect(asked(rest)).toBe(pictures.AT_ONCE - 2);
    pictures.clear(rest[0]._img); await step();
    expect(rest[0]._img.hasAttribute('src')).toBe(false);
    expect(asked(rest)).toBe(pictures.AT_ONCE - 2); // the next took its place
    await step(pictures.SLOT_MS); // a server that doesn't answer doesn't hold up the rest
    expect(asked(rest)).toBeGreaterThan(pictures.AT_ONCE);
    feed.stop();
  });
  it('nothing but what is on the screen while the page moves into place', async () => {
    const seen = [cellOf(1)]; const rest = [cellOf(2)]; const feed = pictures.createFeed();
    feed.calm(400); feed.want(seen, rest);
    expect([asked(seen), asked(rest)]).toEqual([1, 0]);
    await step(400); expect(asked(rest)).toBe(1);
  });
});
