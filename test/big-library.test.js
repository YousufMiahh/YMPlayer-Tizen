// The quicker ways through the library give exactly what the plain ones did, on a library the size of a
// real one with names as messy as providers make them. The plain versions are written out here.
import { describe, it, expect, beforeAll, vi } from 'vitest';
import * as fx from '../tools/shots/fixtures.mjs';
import * as repo from '../js/repo.js';
import * as match from '../js/match.js';
import * as top10 from '../js/top10.js';
import * as recs from '../js/recs.js';
import * as filters from '../js/filters.js';
import * as store from '../js/store.js';
import * as api from '../js/api.js';
import * as quiet from '../js/quiet.js';
import { key } from '../js/item.js';

let seed = 11; const rnd = (n) => { seed = (seed * 1664525 + 1013904223) >>> 0; return Math.floor((seed / 4294967296) * n); };
const DRESS = [(n) => n, (n) => `EN - ${n}`, (n) => `UK: ${n} (2022)`, (n) => `${n} [4K]`, (n) => `|FR| ${n}`, (n) => `${n}: Season 2`, (n, i) => `${n} ${i % 90}`, (n) => n.replace(' ', ' (2020) '),
  (n) => n.replace(/e/g, 'é'), (n) => n.toUpperCase(), (n) => `4K-OSN+ - ${n}`, (n) => `${n} مسلسل`, (n) => n.replace(' ', '-'), (n) => `${n} (Director's Cut) part two`];
const big = (src, type, total) => Array.from({ length: total }, (_, i) => {
  const s = src[i % src.length];
  const it = { type, id: String(i), name: DRESS[rnd(DRESS.length)](s.name, i), categoryId: [String(rnd(200)), undefined][i % 97 === 0 ? 1 : 0], added: [1.7e9 - rnd(4000), String(1.7e9 - rnd(400000)), undefined, 'junk'][rnd(20) < 17 ? rnd(2) : 2 + rnd(2)] };
  if (i % 3) it.info = `${['Drama', 'Crime, Thriller', 'Comedy / Romance', ''][rnd(4)]}  ·  ★ ${rnd(100) / 10}`;
  return it;
});
let movies; let series; let live;
beforeAll(() => { movies = big(fx.movies, 'movie', 40000); series = big(fx.series, 'series', 10000); live = big(fx.live, 'live', 15000); });
const same = (a, b) => { expect(a.length).toBe(b.length); for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) throw new Error(`differs at ${i}: ${JSON.stringify(a[i])} / ${JSON.stringify(b[i])}`); };

describe('the same answers as the plain way', () => {
  it('Recently Added', async () => {
    for (const l of [movies, series, live, movies.slice(0, 90), []]) {
      const plain = [...l].sort((a, b) => (Number(b.added) || 0) - (Number(a.added) || 0));
      for (const n of [1, 24, 300, 1000, 50000]) same(await repo.newest(l, n), plain.slice(0, n));
    }
  });

  it('search: every length, one letter more at a time', async () => {
    const plain = (all, text, max) => {
      const q = match.query(text); const hits = [];
      if (!q.usable) return [];
      all.forEach((it, i) => { const s = match.score(it, q); if (s > 0) hits.push({ it, s, i, n: match.compact(it).length }); });
      hits.sort((a, b) => (b.s - a.s) || (a.n - b.n) || (a.i - b.i));
      return hits.map((h) => h.it).slice(0, max);
    };
    for (const l of [movies, live]) for (const whole of ['the', 'silent hor', 'uk 4k', 'é', 'sport 1', 'مسلسل', 'zzzz', 'spiderman']) {
      let last = null;
      for (let n = 1; n <= whole.length; n++) {
        const t = whole.slice(0, n); const want = plain(l, t, 40); const keep = [];
        same(match.rank(l, t, 40), want);
        same(await match.rankAsync(last && match.narrows(last.t, t) ? last.keep : l, t, 40, { keep }), want);
        if (n === whole.length) same(await match.rankAsync(l, t, 120), plain(l, t, 120));
        last = { t, keep };
      }
    }
  });

  it('Top 10 and recommendations matched to the library', async () => {
    for (const l of [movies, series]) for (let round = 0; round < 12; round++) {
      const src = l === movies ? fx.movies : fx.series;
      const titles = Array.from({ length: 1 + rnd(60) }, () => DRESS[rnd(DRESS.length)](src[rnd(src.length)].name, rnd(99))).concat(['Nothing Like It', '', 'It', 'The']);
      const a = top10.match(titles, l); same(await top10.matchAsync(titles, l), a);
      expect(round || a.length).toBeTruthy();
    }
    const odd = [{ id: '1', type: 'movie' }, { id: '2', type: 'movie', name: 1917 }, { id: '3', type: 'movie', name: '(x)' }];
    same(await top10.matchAsync(['1917', 'x'], odd), top10.match(['1917', 'x'], odd));
  });

  it('Recommended for You by genre', () => {
    const watched = [series[1], series[2], series[4]];
    const genres = (i) => String(i).split(/·|,|\/|&/).map((p) => p.trim().toLowerCase()).filter((t) => t !== '' && !t.startsWith('★') && t.length < 30);
    const rating = (i) => { const at = i == null ? -1 : String(i).indexOf('★'); const n = at < 0 ? 0 : Number.parseFloat(String(i).slice(at + 1).trim().split(/\s/)[0]); return Number.isFinite(n) ? n : 0; };
    const want = new Set(watched.flatMap((w) => (w.info == null ? [] : genres(w.info)))); const seen = new Set(watched.map(key));
    const plain = series.filter((s) => !seen.has(key(s)) && s.info != null && genres(s.info).some((g) => want.has(g))).sort((a, b) => rating(b.info) - rating(a.info));
    expect(plain.length).toBeGreaterThan(100);
    same(recs.byGenre(series, watched), plain.slice(0, recs.MAX_ITEMS));
  });

  it('categories and hidden ones', async () => {
    localStorage.clear(); store.saveAccount({ id: '', server: 'http://a', user: 'u', pass: 'p', ok: true }); store.setCurrent('');
    const b = repo._backend(); const cats = Array.from({ length: 200 }, (_, i) => ({ type: 'cat', id: String(i), name: `${['FR | ', 'UK: ', ''][i % 3]}Cat ${i}` }));
    b.put(repo.fileName('movie', 'all'), movies); b.put(repo.fileName('movie', 'cats'), cats);
    const first = await repo.streams('movie', '5'); // before they're sorted out, and after
    same(first, movies.filter((m) => m.categoryId === '5'));
    await vi.waitFor(async () => { const t0 = performance.now(); for (const c of ['6', '7', '8', '9']) repo.streams('movie', c); expect(performance.now() - t0).toBeLessThan(1); }, { timeout: 20000, interval: 300 });
    for (const c of ['11', '12', '199', 'nope']) same(await repo.streams('movie', c), movies.filter((m) => m.categoryId === c));
    filters.setHiddenTags(['FR']); filters.setCategoryHidden('movie', '4', true);
    const gone = (own) => movies.filter((m) => m.categoryId == null || !(Number(m.categoryId) % 3 === 0 || (own && m.categoryId === '4')));
    for (let i = 0; i < 2; i++) { same(await filters.items('movie', movies), gone(true)); same(await filters.searchItems('movie', movies), gone(false)); }
    expect(await filters.items('movie', movies)).toBe(await filters.items('movie', movies));
    filters.setCategoryHidden('movie', '4', false);
    same(await filters.items('movie', movies), gone(false));
  }, 30000);
});

describe('reading what arrives', () => {
  it("Netflix's file, however it is cut up", () => {
    const head = ['country_name\tcountry_iso2\tweek\tcategory\tweekly_rank\tshow_title', 'country_name\tweek\tcategory\tweekly_rank\tshow_title'];
    for (let round = 0; round < 60; round++) {
      const iso = round % 2; const lines = [head[iso]];
      for (let i = 0; i < 300; i++) {
        const gb = rnd(4) === 0; const c = gb ? 'United Kingdom' : ['France', 'The GB\tx', ''][rnd(8) ? 0 : 1 + rnd(2)];
        lines.push([...(iso ? [c] : rnd(9) ? [c, gb ? 'GB' : 'FR'] : ['GB', 'GB']), `2026-10-${10 + rnd(4)}`, ['Films (English)', 'TV'][rnd(2)], rnd(20) ? 1 + rnd(10) : 'x', `Title ${rnd(99)}${rnd(30) ? '' : ' United Kingdom'}`].join('\t'));
        if (!rnd(40)) lines.push('');
      }
      const text = lines.join(round % 3 ? '\n' : '\r\n') + (round % 4 ? '\n' : '');
      // plainly: every line looked at
      const films = new Map(); const tv = new Map(); let best = '';
      for (const l of text.split(/\r?\n/).slice(1)) {
        const f = l.split('\t'); const o = iso ? 1 : 2;
        if (f.length <= o + 3 || !(iso ? f[0].toLowerCase() === 'united kingdom' : f[1] === 'GB')) continue;
        if (f[o] < best) continue;
        if (f[o] > best) { best = f[o]; films.clear(); tv.clear(); }
        if (/^\d+$/.test(f[o + 2])) (f[o + 1].startsWith('Films') ? films : tv).set(Number(f[o + 2]), f[o + 3]);
      }
      const inOrder = (m) => [...m].sort((a, b) => a[0] - b[0]).map((x) => x[1]);
      const p = top10.parser();
      for (let i = 0; i < text.length;) { const n = round % 5 ? 1 + rnd(400) : text.length; p.push(text.slice(i, i + n)); i += n; }
      const d = p.end();
      expect([d.week, d.films, d.tv]).toEqual([best, inOrder(films), inOrder(tv)]);
    }
  });

  it("the provider's lists, however they are cut up, also when nobody is waiting", async () => {
    const list = movies.slice(0, 3000).map((m, i) => ({ stream_id: i, name: `${m.name} "q" \\ {[ é😀 ]}`, category_id: m.categoryId, added: m.added, nested: { a: [1, { b: ']' }] } }));
    const bytes = new TextEncoder().encode(`\uFEFF ${JSON.stringify(list)}`);
    for (const quietly of [false, true]) {
      let at = 0;
      vi.stubGlobal('fetch', async () => ({ ok: true, body: { getReader: () => ({ read: async () => { if (at >= bytes.length) return { done: true }; const n = 1 + rnd(60000); const value = bytes.slice(at, at + n); at += n; return { done: false, value }; }, cancel: async () => {} }) } }));
      const got = await api.streams('movie', null, quietly);
      vi.unstubAllGlobals();
      expect(got.map((g) => g.name)).toEqual(list.map((l) => l.name.trim()));
      expect(got.map((g) => g.categoryId)).toEqual(list.map((l) => l.category_id));
    }
    quiet._reset();
  });
});
