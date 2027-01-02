#!/usr/bin/env node
// Coming back to Home from a section, and from a title's page: how many of the cards on the screen have their
// picture in each frame, with the network held back; the frames are filmed too.   CHROME=… PICS=… [APP=…] node tools/shots/back.mjs out-dir [delay ms]
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { openHome, close } from './perf.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const out = process.argv[2] || 'back'; const delay = Number(process.argv[3] ?? 1500);
const { ctx, page } = await openHome(); await wait(15000);
await ctx.route(/\/art\/|player_api|themoviedb|tmdb\.org|netflix\.com|ym_sync|tv-logo/, (route) => { setTimeout(() => route.fallback().catch(() => {}), delay); });
rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
const cdp = await ctx.newCDPSession(page); let name = 'x'; let t0 = 0;
cdp.on('Page.screencastFrame', (f) => { if (t0) writeFileSync(`${out}/${name}-${String(Math.round(f.metadata.timestamp * 1000 - t0)).padStart(5, '0')}.jpg`, Buffer.from(f.data, 'base64')); cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 80, maxWidth: 960, maxHeight: 540, everyNthFrame: 1 });
const keys = async (k, n, gap = 300) => { for (let i = 0; i < n; i++) { await page.keyboard.press(k); await wait(gap); } };
const look = async (what, press) => {
  await page.evaluate(() => {
    window.__seen = []; const t = performance.now(); let was = document.querySelector('.section-home:not(.leaving)');
    const frame = () => {
      const h = document.querySelector('.section-home:not(.leaving)');
      if (h && h !== was) {
        let n = 0; let ok = 0;
        for (const c of h.querySelectorAll('.card')) { const r = c.getBoundingClientRect(); if (r.right <= 0 || r.left >= 1920 || r.bottom <= 0 || r.top >= 1080) continue; n++; const i = c.querySelector('.art img'); if (i && i.complete && i.naturalWidth) ok++; }
        window.__seen.push([Math.round(performance.now() - t), h.querySelectorAll('.home-row').length, n, ok]);
      }
      if (performance.now() - t < 2500) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  name = what; t0 = Date.now(); await press(); await wait(2700);
  let last = ''; console.log(what);
  for (const [t, ...x] of await page.evaluate('__seen')) { if (x.join() !== last) console.log(`  ${t} ms: ${x[0]} rows, ${x[2]} of ${x[1]} cards have their picture`); last = x.join(); }
};
await keys('ArrowUp', 3); await keys('ArrowRight', 2, 60); await wait(4000);
await look('from Movies', () => keys('ArrowLeft', 2, 60));
await keys('ArrowDown', 7, 500); await wait(1500); await keys('Enter', 1, 3000);
await look('from a title', () => page.evaluate(() => { document.dispatchEvent(new CustomEvent('back', { bubbles: true })); }));
await ctx.close(); await close();
