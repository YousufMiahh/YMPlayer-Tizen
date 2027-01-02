#!/usr/bin/env node
// Every frame of switching tabs, and how light the screen is in each: a flash is light that drops
// and comes back. CHROME=… node tools/shots/flash.mjs out-dir
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { openHome, close } from './perf.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const out = process.argv[2] || 'flash'; rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
const { ctx, page } = await openHome();
await wait(4000);
for (let i = 0; i < 8; i++) { await page.keyboard.press('ArrowUp'); await wait(60); }
await wait(900);
const cdp = await ctx.newCDPSession(page);
let n = 0; let name = ''; const t0 = Date.now();
cdp.on('Page.screencastFrame', (f) => {
  writeFileSync(`${out}/${String(n++).padStart(4, '0')}-${name}-${Math.round(f.metadata.timestamp * 1000 - t0)}.jpg`, Buffer.from(f.data, 'base64'));
  cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
});
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 80, maxWidth: 960, maxHeight: 540, everyNthFrame: 1 });
const go = async (k, to) => { name = to; await page.keyboard.press(k); await wait(1700); };
await go('ArrowRight', 'live'); await go('ArrowRight', 'movies'); await go('ArrowRight', 'series'); await go('ArrowRight', 'search');
await go('ArrowLeft', 'series2'); await go('ArrowLeft', 'movies2'); await go('ArrowLeft', 'live2'); await go('ArrowLeft', 'home2');
await cdp.send('Page.stopScreencast');
await ctx.close(); await close();
