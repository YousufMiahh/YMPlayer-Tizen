#!/usr/bin/env node
// Moving along the nav bar: what each change of section costs, and when (see perf.mjs for the settings).
//   BIG=1 CHROME=… PICS=… node tools/shots/tabs.mjs [throttle] [times round]
// For each: work on the main thread before the fade starts, during it and after it; the longest single
// piece of work during it; time in script / layout / style; pictures and nodes.
import { openHome, browser, close } from './perf.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const rate = Number(process.argv[2]) || 4; const rounds = Number(process.argv[3]) || 2;
const WAY = ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft'];
const NAMES = ['live', 'movies', 'series', 'search', 'series', 'movies', 'live', 'home'];
const { ctx, page } = await openHome();
const cdp = await ctx.newCDPSession(page);
await wait(6000);
for (let i = 0; i < 8; i++) { await page.keyboard.press('ArrowUp'); await wait(60); }
await wait(600);
await cdp.send('Emulation.setCPUThrottlingRate', { rate });
await page.evaluate(async () => { const { router } = await import('/js/router.js'); for (const n of ['go', 'replace', 'backTo']) { const f = router[n]; router[n] = function x(...a) { performance.mark(`open`); return f.apply(this, a); }; } });
await browser.startTracing(page, { categories: ['devtools.timeline', 'toplevel', 'blink.user_timing', '__metadata'] });
for (let r = 0; r < rounds; r++) for (const k of WAY) { await page.keyboard.press(k); await wait(1500); }
const ev = JSON.parse((await browser.stopTracing()).toString()).traceEvents;
const main = ev.find((e) => e.name === 'FunctionCall' || e.name === 'EvaluateScript');
const mine = ev.filter((e) => e.pid === main.pid && e.tid === main.tid && e.ph === 'X');
const marks = ev.filter((e) => e.name === 'open' && e.cat.includes('user_timing')).map((e) => e.ts).sort((a, b) => a - b);
const tasks = mine.filter((e) => /RunTask|ThreadControllerImpl::RunTask/.test(e.name));
const sum = (l) => l.reduce((t, e) => t + e.dur, 0) / 1000;
console.log(`slowed ${rate}x; ms\nto        first  fade   worst  after | script layout style paint`);
marks.forEach((t, i) => {
  const at = (from, to) => tasks.filter((e) => e.ts + e.dur >= t + from * 1000 && e.ts < t + to * 1000);
  // the fade starts two frames after the first picture of the new page: take the end of the work that began with it
  const head = at(0, 1); const end = Math.max(...head.map((e) => e.ts + e.dur - t), 0) / 1000;
  const first = at(0, end + 20); const e0 = Math.max(...first.map((e) => e.ts + e.dur - t), 0) / 1000;
  const fade = at(e0 + 0.1, e0 + 420); const after = at(e0 + 420, 1300);
  const inAll = (...n) => sum(mine.filter((e) => n.includes(e.name) && e.ts >= t - 5000 && e.ts < t + 1300 * 1000)).toFixed(0).padStart(5);
  const f = (x) => x.toFixed(0).padStart(5);
  console.log(`${NAMES[i % 8].padEnd(8)}${f(e0)}  ${f(sum(fade))}  ${f(Math.max(0, ...fade.map((e) => e.dur / 1000)))}  ${f(sum(after))} |${inAll('FunctionCall', 'RunMicrotasks')} ${inAll('Layout')} ${inAll('UpdateLayoutTree', 'RecalculateStyles')} ${inAll('Paint', 'PrePaint')}`);
});
await ctx.close(); await close();
