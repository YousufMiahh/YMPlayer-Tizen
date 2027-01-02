// Looking cards up ahead of time: shared, a couple at a time, and never in the way of the card you're on.
import { it, expect, beforeEach } from 'vitest';
import * as tmdb from '../js/tmdb.js';

const card = (n) => ({ type: 'movie', id: String(n), name: `Film ${n}`, tmdb: String(n) });
const tick = () => new Promise((r) => setTimeout(r, 0));
let open; let asked;
beforeEach(() => {
  localStorage.clear(); tmdb._resetDetails(); open = []; asked = [];
  tmdb.setFetch((url) => new Promise((ok, no) => {
    const id = Number(/movie\/(\d+)/.exec(url)[1]); asked.push(id);
    open.push({ id, done: () => ok({ ok: true, json: async () => ({ overview: `About ${id}`, genres: [] }) }), fail: () => no(new Error('offline')) });
  }));
});
const finish = async (id) => { open.find((x) => x.id === id).done(); await tick(); };

it('two at once, the newest first; the card you land on goes straight away', async () => {
  const p = [1, 2, 3, 4, 5].map((n) => tmdb.about(card(n), { ahead: true }));
  await tick(); expect(asked).toEqual([1, 2]);
  const on = tmdb.about(card(3)); // already asked for ahead, still waiting its turn
  await tick(); expect(asked).toEqual([1, 2, 3]);
  const other = tmdb.about(card(9)); await tick(); expect(asked).toEqual([1, 2, 3, 9]);
  await finish(3); expect((await on).overview).toBe('About 3'); expect(await p[2]).toBe(await on);
  expect(asked).toEqual([1, 2, 3, 9]); // those two still hold their places
  await finish(1); expect(asked).toEqual([1, 2, 3, 9, 5]);
  await finish(2); await finish(5); await finish(4); await finish(9); await other;
  expect((await Promise.all(p)).map((d) => d.overview)).toEqual([1, 2, 3, 4, 5].map((n) => `About ${n}`));
  expect(asked.length).toBe(6);
});

it('asked for twice at once it is one request; known, it is there without waiting and the same', async () => {
  expect(tmdb.aboutNow(card(1))).toBeNull();
  const a = tmdb.about(card(1)); const b = tmdb.about(card(1)); await tick(); expect(asked).toEqual([1]);
  await finish(1); expect(await a).toBe(await b); expect(tmdb.aboutNow(card(1))).toBe(await a); expect(await tmdb.about(card(1))).toBe(await a);
});

it("one that failed ahead of time is tried again, and doesn't count as being offline", async () => {
  tmdb.state.failed = false;
  const p = tmdb.about({ type: 'movie', id: '8', name: 'Film 8', tmdb: '8' }, { ahead: true }); await tick();
  open[0].fail(); await p; expect(tmdb.state.failed).toBe(false); expect(tmdb.aboutNow(card(8))).toBeNull();
  const again = tmdb.about(card(8)); await tick(); open[open.length - 1].done(); expect((await again).overview).toBe('About 8');
});
