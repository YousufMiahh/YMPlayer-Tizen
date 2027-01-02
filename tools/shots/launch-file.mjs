#!/usr/bin/env node
// Opens the app from a file, as a TV does, three times: what's kept, and what the second and third launch ask the network for.
// Once as on the TV (pictures may be read), once as where they may not (READ=0: no CORS).   CHROME=… PICS=… [READ=0] node tools/shots/launch-file.mjs
import http from 'node:http';
import { chromium } from 'playwright-core';
import { readdirSync, readFileSync, mkdtempSync } from 'node:fs';
import { startServer, USER, PASS } from './server.mjs';
import * as fx from './fixtures.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const read = process.env.READ !== '0'; const home = new URL('../../', import.meta.url).href;
const pics = readdirSync(process.env.PICS).map((f) => readFileSync(`${process.env.PICS}/${f}`));
const server = await startServer(0);
const ctx = await chromium.launchPersistentContext(mkdtempSync('/tmp/ymfile-'), { executablePath: process.env.CHROME, viewport: { width: 1920, height: 1080 },
  args: ['--no-sandbox', '--allow-file-access-from-files', ...(read ? ['--disable-web-security'] : [])] });
let asked = [];
// (a picture server of our own: what Playwright answers for one always allows reading)
const art = http.createServer((q, r) => { asked.push(q.url); r.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' }); r.end(pics[Number(q.url.match(/\d+/)) % pics.length]); });
await new Promise((ok) => art.listen(0, '127.0.0.1', ok)); const from = `http://127.0.0.1:${art.address().port}`;
await ctx.route(/^https?:/, (route) => (route.request().url().startsWith('http://127.0.0.1') ? route.continue() : route.abort()));
const page = ctx.pages()[0] || await ctx.newPage();
page.on('pageerror', (e) => console.log('  page error:', e.message));
await page.goto(`${home}index.html`);
await page.evaluate(async ([url, from, user, pass, films]) => {
  const at = (f) => import(new URL(f, document.baseURI).href);
  const s = await at('js/store.js'); const repo = await at('js/repo.js'); const wn = await at('js/whats-new.js');
  localStorage.clear(); s.saveAccount({ id: '', name: 'Demo', server: url, user, pass, ua: '', ok: true }); s.setCurrent('');
  localStorage.setItem('coach_asked', 'true'); localStorage.setItem('whatsnew_seen', wn.hash(wn.NOTES.trim()));
  films.forEach((f, i) => { const it = { type: 'movie', id: String(f.stream_id), name: f.name, icon: f.stream_icon && from + f.stream_icon, ext: 'mp4' }; if (i < 5) { s.addHistory(it); s.setDuration(it, 6e6); s.setPosition(it, 9e5); } else s.toggleFav(it); });
  await repo.refreshAll();
}, [server.url, from, USER, PASS, fx.movies.slice(3, 20).map(({ stream_id, name, stream_icon }) => ({ stream_id, name, stream_icon }))]);
for (let n = 1; n <= 3; n++) {
  asked = [];
  await page.reload(); await page.waitForSelector('.home .card', { timeout: 20000 });
  const look = () => page.evaluate(() => { const l = [...document.querySelectorAll('.home .card .art img')].filter((i) => { const r = i.getBoundingClientRect(); return r.right > 0 && r.left < 1920 && r.bottom > 0 && r.top < 1080; }); return `${l.filter((i) => i.complete && i.naturalWidth).length} of ${l.length} there, ${l.filter((i) => i.src.startsWith('blob:')).length} from what's kept`; });
  const first = await look(); await wait(15000);
  const s = await page.evaluate(async () => { const p = (await import(new URL('js/saved-pictures.js', document.baseURI).href))._state(); return { kept: p.index.size, kb: Math.round([...p.index.values()].reduce((t, e) => t + e.n, 0) / 1024), full: p.full, closed: [...p.closed.keys()], at: origin }; });
  console.log(`launch ${n}: at first ${first}; later ${await look()}; asked for ${asked.length} pictures (${new Set(asked).size} different); kept:`, JSON.stringify(s));
}
await ctx.close(); await server.close(); art.closeAllConnections(); art.close();
