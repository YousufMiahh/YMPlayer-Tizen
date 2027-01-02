// @vitest-environment jsdom
// Home, Netflix-style: a film / series card widens, then plays a muted preview inside it.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../js/api.js', () => ({
  seriesInfo: vi.fn(async () => ({ episodes: { 1: [{ id: '501', episode_num: 1, title: 'Pilot' }, { id: '502', episode_num: 2, title: 'Two' }] } })),
  playUrl: vi.fn((it) => `http://x/${it.type}/${it.id}`),
}));

vi.mock('../js/tmdb.js', async (real) => ({ ...(await real()), about: vi.fn(async () => null), detailsLine: () => 'Film' }));

import * as store from '../js/store.js';
import * as tmdb from '../js/tmdb.js';
import { createHomePeek, undress, _resetWides, AHEAD_AFTER_MS, WIDEN_AFTER_MS, DRESS_AFTER_MS, PLAY_AFTER_MS, FILM_START_MS, EPISODE_START_MS } from '../js/home-peek.js';

let av; let items;
function makeCard(it, shape = 'poster') {
  const b = document.createElement('button');
  b.className = `card ${shape}`;
  b.innerHTML = '<span class="art"><img src="x.jpg"></span><span class="title"></span>';
  items.set(b, it);
  document.body.appendChild(b);
  return b;
}

beforeEach(() => {
  localStorage.clear(); _resetWides();
  tmdb.about.mockReset(); tmdb.about.mockImplementation(async () => null);
  document.body.innerHTML = '<object id="av" hidden></object>';
  items = new Map();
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
  it('a film card widens straight away, then plays muted from 5 minutes in; moving off puts it back', async () => {
    const p = peekOf();
    const c = makeCard({ type: 'movie', id: '1', name: 'Heat' });
    c.focus(); p.focus(c);
    await vi.advanceTimersByTimeAsync(1);
    expect(c.classList.contains('peek')).toBe(true);
    await vi.advanceTimersByTimeAsync(DRESS_AFTER_MS);
    expect(c.querySelector('.peek-logo')).not.toBeNull(); // backdrop + logo layer (filled from TMDB when there is one)
    await vi.advanceTimersByTimeAsync(PLAY_AFTER_MS);
    expect(av.open).toHaveBeenCalledWith('http://x/movie/1');
    expect(av.seekTo).toHaveBeenCalledWith(FILM_START_MS, expect.any(Function), expect.any(Function));
    expect(av.play).toHaveBeenCalled();
    expect(p.playing).toBe(true);
    const other = makeCard({ type: 'movie', id: '2', name: 'Ronin' });
    other.focus(); p.focus(other);
    expect(c.classList.contains('peek')).toBe(false);
    expect(c.querySelector('.peek-logo')).toBeNull();
    expect(p.playing).toBe(false);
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
    await vi.advanceTimersByTimeAsync(WIDEN_AFTER_MS + PLAY_AFTER_MS + 10);
    expect(av.seekTo).toHaveBeenLastCalledWith(754000, expect.any(Function), expect.any(Function));
    const s = makeCard({ type: 'series', id: '7', name: 'Dark' });
    s.focus(); p.focus(s);
    await vi.advanceTimersByTimeAsync(WIDEN_AFTER_MS + PLAY_AFTER_MS + 10);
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
    expect(ch.classList.contains('peek')).toBe(false);
    store.setHomePreviews(0);
    const c = makeCard({ type: 'movie', id: '1', name: 'Heat' });
    c.focus(); p.focus(c);
    await vi.advanceTimersByTimeAsync(5000);
    expect(c.classList.contains('peek')).toBe(false);
    expect(av.open).not.toHaveBeenCalled();
  });

  describe('the wide picture', () => {
    const film = (id) => ({ type: 'movie', id, name: `Film ${id}` });
    const art = (id) => ({ backdrop: `http://t/${id}.jpg`, logo: null, overview: 'x', cert: '' });
    const arrive = (img) => img.onload(); // jsdom fetches no pictures
    let asked;
    /** A row of five; the arrows lead to the next and the one before. */
    function row() {
      asked = [];
      tmdb.about.mockImplementation(async (it) => { asked.push(it.id); return art(it.id); });
      const cards = ['1', '2', '3', '4', '5'].map((id) => makeCard(film(id)));
      const p = createHomePeek({ itemOf: (c) => items.get(c) || null, folds: true, near: (c) => [c.nextElementSibling, c.previousElementSibling] });
      return { p, cards, go: (c, quick) => { c.focus(); p.focus(c, quick); } };
    }

    it('has the card\'s own picture under it from the first moment, and fades in when it arrives', async () => {
      const { cards: [c], go } = row();
      go(c);
      expect(c.classList.contains('peek')).toBe(true); // the poster fills the widened card (home.css)
      const back = c.querySelector('.peek-back');
      expect(back.classList.contains('shown')).toBe(false);
      expect(c.querySelector('.art').firstElementChild.getAttribute('src')).toBe('x.jpg');
      await vi.advanceTimersByTimeAsync(1500); // a slow answer
      expect(back.classList.contains('shown')).toBe(false);
      arrive(back); await vi.advanceTimersByTimeAsync(0);
      expect(back.classList.contains('shown')).toBe(true);
    });

    it('is got ready for the cards next to the one you rest on, and is in place the moment you move there', async () => {
      const made = []; const create = document.createElement.bind(document);
      const spy = vi.spyOn(document, 'createElement').mockImplementation((t) => { const e = create(t); if (t === 'img') made.push(e); return e; });
      const { cards, go } = row();
      go(cards[1]); await vi.advanceTimersByTimeAsync(AHEAD_AFTER_MS - 1);
      expect(asked).toEqual(['2']); // nothing for the others until the row has settled
      await vi.advanceTimersByTimeAsync(2);
      expect(asked).toEqual(['2', '3', '1']);
      arrive(made.find((i) => i.src === 'http://t/3.jpg')); await vi.advanceTimersByTimeAsync(0);
      go(cards[2]); await Promise.resolve(); await Promise.resolve();
      expect(cards[2].querySelector('.peek-back.shown').src).toBe('http://t/3.jpg');
      expect(asked).toHaveLength(3); // not asked for again
      spy.mockRestore();
    });

    it('nothing is fetched for cards you run straight past', async () => {
      const { cards, go } = row();
      for (const c of cards) { go(c, true); await vi.advanceTimersByTimeAsync(100); }
      expect(asked).toEqual([]);
      await vi.advanceTimersByTimeAsync(WIDEN_AFTER_MS);
      expect(asked).toEqual(['5']);
    });

    it('a picture that failed is asked for again next time; only so many are kept', async () => {
      const { cards, go } = row();
      go(cards[0]); await vi.advanceTimersByTimeAsync(0);
      cards[0].querySelector('.peek-back').onerror(); await vi.advanceTimersByTimeAsync(0);
      go(cards[4]); go(cards[0]); await vi.advanceTimersByTimeAsync(0);
      expect(asked.filter((x) => x === '1')).toHaveLength(2);
      const more = Array.from({ length: 20 }, (_, i) => makeCard(film(`m${i}`)));
      for (const c of more) { go(c); await vi.advanceTimersByTimeAsync(0); }
      asked.length = 0;
      go(more[18]); go(cards[0]); await vi.advanceTimersByTimeAsync(0);
      expect(asked).toEqual(['1']); // the last ones are still there, the first has made way
    });

    it('a card you leave keeps its picture while it closes, then is a plain poster again', async () => {
      const { cards, go } = row();
      go(cards[0]); await vi.advanceTimersByTimeAsync(0);
      go(cards[1]);
      expect(cards[0].classList.contains('peek')).toBe(false);
      expect(cards[0].classList.contains('peek-out')).toBe(true);
      undress(cards[0]);
      expect(cards[0].className).toBe('card poster');
      expect(cards[0].querySelector('.peek-back')).toBeNull();
    });
  });
});
