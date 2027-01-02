#!/usr/bin/env node
// Opening the app a second time, with every picture and every answer from the network held back by so
// many ms: what's on Home in its first frame, and in every one after it for 3 seconds.
//   CHROME=… PICS=… BIG=1 [APP=another copy of the app] node tools/shots/launch.mjs out-dir [delay ms] [slowed x]
// Slowed, nothing is filmed or looked at: only when Home came, and how long the main thread was held.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { openHome, close } from './perf.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const out = process.argv[2] || 'launch'; const delay = Number(process.argv[3] ?? 1500); const rate = Number(process.argv[4]) || 1;
const { ctx, page } = await openHome();
await wait(Number(process.env.FIRST || 25000)); // the first time: Home as it comes, left alone
const asked = new Map(); let counting = false;
await ctx.route(/\/art\/|player_api|themoviedb|tmdb\.org|netflix\.com|ym_sync|tv-logo/, (route) => { setTimeout(() => route.fallback().catch(() => {}), delay); });
page.on('request', (r) => { const u = r.url(); if (counting && /\/art\/|image\.tmdb/.test(u)) asked.set(u, (asked.get(u) || 0) + 1); });
await page.addInitScript((look) => {
  const w = window; w.__long = []; w.__seen = [];
  new PerformanceObserver((l) => { for (const e of l.getEntries()) w.__long.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ entryTypes: ['longtask'] });
  const mo = new MutationObserver(() => {
    if (!document.querySelector('.home .card')) return;
    mo.disconnect(); w.__put = performance.now();
    requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => { w.__home = performance.now(); }; c.port2.postMessage(0); });
    if (!look) return;
    const frame = () => {
      let cards = 0; let there = 0; const miss = [];
      for (const c of document.querySelectorAll('.home .card')) {
        const r = c.getBoundingClientRect(); if (r.right <= 0 || r.left >= 1920 || r.bottom <= 0 || r.top >= 1080) continue;
        const i = c.querySelector('.art img'); cards++;
        if (i && i.complete && i.naturalWidth) there++; else miss.push(c.closest('.home-row').dataset.row);
      }
      w.__seen.push([Math.round(performance.now() - w.__put), document.querySelectorAll('.home-row').length, cards, there, document.querySelector('.peek .peek-back.shown') ? 1 : 0, document.querySelector('.row-info:not([hidden]) .ri-meta') ? 1 : 0]);
      if (performance.now() - w.__put < 3500) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  mo.observe(document, { childList: true, subtree: true });
}, rate === 1);
const cdp = await ctx.newCDPSession(page);
if (rate > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate });
else {
  rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
  cdp.on('Page.screencastFrame', (f) => {
    writeFileSync(`${out}/${Math.round(f.metadata.timestamp * 1000)}.jpg`, Buffer.from(f.data, 'base64'));
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 80, maxWidth: 960, maxHeight: 540, everyNthFrame: 1 });
}
counting = true;
if (process.env.PROF) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 500 }); await cdp.send('Profiler.start'); }
await page.reload({ waitUntil: 'commit' });
await page.waitForFunction('window.__home', null, { timeout: 30000 });
const origin = await page.evaluate('performance.timeOrigin + window.__put');
await wait(rate > 1 ? 8000 : 3500);
const r = await page.evaluate(() => ({ put: __put, home: __home, long: __long, seen: __seen }));
if (process.env.PROF) { // what ran in each of the holds
  const { profile: p } = await cdp.send('Profiler.stop'); const by = new Map(p.nodes.map((n) => [n.id, n])); for (const n of p.nodes) for (const c of n.children || []) by.get(c).up = n;
  const t0 = p.startTime / 1000 - (await cdp.send('Performance.enable').then(() => cdp.send('Performance.getMetrics'))).metrics.find((m) => m.name === 'NavigationStart').value * 1000;
  for (const [at, ms] of r.long) {
    const sum = new Map(); let t = t0;
    p.samples.forEach((id, i) => {
      t += p.timeDeltas[i] / 1000; if (t < at || t > at + ms) return;
      const seen = new Set();
      for (let n = by.get(id); n; n = n.up) { const k = `${n.callFrame.functionName || '?'} ${n.callFrame.url.split('/').pop()}:${n.callFrame.lineNumber + 1}`; if (!seen.has(k)) { seen.add(k); sum.set(k, (sum.get(k) || 0) + p.timeDeltas[i] / 1000); } }
    });
    console.log(`  ${at} ms, for ${ms}: ${[...sum].sort((a, b) => b[1] - a[1]).slice(1, 16).map(([k, v]) => `${k} ${Math.round(v)}`).join(', ')}`);
  }
}
if (rate === 1) {
  await cdp.send('Page.stopScreencast');
  writeFileSync(`${out}/home.txt`, String(Math.round(origin)));
  let last = '';
  for (const [t, ...x] of r.seen) { const s = x.join(); if (s !== last) console.log(`  ${String(t).padStart(5)} ms: ${x[0]} rows, ${x[2]} of ${x[1]} cards on the screen have their picture${x[3] ? ', wide picture' : ''}${x[4] ? ', details' : ''}`); last = s; }
}
const over = (l) => `${l.length}, worst ${Math.max(0, ...l.map((x) => x[1]))} ms, ${l.reduce((t, x) => t + x[1], 0)} ms in all`;
console.log(`Home put in at ${Math.round(r.put)} ms, drawn by ${Math.round(r.home)} ms after the app started${rate > 1 ? ` (slowed ${rate}x)` : ''}`);
console.log(`holds of the main thread over 50 ms: before Home ${over(r.long.filter((x) => x[0] < r.put - 1))}; from Home on ${over(r.long.filter((x) => x[0] >= r.put - 1))}`);
console.log(`pictures asked for from the network: ${asked.size}, more than once: ${[...asked.values()].filter((n) => n > 1).length}`);
await ctx.close(); await close();
