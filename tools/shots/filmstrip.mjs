#!/usr/bin/env node
// A film strip of Home's big card: every frame the browser draws after a press, with TMDB's
// pictures held back by so many ms. First resting on each card, then moving on before the next
// one's picture can have been got ready ("cold"). BARE=1 paints the empty card bright green and the
// row behind the cards bright magenta, so an empty place shows in the frames at once.
//   CHROME=… PICS=… node tools/shots/filmstrip.mjs out-dir [delay ms…]
import { mkdirSync, writeFileSync } from 'node:fs';
import { openHome, close } from './perf.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const out = process.argv[2] || 'film'; const delays = process.argv.slice(3).map(Number);
for (const delay of delays.length ? delays : [0, 300, 1500]) {
  const { ctx, page } = await openHome();
  // a picture of its own for every title: one the browser already has wouldn't be held back
  await ctx.route(/api\.themoviedb\.org\/3\/(search|movie\/\d+\?|tv\/\d+\?)/, (route) => {
    const u = new URL(route.request().url()); const q = u.searchParams.get('query');
    const id = q ? [...q].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 9000, 7) + 1000 : Number(u.pathname.split('/').pop());
    const body = q ? { results: [{ id }] } : { poster_path: null, genres: [{ name: 'Drama' }], overview: 'A summary of the title, long enough to be real.', images: { backdrops: [{ file_path: `/${id}.jpg` }], logos: [] } };
    route.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) });
  });
  await wait(4000);
  const hold = (route) => { setTimeout(() => route.fallback().catch(() => {}), delay); };
  for (let i = 0; i < Number(process.env.ROWS || 5); i++) { await page.keyboard.press('ArrowDown'); await wait(450); }
  await wait(1500);
  await ctx.route(/image\.tmdb\.org/, hold); const asked = new Map();
  page.on('request', (r) => { if (r.url().includes('/w780/')) asked.set(r.url(), (asked.get(r.url()) || 0) + 1); });
  if (process.env.BARE) await page.addStyleTag({ content: '.home .card .art, .big .art:not(.pv-through) .face { background: #0f0 !important; box-shadow: none !important; } .strip-view { background: #f0f; }' });
  const cdp = await ctx.newCDPSession(page);
  const dir = `${out}/${delay}`; mkdirSync(dir, { recursive: true });
  let t0 = 0; let n = 0; let what = '';
  cdp.on('Page.screencastFrame', (f) => {
    const t = Math.round(f.metadata.timestamp * 1000 - t0);
    if (t0 && t > -40) writeFileSync(`${dir}/${what}-${String(n++).padStart(3, '0')}-${t}ms.jpg`, Buffer.from(f.data, 'base64'));
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 85, maxWidth: 960, maxHeight: 540, everyNthFrame: 1 });
  const film = async (name, k, ms) => { what = name; n = 0; t0 = Date.now(); await page.keyboard.press(k); await wait(ms); };
  for (const [i, k] of ['ArrowRight', 'ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].entries()) await film(`${i + 1}${k.slice(5)}`, k, delay + 1200);
  for (let i = 0; i < 5; i++) await film(`cold${i}`, 'ArrowRight', 280);
  await film('coldlast', 'ArrowRight', delay + 900);
  console.log(`held back ${delay} ms: ${asked.size} wide pictures asked for`);
  await cdp.send('Page.stopScreencast');
  await ctx.close();
}
await close();
