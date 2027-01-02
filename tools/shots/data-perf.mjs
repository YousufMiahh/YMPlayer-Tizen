#!/usr/bin/env node
// What the data side (library, search, sync, storage…) does to the main thread: runs each job in the
// real app on a slowed processor and lists how long it held things up in one go.
//   BIG=1 CHROME=… node tools/shots/data-perf.mjs [throttle] [job…]     (PROF=1: and which functions took the time)
import { browserTasks, openHome, close } from './perf.mjs';

const rate = Number(process.argv[2]) || 6; const only = process.argv.slice(3);
// PROF=1 also lists, for each long hold, what the page was doing in it
const J = {
  'read favourites, watched, history 50 times': async () => {
    const s = await import('/js/store.js'); const n = await import('/js/new-episodes.js');
    const f = { type: 'movie', id: '5100' };
    for (let i = 0; i < 50; i++) { s.isFav(f); s.isWatched(f); s.watchedKeys(); s.favs('movie'); s.history(false); s.position(f); n.seriesWithNew(); s.isUpNext(f); }
  },
  'home rows': async () => { const h = await import('/js/home-rows.js'); const r = h.localRows(); r.forEach((x) => x.items.forEach((i) => h.cwCard(i))); },
  'sync: first': async () => { const s = await import('/js/sync.js'); localStorage.removeItem('sync_keys'); await s.syncNow(); },
  'sync: after a change': async () => { const s = await import('/js/sync.js'); await s.syncNow(); const st = await import('/js/store.js'); st.toggleFav({ type: 'movie', id: '5101', name: 'x' }); await s.syncNow(); },
  'sync: nothing changed': async () => { const s = await import('/js/sync.js'); for (let i = 0; i < 4; i++) await s.syncNow(); await new Promise((r) => setTimeout(r, 300)); performance.mark('go'); await s.syncNow(); },
  'load the saved library': async () => { const r = await import('/js/repo.js'); r.clear(); await new Promise((ok) => setTimeout(ok, 300)); performance.mark('go'); await r.warmUp(); await r.preload(); },
  'refresh the library': async () => { const r = await import('/js/repo.js'); await r.refreshAll(); },
  'recently added': async () => { const r = await import('/js/repo.js'); await r.preload(); r.setOnUpdated(null); await r.downloadType('movie'); await new Promise((ok) => setTimeout(ok, 300)); performance.mark('go'); const h = await import('/js/home-rows.js'); await h.recentlyAdded('movie'); },
  'categories, one after another': async () => { const b = await import('/js/browse.js'); const r = await import('/js/repo.js'); await r.streams('movie'); for (let i = 200; i < 222; i++) { await b.categoryItems('movie', String(i)); await new Promise((ok) => setTimeout(ok, 50)); } },
  'All, with hidden categories': async () => { const r = await import('/js/repo.js'); const b = await import('/js/browse.js'); await r.streams('movie'); await new Promise((ok) => setTimeout(ok, 300)); performance.mark('go'); await b.categoryItems('movie', '#all'); await b.visibleCategories('movie'); const f = await import('/js/filters.js'); f.changed(); await f.items('movie', await r.streams('movie')); },
  'search, letter by letter': async () => { const m = await import('/js/views/search.js'); const r = await import('/js/repo.js'); await r.preload(); const last = {}; for (const q of ['ho', 'hor', 'hori', 'th', 'the']) { await Promise.all(['live', 'movie', 'series'].map((t) => m.rankSection(t, q, 40, undefined, null, last))); await new Promise((ok) => setTimeout(ok, 120)); } },
  'top 10 and recommendations': async () => { const t = await import('/js/top10.js'); const r = await import('/js/repo.js'); await r.preload(); const c = await import('/js/recs.js'); c._reset(); await t.matchAsync(['Silent Horizon', 'Lost Empire', 'Iron River', 'Broken Tide', 'Wild Echo'], r.cached('movie')); await c.rows(); },
};

export async function main() {
  console.log(`processor slowed ${rate}x; tasks over 8 ms on the main thread`);
  const { ctx, page } = await openHome();
  const cdp = await ctx.newCDPSession(page);
  await page.waitForTimeout(9000);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate });
  const report = (name, { tasks, wall }) => {
    const long = tasks.filter((d) => d > 8).sort((a, b) => b - a);
    console.log(`${name.padEnd(46)} longest ${String(Math.round(tasks.reduce((a, b) => Math.max(a, b), 0))).padStart(5)} ms   over 8 ms: ${String(long.length).padStart(3)}, ${String(Math.round(long.reduce((a, b) => a + b, 0))).padStart(5)} ms   busy ${String(Math.round(tasks.reduce((a, b) => a + b, 0))).padStart(5)}   took ${Math.round(wall)} ms`);
  };
  for (const [name, fn] of Object.entries(J)) {
    if (only.length && !only.some((o) => name.includes(o))) continue;
    try {
      if (process.env.PROF) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 500 }); await cdp.send('Profiler.start'); }
      report(name, await browserTasks(page, fn));
      if (process.env.PROF) {
        const { profile } = await cdp.send('Profiler.stop'); const self = {}; const at = Object.fromEntries(profile.nodes.map((n) => [n.id, n.callFrame]));
        profile.samples.forEach((id, i) => { const f = at[id]; const k = `${f.functionName || '(anon)'} ${f.url.split('/').pop()}:${f.lineNumber + 1}`; self[k] = (self[k] || 0) + profile.timeDeltas[i] / 1000; });
        console.log(Object.entries(self).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => `   ${v.toFixed(0).padStart(6)} ms  ${k}`).join('\n'));
      }
    } catch (e) { console.log(name, 'failed:', e.message.split('\n')[0]); }
  }
  if (!only.length || only.some((o) => 'start'.includes(o))) {
    report('start: the first 10 s', await browserTasks(page, null, async () => { await page.reload(); await page.waitForTimeout(10000); }));
  }
  await close();
}
await main();
