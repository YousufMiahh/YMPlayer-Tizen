// When quiet: background work (sync, matching the Top 10, a library refresh…) keeps out of the way
// of the remote. Three things, shared by all of it:
//   await still()        before a job starts: until no key has been pressed for a moment
//   const w = work()     inside a long loop: `if (w.over()) await w.next()` hands the page back every
//                        few milliseconds. Turns are given one at a time, whoever's asking, with room
//                        for a frame in between, and none while you're moving about
//   work({ hurry })      for something being waited for: still in slices, but never held back
// Nothing waits for ever: after MOST_MS of non-stop pressing jobs start anyway, and their slices go in
// one at a time, well apart. With the app hidden nothing waits at all.
export const STILL_MS = 600;
export const SETTLE_MS = 250;
export const MOST_MS = 10000;
export const SLICE_MS = 4;
const GAP_MS = 4; const TRICKLE_MS = 100;

let pressed = -1e12; let since = -1e12; // the last key, and the first of this run of them
let gaveAt = 0;
const now = () => Date.now();
const hidden = () => !!(globalThis.document && document.hidden);

function onKey() {
  const t = now();
  if (t - pressed > STILL_MS || t < pressed) since = t;
  pressed = t;
}
if (globalThis.window && window.addEventListener) window.addEventListener('keydown', onKey, true);

/** ms to hold on for until there have been `quiet` ms without a key. */
function left(quiet, most) {
  const t = now(); const gone = t - pressed;
  if (hidden() || gone < 0 || gone >= quiet || t - since >= most) return 0;
  return Math.min(quiet - gone, Math.max(1, most - (t - since)));
}
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** Resolves once the remote has been left alone for a moment (at once if it has been). */
export async function still(quiet = STILL_MS, most = MOST_MS) {
  const t0 = now();
  for (let d = left(quiet, most); d > 0 && now() - t0 < most; d = left(quiet, most)) await sleep(Math.min(d, 200)); // (looks again: the app may be hidden meanwhile)
}

const waiting = []; let giving = false;
async function give() {
  giving = true;
  while (waiting.length) {
    await sleep(GAP_MS);
    for (let d = left(SETTLE_MS, MOST_MS); d > 0; d = left(SETTLE_MS, MOST_MS)) await sleep(Math.min(d, 100));
    const busy = now() - pressed < SETTLE_MS && !hidden(); // pressed for so long that it goes on regardless
    if (busy && now() - gaveAt < TRICKLE_MS) await sleep(TRICKLE_MS);
    gaveAt = now();
    waiting.shift()();
  }
  giving = false;
}
/** The next free turn on the main thread. */
function turn() { return new Promise((r) => { waiting.push(r); if (!giving) give(); }); }

/** A breath without waiting for a turn. (A timer inside a timer waits at least 4 ms; a message doesn't.) */
let port = null; const breathing = [];
export function breathe() {
  if (typeof MessageChannel !== 'function') return sleep(0);
  if (!port) { const ch = new MessageChannel(); ch.port1.onmessage = () => { const r = breathing.shift(); if (r) r(); }; if (ch.port1.unref) ch.port1.unref(); port = ch.port2; }
  return new Promise((r) => { breathing.push(r); port.postMessage(0); });
}

const clock = globalThis.performance && performance.now ? () => performance.now() : now;
/** Slices of a long job. @param o.hurry  true, or () => bool: someone's waiting for it */
export function work(o = {}) {
  const ms = o.ms || SLICE_MS; let from = clock();
  const hurry = () => (typeof o.hurry === 'function' ? o.hurry() : !!o.hurry);
  return {
    over: () => clock() - from >= ms,
    async next() { await (hurry() ? breathe() : turn()); from = clock(); },
  };
}

/** Runs a generator to its end in slices (it yields wherever it could stop). @returns what it returns */
export async function run(gen, w = work()) {
  for (;;) {
    const s = gen.next();
    if (s.done) return s.value;
    if (w.over()) await w.next();
  }
}
/** The same in one go. */
export function straight(gen) { for (;;) { const s = gen.next(); if (s.done) return s.value; } }

/** Tests. */
export function _reset() { pressed = -1e12; since = -1e12; gaveAt = 0; }
