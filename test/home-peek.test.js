// @vitest-environment jsdom
// Home, Netflix-style: the film / series you're on is in the big card, then plays a muted preview inside it.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../js/api.js', () => ({
  seriesInfo: vi.fn(async () => ({ episodes: { 1: [{ id: '501', episode_num: 1, title: 'Pilot' }, { id: '502', episode_num: 2, title: 'Two' }] } })),
  playUrl: vi.fn((it) => `http://x/${it.type}/${it.id}`),
}));

vi.mock('../js/tmdb.js', async (real) => ({ ...(await real()), about: vi.fn(async () => null), detailsLine: () => 'Film' }));

import * as store from '../js/store.js';
import * as tmdb from '../js/tmdb.js';
import { createHomePeek, _resetWides, AHEAD_AFTER_MS, STOP_AFTER_MS, DETAILS_AFTER_MS, PLAY_AFTER_MS, FILM_START_MS, EPISODE_START_MS } from '../js/home-peek.js';

let av; let items; let row;
const big = () => row.querySelector('.big'); const faces = () => [...row.querySelectorAll('.big .face')];
const title = () => big().querySelector('.title').textContent; const pic = () => faces().pop()?.querySelector('.pic')?.getAttribute('src');
function makeCard(it, shape = 'poster') {
  const b = document.createElement('button');
  b.className = `card ${shape}`;
  b.innerHTML = `<span class="art"><img src="${it.icon || 'x.jpg'}"></span><span class="title"></span>`;
  for (const [k, v] of [['complete', true], ['naturalWidth', 200]]) Object.defineProperty(b.querySelector('img'), k, { value: v });
  items.set(b, it);
  row.appendChild(b);
  return b;
}

beforeEach(() => {
  localStorage.clear(); _resetWides();
  tmdb.about.mockReset(); tmdb.about.mockImplementation(async () => null);
  document.body.innerHTML = '<object id="av" hidden></object>';
  items = new Map(); row = document.createElement('section'); row.className = 'home-row'; document.body.appendChild(row);
  av = {
    open: vi.fn(), setListener: vi.fn(), setDisplayRect: vi.fn(), setStreamingProperty: vi.fn(),
    prepareAsync: vi.fn((ok) => ok()), play: vi.fn(), stop: vi.fn(), close: vi.fn(),
    seekTo: vi.fn((ms, ok) => ok()),
  };
  globalThis.webapis = { avplay: av };
  vi.useFakeTimers();
});
afterEach(() => { vi.useRealTimers(); delete globalThis.webapis; });

const peekOf = () => createHomePeek({ itemOf: (c) => items.get(c) || null });

describe('Home card previews', () => {
  it('a film is in the big card straight away, then plays muted from 5 minutes in; moving on shows the next', async () => {
    const p = peekOf();
    const c = makeCard({ type: 'movie', id: '1', name: 'Heat' });
    c.focus(); p.focus(c);
    await vi.advanceTimersByTimeAsync(1);
    expect(title()).toBe('Heat'); expect(pic()).toBe('x.jpg'); // its poster, until there's something wider
    await vi.advanceTimersByTimeAsync(PLAY_AFTER_MS);
    expect(av.open).toHaveBeenCalledWith('http://x/movie/1');
    expect(av.seekTo).toHaveBeenCalledWith(FILM_START_MS, expect.any(Function), expect.any(Function));
    expect(av.play).toHaveBeenCalled();
    expect(p.playing).toBe(true);
    const other = makeCard({ type: 'movie', id: '2', name: 'Ronin' });
    other.focus(); p.focus(other);
    expect(title()).toBe('Ronin'); expect(faces()).toHaveLength(1);
    expect(big().classList.contains('playing')).toBe(false); expect(p.playing).toBe(false);
    expect(document.documentElement.classList.contains('preview-on')).toBe(false);
    expect(av.close).not.toHaveBeenCalled(); // hidden at once; closed when you rest, not mid-move
    await vi.advanceTimersByTimeAsync(PLAY_AFTER_MS);
    expect(av.close).toHaveBeenCalled(); // before the next card's preview opens
    expect(av.close.mock.invocationCallOrder[0]).toBeLessThan(av.open.mock.invocationCallOrder[1]);
  });

  it('something you were watching plays from where you were; a series from its first episode', async () => {
    const p = peekOf();
    const m = { type: 'movie', id: '1', name: 'Heat' };
    store.setPosition(m, 754000);
    const c = makeCard(m);
    c.focus(); p.focus(c);
    await vi.advanceTimersByTimeAsync(STOP_AFTER_MS + PLAY_AFTER_MS + 10);
    expect(av.seekTo).toHaveBeenLastCalledWith(754000, expect.any(Function), expect.any(Function));
    const s = makeCard({ type: 'series', id: '7', name: 'Dark' });
    s.focus(); p.focus(s);
    await vi.advanceTimersByTimeAsync(STOP_AFTER_MS + PLAY_AFTER_MS + 10);
    expect(av.open).toHaveBeenLastCalledWith('http://x/episode/501');
    expect(av.seekTo).toHaveBeenLastCalledWith(EPISODE_START_MS, expect.any(Function), expect.any(Function));
  });

  it('On with sound: the TV is not muted, and moving off goes quiet at once', async () => {
    const setMute = vi.fn();
    globalThis.tizen = { tvaudiocontrol: { isMute: () => false, setMute } };
    av.pause = vi.fn();
    const show = async (p, id) => {
      const c = makeCard({ type: 'movie', id, name: 'Heat' });
      c.focus(); p.focus(c);
      await vi.advanceTimersByTimeAsync(PLAY_AFTER_MS + 10);
      return c;
    };
    const quiet = peekOf();
    await show(quiet, '1');
    expect(setMute).toHaveBeenCalledWith(true); // On (muted), the default
    quiet.release();
    setMute.mockClear(); av.pause.mockClear();
    store.setHomePreviews(2);
    const loud = peekOf();
    await show(loud, '2');
    expect(av.play).toHaveBeenCalledTimes(2);
    expect(setMute).not.toHaveBeenCalledWith(true);
    loud.leave();
    expect(av.pause).toHaveBeenCalledTimes(1);
    loud.release();
    delete globalThis.tizen;
  });

  it('channels are left alone, and Settings → Film & Series Previews turns it off', async () => {
    const p = peekOf();
    const ch = makeCard({ type: 'live', id: '9', name: 'BBC One' }, 'channel');
    ch.focus(); p.focus(ch);
    await vi.advanceTimersByTimeAsync(5000);
    expect(big()).toBeNull(); expect(p.wants(ch)).toBe(false);
    store.setHomePreviews(0);
    const c = makeCard({ type: 'movie', id: '1', name: 'Heat' });
    c.focus(); p.focus(c);
    await vi.advanceTimersByTimeAsync(5000);
    expect(big()).toBeNull(); expect(p.wants(c)).toBe(false);
    expect(av.open).not.toHaveBeenCalled();
  });

  describe('the wide picture', () => {
    const film = (id) => ({ type: 'movie', id, name: `Film ${id}`, icon: `p${id}.jpg` });
    const art = (id) => ({ backdrop: `http://t/${id}.jpg`, logo: null, overview: 'x', cert: '' });
    const arrive = (img) => img.onload(); // jsdom fetches no pictures
    let asked; let none = null;
    /** The <img>s made off to the side, to answer for. */
    const offPage = () => { const made = []; const create = document.createElement.bind(document); const spy = vi.spyOn(document, 'createElement').mockImplementation((t) => { const e = create(t); if (t === 'img') made.push(e); return e; }); return { find: (u) => made.find((i) => i.src === u), spy }; };
    /** A row of five; the arrows lead to the next and the one before. */
    function row5() {
      asked = [];
      tmdb.about.mockImplementation(async (it) => { asked.push(it.id); return art(it.id); });
      const cards = ['1', '2', '3', '4', '5'].map((id) => makeCard(film(id)));
      const p = createHomePeek({ itemOf: (c) => items.get(c) || null, none: (r) => { none = r; }, near: (c) => [c.nextElementSibling, c.previousElementSibling] });
      return { p, cards, go: (c, quick) => { c.focus(); p.focus(c, quick); } };
    }

    it('is the card\'s own picture from the first moment; the wide one goes over it when it arrives', async () => {
      const made = offPage(); const { cards: [c], go } = row5();
      go(c);
      expect(pic()).toBe('p1.jpg');
      await vi.advanceTimersByTimeAsync(1500); // a slow answer
      expect(pic()).toBe('p1.jpg');
      arrive(made.find('http://t/1.jpg')); await vi.advanceTimersByTimeAsync(0);
      expect(pic()).toBe('http://t/1.jpg');
      made.spy.mockRestore();
    });

    it('fades in over the last one, which goes only once it\'s covered', async () => {
      const anims = []; Element.prototype.animate = function animate(frames) { const a = { el: this, frames, cancel() {} }; anims.push(a); return a; };
      try {
        const { cards, go } = row5();
        go(cards[0]); go(cards[1]);
        expect(faces()).toHaveLength(2);
        expect(row.querySelectorAll('.words')).toHaveLength(1); expect(title()).toBe('Film 2'); // the old title goes at once
        const last = faces()[1]; const a = anims.find((x) => x.el === last);
        expect(a.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
        a.onfinish(); expect(faces()).toEqual([last]);
        for (const c of [cards[2], cards[3], cards[4], cards[3]]) go(c, true); // a key held down
        expect(faces().length).toBeLessThanOrEqual(3);
      } finally { delete Element.prototype.animate; }
    });

    it('is got ready for the cards next to the one you rest on, and is there the moment you move', async () => {
      const made = offPage(); const { cards, go } = row5();
      go(cards[1]); await vi.advanceTimersByTimeAsync(AHEAD_AFTER_MS - 1);
      expect(asked).toEqual(['2']); // nothing for the others until the row has settled
      await vi.advanceTimersByTimeAsync(2);
      expect(asked).toEqual(['2', '3', '1']);
      arrive(made.find('http://t/3.jpg')); await vi.advanceTimersByTimeAsync(0);
      go(cards[2]);
      expect(pic()).toBe('http://t/3.jpg'); expect(row.querySelector('.ri-sum').textContent).toBe('x'); // in the same frame, details and all
      expect(asked).toHaveLength(3); // not asked for again
      made.spy.mockRestore();
    });

    it('nothing is fetched for cards you run straight past', async () => {
      const { cards, go } = row5();
      for (const c of cards) { go(c, true); await vi.advanceTimersByTimeAsync(100); }
      expect(asked).toEqual([]);
      await vi.advanceTimersByTimeAsync(STOP_AFTER_MS);
      expect(asked).toEqual(['5']);
    });

    it('a picture that failed is asked for again next time; only so many are kept', async () => {
      const made = offPage(); const { cards, go } = row5();
      go(cards[0]); await vi.advanceTimersByTimeAsync(0);
      made.find('http://t/1.jpg').onerror(); made.spy.mockRestore(); await vi.advanceTimersByTimeAsync(0);
      go(cards[4]); go(cards[0]); await vi.advanceTimersByTimeAsync(0);
      expect(asked.filter((x) => x === '1')).toHaveLength(2);
      const more = Array.from({ length: 20 }, (_, i) => makeCard(film(`m${i}`)));
      for (const c of more) { go(c); await vi.advanceTimersByTimeAsync(0); }
      asked.length = 0;
      go(more[18]); go(cards[0]); await vi.advanceTimersByTimeAsync(0);
      expect(asked).toEqual(['1']); // the last ones are still there, the first has made way
    });

    it('a title there are no details for: the row is told, so it needs no room for them', async () => {
      const { p, cards, go } = row5();
      tmdb.about.mockImplementation(async () => null);
      expect(p.hasDetails(cards[0])).toBe(true); // as far as is known
      go(cards[0]); await vi.advanceTimersByTimeAsync(DETAILS_AFTER_MS);
      expect(none).toBe(row); expect(row.querySelector('.row-info')).toBeNull();
    });

    it('stays while a menu is open, and goes when you leave the row', async () => {
      const { p, cards, go } = row5();
      go(cards[0]); await vi.advanceTimersByTimeAsync(0);
      const b = big(); p.leave(); expect(big()).toBe(b);
      go(cards[0]); expect(big()).toBe(b); // back from it
      const bar = document.createElement('button'); document.body.appendChild(bar); bar.focus(); p.focus(bar);
      expect(big()).toBeNull();
    });
  });
});
