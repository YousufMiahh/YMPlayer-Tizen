#!/usr/bin/env node
// How smooth the app is, on a processor slowed to something like a TV's: drives it with the remote
// (quick presses, as when a key is held) and reports frames dropped and where the time went.
//   CHROME=… PICS=dir-of-jpegs node tools/shots/perf.mjs [throttle] [scene…]
import { chromium } from 'playwright-core';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startServer } from './server.mjs';
import * as fx from './fixtures.mjs';
import { seed, FAKE_AVPLAY } from './run.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const rate = Number(process.argv[2]) || 6; const only = process.argv.slice(3);
const dir = process.env.PICS;
const pics = dir ? readdirSync(dir).filter((f) => f.startsWith('p')).map((f) => readFileSync(`${dir}/${f}`)) : [];
const backs = dir ? readdirSync(dir).filter((f) => f.startsWith('b')).map((f) => readFileSync(`${dir}/${f}`)) : [];
const server = await startServer(0);
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--no-sandbox'] });
const cors = { 'Access-Control-Allow-Origin': '*' };

export async function openHome() {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  await ctx.route('**/*', (route) => {
    const u = new URL(route.request().url());
    const n = Number((u.pathname.match(/(\d+)\.\w+$/) || [])[1]) || 0;
    if (pics.length && u.pathname.startsWith('/art/')) // the test drawings are SVGs, which cost far more than a photo
      return route.fulfill({ contentType: 'image/jpeg', headers: cors, body: pics[n % pics.length] });
    if (u.hostname === '127.0.0.1' || u.protocol === 'data:' || u.protocol === 'blob:') return route.continue();
    if (u.hostname === 'www.netflix.com') return route.fulfill({ contentType: 'text/plain', headers: { ...cors, ETag: '"f"' }, body: fx.top10Tsv() });
    if (u.hostname === 'image.tmdb.org') return route.fulfill({ contentType: 'image/jpeg', headers: cors, body: (u.pathname.includes('/w780') ? backs : pics)[n % 24] });
    if (u.hostname === 'api.themoviedb.org') {
      const tv = u.pathname.includes('/tv'); let body = { results: [] };
      if (u.pathname.includes('/search/')) body = { results: [{ id: 1000 + (u.search.length * 7) % 90 }] };
      else if (u.pathname.includes('/recommendations')) body = u.searchParams.get('page') === '1' ? { results: (tv ? fx.series.slice(14, 34) : fx.movies.slice(84, 104)).map((x) => (tv ? { name: x.name } : { title: x.name })) } : body;
      else body = { poster_path: `/${u.pathname.length}3.jpg`, backdrop_path: '/4.jpg', genres: [{ name: 'Drama' }], release_date: '2021-01-01', first_air_date: '2021-01-01', number_of_seasons: 2, runtime: 118, overview: 'A long enough summary to fill two lines of text under the row, so the layout is the real one and not a short stand-in for it.', images: { backdrops: [{ file_path: `/${u.pathname.length}7.jpg` }], logos: [] }, release_dates: { results: [{ iso_3166_1: 'GB', release_dates: [{ certification: '15' }] }] }, content_ratings: { results: [{ iso_3166_1: 'GB', rating: '15' }] } };
      return route.fulfill({ contentType: 'application/json', headers: cors, body: JSON.stringify(body) });
    }
    return route.abort();
  });
  await ctx.addInitScript(FAKE_AVPLAY);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('  page error:', e.message));
  await page.goto(`${server.url}/index.html`);
  await seed(page, server.url, null, { watched: true, queue: true });
  await page.reload();
  await page.waitForSelector('.card:focus', { timeout: 15000 });
  return { ctx, page };
}

const keys = async (page, k, n, gap) => { for (let i = 0; i < n; i++) { await page.keyboard.press(k); await wait(gap); } };
const tab = async (page, n) => { await keys(page, 'ArrowUp', 8, 250); await keys(page, 'ArrowRight', n, 60); await wait(3000); await page.evaluate(() => { const c = [...document.querySelectorAll('.row-cell')]; (c[4] || c[0])?.focus(); }); await wait(500); };
const SCENES = {
  'home: start': { pre: async () => {}, run: async () => { await wait(4000); } },
  'home: along a row, stopping on each': { pre: async (p) => { await wait(5000); await keys(p, 'ArrowDown', 5, 500); await wait(1500); }, run: async (p) => { await keys(p, 'ArrowRight', 8, 900); } },
  'home: along a row, key held': { pre: async (p) => { await wait(5000); await keys(p, 'ArrowDown', 5, 500); await wait(1500); }, run: async (p) => { await keys(p, 'ArrowRight', 9, 110); await keys(p, 'ArrowLeft', 9, 110); await wait(500); } },
  'home: down and up the rows': { pre: async () => { await wait(5000); }, run: async (p) => { await keys(p, 'ArrowDown', 9, 350); await keys(p, 'ArrowUp', 9, 350); await wait(400); } },
  'movies: grid, key held': { pre: async (p) => { await wait(4000); await tab(p, 2); await keys(p, 'ArrowUp', 6, 200); await p.evaluate(() => document.querySelector('[data-current]').focus()); await keys(p, 'ArrowDown', 1, 400); await keys(p, 'ArrowDown', 3, 250); await wait(1200); await keys(p, 'ArrowRight', 1, 900); await wait(1500); if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT }); }, run: async (p) => { await keys(p, 'ArrowDown', 14, 130); await keys(p, 'ArrowUp', 14, 130); await wait(400); } },
  'live: channels, key held': { pre: async (p) => { await wait(4000); await tab(p, 1); await keys(p, 'ArrowDown', 1, 300); await keys(p, 'ArrowDown', 3, 250); await wait(1500); await keys(p, 'ArrowRight', 1, 600); }, run: async (p) => { await keys(p, 'ArrowDown', 25, 110); await keys(p, 'ArrowUp', 25, 110); await wait(400); } },
  'switch tabs': { pre: async (p) => { await wait(4000); await keys(p, 'ArrowUp', 8, 60); await wait(600); }, run: async (p) => { await keys(p, 'ArrowRight', 4, 1300); await keys(p, 'ArrowLeft', 4, 1300); } },
};

export const close = async () => { await browser.close(); await server.close(); };
if (process.argv[1] === fileURLToPath(import.meta.url)) {
console.log(`processor slowed ${rate}x`);
for (const [name, s] of Object.entries(SCENES)) {
  if (only.length && !only.some((o) => name.includes(o))) continue;
  const { ctx, page } = await openHome();
  const cdp = await ctx.newCDPSession(page);
  if (process.env.TRY_CSS) await page.addStyleTag({ content: process.env.TRY_CSS });
  if (process.env.TRY_JS) await page.evaluate(process.env.TRY_JS);
  await s.pre(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate });
  await cdp.send('Performance.enable');
  await page.evaluate(() => {
    const w = window; w.__k = [];
    w.addEventListener('keydown', (e) => { const t = e.timeStamp; requestAnimationFrame(() => setTimeout(() => w.__k.push(performance.now() - t))); }, true);
  });
  const m = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]));
  // the browser's own account of every frame (nothing added to the page: a counter there would
  // make it do a full frame's work even while only the graphics side is moving things)
  const cats = ['cc', 'benchmark', 'toplevel', 'viz', '__metadata', ...(process.env.TRACE ? ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'blink'] : [])];
  const t0 = Date.now();
  await browser.startTracing(page, { categories: cats });
  const a = await m(); await s.run(page); const b = await m();
  const buf = await browser.stopTracing(); const secs = (Date.now() - t0) / 1000;
  if (process.env.TRACE) writeFileSync(process.env.TRACE, buf);
  const ev = JSON.parse(buf.toString()).traceEvents;
  // while something moves the screen is redrawn every 16.7 ms: longer gaps are frames you'd miss
  const swaps = ev.filter((x) => x.name === 'Display::DrawAndSwap').map((x) => x.ts / 1000).sort((x, y) => x - y);
  let shown = 0; let smooth = 0; let hold = 0; let worst = 0;
  for (let i = 1; i < swaps.length; i++) {
    const gap = swaps[i] - swaps[i - 1];
    if (gap > 200) continue; // nothing was moving
    const miss = Math.max(0, Math.round(gap / 16.7) - 1);
    shown++; smooth += miss; if (miss > 1) hold++; worst = Math.max(worst, miss);
  }
  const { k, dom, imgs } = await page.evaluate(() => ({ k: window.__k, dom: document.querySelectorAll('*').length, imgs: [...document.images].filter((i) => i.naturalWidth).length }));
  k.sort((x, y) => x - y);
  const d = (n) => ((b[n] - a[n]) * 1000).toFixed(0);
  console.log(`\n${name}\n  dropped ${smooth} of ${shown + smooth} moving frames (${(100 * smooth / (shown + smooth || 1)).toFixed(0)}%), ${hold} stalls, longest ${worst} frames`
    + `\n  key→picture median ${(k[k.length >> 1] || 0).toFixed(0)} worst ${(k[k.length - 1] || 0).toFixed(0)}ms`
    + `\n  busy ${d('TaskDuration')} of ${(secs * 1000).toFixed(0)}ms  script ${d('ScriptDuration')}  layout ${d('LayoutDuration')} (${b.LayoutCount - a.LayoutCount})  style ${d('RecalcStyleDuration')} (${b.RecalcStyleCount - a.RecalcStyleCount})  nodes ${dom} pictures loaded ${imgs}`);
  await ctx.close();
}
await close();
}
