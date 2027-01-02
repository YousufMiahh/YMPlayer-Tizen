#!/usr/bin/env node
// Home's previews and pictures in a real browser: the video sits exactly in the card, the end of a
// preview brings the picture back without moving you, and a dead poster server falls back to TMDB.
import { openHome, close } from './perf.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const ok = (what, yes, more = '') => { if (!yes) bad++; console.log(`${yes ? 'ok  ' : 'BAD '} ${what} ${more}`); };
const { page } = await openHome();
await page.evaluate(() => { const a = webapis.avplay; const set = a.setListener; a.setListener = function l(x) { window.__l = x; return set && set.call(this, x); }; const d = a.setDisplayRect; a.setDisplayRect = function r(...v) { window.__r = v; return d && d.apply(this, v); }; });
await wait(2500);
for (let i = 0; i < 4; i++) { await page.keyboard.press('ArrowDown'); await wait(500); }
await page.keyboard.press('ArrowRight'); await wait(2600);
const state = () => page.evaluate(() => { const c = document.activeElement; const big = document.querySelector('.big'); const b = big.querySelector('.art').getBoundingClientRect(); return { on: document.documentElement.classList.contains('preview-on'), playing: big.classList.contains('playing'), box: [b.left, b.top, b.width, b.height].map(Math.round), rect: window.__r, key: c.dataset.key, back: getComputedStyle(big.querySelector('.pic')).opacity, poster: getComputedStyle(c).opacity }; });
const a = await state();
ok('preview playing, nothing over it', a.on && a.playing && a.back === '0' && a.poster === '0', JSON.stringify(a));
ok('video sits in the card', a.rect && a.rect.every((v, i) => Math.abs(v - a.box[i]) <= 1), `${a.rect} / ${a.box}`);
if (process.argv[2]) await page.screenshot({ path: process.argv[2] });
await page.evaluate(() => window.__l.onstreamcompleted()); await wait(700);
const b = await state();
ok('at the end: picture back, same card, still wide', !b.on && !b.playing && b.key === a.key && b.back === '1', JSON.stringify(b));
await page.keyboard.press('ArrowRight'); await wait(2600); ok('the next one plays', (await state()).playing);
await page.evaluate(() => window.__l.onerror('PLAYER_ERROR_CONNECTION_FAILED')); await wait(700);
ok('a stream that drops: picture back', !(await state()).on);
// a poster server that is down
await page.context().route('**/art/**', (r) => r.abort());
await page.reload(); await page.waitForSelector('.card:focus'); await wait(5000);
for (let i = 0; i < 4; i++) { await page.keyboard.press('ArrowDown'); await wait(500); } await wait(2500);
const p = await page.evaluate(() => [...document.activeElement.closest('.strip').querySelectorAll('.card')].slice(0, 6).map((c) => { const i = c.querySelector('.art img'); return [i.naturalWidth > 0, i.src.slice(0, 40)]; }));
ok('posters from TMDB, or the ones kept on the TV, instead', p.every((x) => x[0] && /image\.tmdb\.org|^blob:/.test(x[1])), JSON.stringify(p[0]));
if (process.argv[3]) await page.screenshot({ path: process.argv[3] });
console.log(`${bad} problems`); await close(); process.exit(bad ? 1 : 0);
