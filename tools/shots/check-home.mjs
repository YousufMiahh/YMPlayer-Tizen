#!/usr/bin/env node
// Drives Home with the remote in a real browser and checks where everything lands on every press:
// the whole row on screen (title, card, details), the page's margin beside the card, the top bar
// back in one press, focus never lost.   CHROME=… PICS=… node tools/shots/check-home.mjs [out-dir]
import { openHome, close } from './perf.mjs';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const out = process.argv[2];
const { page } = await openHome();
let bad = 0; const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const look = () => page.evaluate(() => {
  const f = document.activeElement; const r = (e) => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width }; };
  if (!f || f === document.body) return { lost: true };
  const sec = f.closest('.home-row');
  if (!sec) return { bar: true, tab: f.dataset.tab, top: r(document.querySelector('.topbar')).t };
  const info = sec.querySelector('.row-info');
  return { row: sec.dataset.title, i: Number(f.dataset.tile), n: sec.querySelectorAll('.card').length, title: r(sec.querySelector('.shelf-title')), art: r(f.querySelector('.art')), card: r(f),
    info: info.hidden ? null : r(info), infoText: info.textContent.slice(0, 60), peek: f.classList.contains('peek'), poster: f.classList.contains('poster'),
    shift: getComputedStyle(f).transform, infos: [...document.querySelectorAll('.row-info')].filter((x) => !x.hidden).length };
});
const check = (what, s) => {
  const p = [];
  if (s.lost) p.push('focus lost');
  if (s.row) {
    if (s.title.t < -1) p.push(`title cut off (${Math.round(s.title.t)})`);
    if ((s.info || s.card).b > 1081) p.push(`bottom cut off (${Math.round((s.info || s.card).b)})`);
    if (s.i > 0 && s.art.l < 80) p.push(`left edge ${Math.round(s.art.l)}`);
    if (s.i < s.n - 1 && s.art.r > (s.poster ? 1840 : 1850)) p.push(`right edge ${Math.round(s.art.r)}`);
    if (s.art.l < 0 || s.art.r > 1920) p.push('card off the side');
    if (s.poster && !s.peek) p.push('not widened');
    if (s.infos > 1) p.push(`${s.infos} rows of details showing`);
  }
  if (s.bar && Math.abs(s.top) > 1) p.push(`top bar at ${Math.round(s.top)}`);
  if (p.length) bad++;
  console.log(`${p.length ? 'BAD ' : 'ok  '} ${what}: ${s.row ? `${s.row} #${s.i}  ${s.infoText}` : s.tab || '-'}${p.length ? `  <<< ${p.join(', ')}` : ''}`);
};
let was = null;
const go = async (k, ms = 900) => {
  await page.keyboard.press(k); await wait(ms); const s = await look();
  if (/Left|Right/.test(k) && was && was.row !== s.row) { bad++; console.log('BAD  left the row'); }
  was = s; check(k, s); return s;
};
await wait(3000); check('start', await look());
for (let i = 0; i < 12; i++) {
  const s = await go('ArrowDown');
  if (out) await page.screenshot({ path: `${out}/down${i}.png` });
  if (s.row && i % 3 === 1) { for (let j = 0; j < 7; j++) await go('ArrowRight'); if (out) await page.screenshot({ path: `${out}/right${i}.png` }); for (let j = 0; j < 3; j++) await go('ArrowLeft'); }
}
console.log('key held'); for (let i = 0; i < 8; i++) { await page.keyboard.press('ArrowRight'); await wait(70); } await wait(1200); check('after holding right', await look());
for (let i = 0; i < 20; i++) { await page.keyboard.press('ArrowUp'); await wait(90); } await wait(1200); check('after holding up', await look());
for (const k of ['ArrowDown', 'ArrowDown', 'ArrowUp', 'ArrowUp']) await go(k);
if (out) await page.screenshot({ path: `${out}/end.png` });
console.log(`${bad} problems, ${errors.length} page errors`, errors.slice(0, 3));
await close(); process.exit(bad || errors.length ? 1 : 0);
