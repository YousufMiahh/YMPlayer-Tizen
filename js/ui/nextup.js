// NextUpCard.java: "Watch credits  |  ▶ Next Episode" near the end of an episode. The Next Episode
// button fills up like a timer (white sweep, 10 s, linear); when it's full the next episode
// plays. The text is black over the fill and white over the rest. The countdown pauses while the
// video is paused.
import { unnamed } from '../episodes.js';
import * as pictures from '../pictures.js';

export const COUNTDOWN_MS = 10000;

export function createNextUpCard(parent) {
  const el = document.createElement('div');
  el.className = 'nextup';
  el.hidden = true;
  // Its picture, "NEXT UP IN 10" and its name, then the two buttons
  el.innerHTML = '<div class="nu-what"><span class="nu-art"><img alt=""></span><span class="nu-words"><div class="nu-count"></div><div class="nu-name"></div></span></div>'
    + '<div class="nu-pair"><button type="button" class="nu-credits" tabindex="-1">Watch credits</button>'
    + '<button type="button" class="nu-next" tabindex="-1">'
    + '<span class="nu-label"><i class="nu-tri"></i>Next Episode</span>'
    + '<span class="nu-fill"><span class="nu-label"><i class="nu-tri"></i>Next Episode</span></span></button></div>';
  parent.appendChild(el);
  const credits = el.querySelector('.nu-credits');
  const next = el.querySelector('.nu-next');
  const fillEl = el.querySelector('.nu-fill');

  let onNext = null; let timer = null; let running = false; let paused = false;
  let elapsed = 0; let since = 0;
  const now = () => Date.now();
  const countEl = el.querySelector('.nu-count'); let counter = null;
  const count = () => { countEl.textContent = `NEXT UP IN ${Math.max(0, Math.ceil((COUNTDOWN_MS - elapsed - (paused ? 0 : now() - since)) / 1000))}`; };

  function paint(f, animateTo) {
    fillEl.style.transition = 'none';
    fillEl.style.width = `${f * 100}%`;
    if (animateTo != null) {
      void fillEl.offsetWidth;
      fillEl.style.transition = `width ${animateTo}ms linear`;
      fillEl.style.width = '100%';
    }
  }

  function run() {
    since = now();
    count(); clearInterval(counter); counter = setInterval(count, 250);
    const left = Math.max(0, COUNTDOWN_MS - elapsed);
    paint(elapsed / COUNTDOWN_MS, left);
    clearTimeout(timer);
    timer = setTimeout(() => {
      running = false; timer = null; clearInterval(counter);
      paint(1);
      if (onNext) onNext();
    }, left);
  }

  const api = {
    el, credits, next,
    /** "Next Episode", or "Next in Queue" when your Queue carries on with something else. */
    setLabel(text) {
      for (const l of el.querySelectorAll('.nu-label')) l.lastChild.textContent = text;
    },
    /** What's next: "S1 E3  ·  Name" and its picture. */
    setNext(it) {
      const ep = it.type === 'episode';
      el.querySelector('.nu-name').textContent = ep ? `${it.season > 0 ? `S${it.season} ` : ''}${it.num == null ? it.name || '' : `E${it.num}${unnamed(it) ? '' : `  ·  ${it.name}`}`}` : it.name || '';
      pictures.load(el.querySelector('.nu-art img'), it.icon || it.parentIcon || null, it, { wide: true });
    },
    /** Shows the countdown from empty and starts it. */
    start(cb) {
      onNext = cb;
      api.stopTimer();
      elapsed = 0; paused = false; running = true;
      run();
    },
    setPaused(p) {
      if (!running) return;
      if (p && !paused) {
        paused = true;
        elapsed += now() - since;
        clearTimeout(timer); timer = null; clearInterval(counter);
        paint(Math.min(1, elapsed / COUNTDOWN_MS));
      } else if (!p && paused) {
        paused = false;
        run();
      }
    },
    stopTimer() {
      clearTimeout(timer); timer = null; clearInterval(counter);
      running = false; paused = false;
    },
    /** 0–1, for tests. */
    fill() { return running ? Math.min(1, (elapsed + (paused ? 0 : now() - since)) / COUNTDOWN_MS) : 0; },
    isRunning: () => running,
    isPaused: () => paused,
    destroy() { api.stopTimer(); el.remove(); },
  };
  return api;
}
