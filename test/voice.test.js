// Voice search: reading what the TV heard, and the words at the top of Audio & Subtitles.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { spokenQuery, termText, start } from '../js/voice.js';
import { router } from '../js/router.js';
import { quality } from '../js/player.js';

describe('voice search', () => {
  afterEach(() => { delete globalThis.webapis; router.reset(); });
  it('keeps only what to look for', () => {
    expect(spokenQuery('Search for The Bear on YM Player')).toBe('The Bear');
    expect(spokenQuery('find me gangs of london.')).toBe('gangs of london');
    expect(spokenQuery('BBC One')).toBe('BBC One');
    expect(spokenQuery('Play')).toBe('Play'); // nothing after it: that is the title
  });
  it('reads the words in whichever form they come', () => {
    const t = { voiceSearchTermList: [{ key: 'SEARCH_TERM_UTTERANCE', value: 'find Heat' }] };
    expect(termText(t)).toBe('find Heat');
    expect(termText({}, (x, f) => (f === 'SEARCH_TERM_TITLE' ? 'Heat' : 'find Heat'))).toBe('Heat');
    expect(termText({}, () => { throw new Error('no'); })).toBe('');
    expect(termText('Heat')).toBe('Heat');
  });
  it('opens Search with them, from anywhere but signing in', async () => {
    let cb; const listen = vi.fn(); const seen = [];
    globalThis.webapis = { voiceinteraction: { setCallback: (c) => { cb = c; }, listen } };
    const view = (name) => () => ({ mount: (r, p) => seen.push([name, p && p.query]), unmount() {} });
    router.init(document.createElement('div'));
    for (const n of ['login', 'home', 'search', 'player-vod']) router.register(n, view(n));
    expect(start()).toBe(true); expect(listen).toHaveBeenCalled();
    router.go('login'); expect(cb.onsearch('Heat')).toBe(false);
    router.resetTo('home'); router.go('player-vod');
    expect(cb.onupdatestate()).toBe('Player');
    expect(cb.onsearch('Search for Heat')).toBe(true);
    await new Promise((r) => setTimeout(r, 5));
    expect(router.current().name).toBe('search'); expect(router.stackDepth()).toBe(2);
    expect(seen[seen.length - 1]).toEqual(['search', 'Heat']);
    cb.ontitleselection('The Bear');
    await new Promise((r) => setTimeout(r, 5));
    expect(router.stackDepth()).toBe(2); expect(seen[seen.length - 1]).toEqual(['search', 'The Bear']);
  });
  it('does nothing on a TV without it, or that says no', () => {
    expect(start()).toBe(false);
    globalThis.webapis = { voiceinteraction: { setCallback() { throw new Error('SecurityError'); } } };
    expect(start()).toBe(false);
  });
});

it('names the picture quality, films without black bars included', () => {
  expect([[3840, 2160], [3840, 1600], [1920, 1088], [1920, 800], [1280, 720], [720, 576], [720, 480], [320, 240]].map((s) => quality(...s)))
    .toEqual(['4K', '4K', '1080p', '1080p', '720p', '576p', '480p', '240p']);
});
