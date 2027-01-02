// Settings (SettingsActivity.java): the sections down the left, the settings of the one you're on on
// the right. ▲▼ along the sections shows each one's settings, ▶ or OK goes into them, ◀ or Back comes
// back to the section. Each row is the whole pill: label on the left, value
// on the right; OK runs the row (most values cycle in place). Info rows are not focusable.
//
//   ACCOUNTS                  {account} ✓ In use / Switch · Subscription · Add Account ·
//                             Edit This Account · Remove This Account (confirm)
//   SYNC                      Sync With Your Other Devices (On / Off) · Sync Now (when it last synced)
//   APPEARANCE                Theme (Dark / Light, restarts Home) · Live TV Preview · Film & Series Previews
//   HIDE WHAT YOU DON'T WATCH Countries & Languages · Rename Categories · Hidden Categories
//   CUSTOMISE HOME SCREEN     the ten Home rows, On / Off
//   SUBTITLES                 Size · Colour · Background · Background Opacity · sample frame
//   PLAYBACK                  Live Stream Format · Fix Frozen Video Automatically · User Agent
//   LIBRARY                   Refresh Automatically · Refresh Now · Clear Watch History · Show Tutorial
//   ABOUT                     Version · Pictures · Previews · Check for Updates · What's New, then "Developed by Yousuf Miah"
//
// Android rows left out on purpose: Video Player, Last Error Report and Remembered Player Choices
// (one engine, AVPlay), and Check for Updates (no APK updates on a TV). The player's Audio Sync
// can't work on AVPlay either.
import * as store from '../store.js';
import * as sync from '../sync.js';
import * as nav from '../nav.js';
import * as repo from '../repo.js';
import * as api from '../api.js';
import * as coach from '../ui/coach.js';
import * as filterSettings from '../filter-settings.js';
import { mountAccounts, restartHome } from '../accounts-ui.js';
import { mountSection, tabFocused } from '../ui/topbar.js';
import { applyTheme, u } from '../ui/theme.js';
import * as backdrop from '../ui/backdrop.js';
import { showDialog, isOpen as dialogOpen } from '../ui/dialog.js';
import { toast } from '../ui/toast.js';
import { settingsRow, asSwitch } from '../ui/widgets.js';
import { bringIntoView, scrollBy } from '../ui/scroll.js';
import { appVersion } from '../version.js';
import * as whatsNew from '../whats-new.js';
import * as pictures from '../pictures.js';
import { report as previewReport } from '../live-preview.js';
import * as updater from '../updater.js';
import {
  SUB_COLOR_NAMES, SUB_COLORS, SUB_SIZE_NAMES, SUB_OPACITY_NAMES, SUB_OPACITY_ALPHA,
} from '../ui/subtitles.js';

/** A line about what a setting does, for the ones whose name doesn't say it all. */
export const ABOUT = {
  'Sync With Your Other Devices': 'Favourites, history and where you were, encrypted on this device',
  'Live TV Preview': 'Plays the channel in the panel beside the list',
  'Film & Series Previews': 'Home cards widen and play as you stop on them',
  'Countries & Languages': 'Choose which ones you want to see',
  'Live Stream Format': "Try the other one if channels won't start",
  'Fix Frozen Video Automatically': 'Reconnects when the picture stops',
  'User Agent': 'How the app introduces itself to your provider',
  'Refresh Automatically': 'How often new films and series are looked for',
};

export const PREVIEW = ['Off', 'On (muted)', 'On with sound'];
/** These go round three ways: words, not a switch. */
const PREVIEW_ROWS = ['Live TV Preview', 'Film & Series Previews'];
export const REFRESH_HOURS = [12, 24, 6, 0, -1];
export const SAMPLE_TEXT = 'This is how your subtitles will look.';
export const SAMPLE_SIZES = [19, 23, 28, 34];
export const UA_MESSAGE = 'Some providers only allow certain apps. Try IPTVSmartersPlayer or VLC/3.0.20 if streams fail.';
export const CREDIT = 'Developed by Yousuf Miah';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad2 = (n) => String(n).padStart(2, '0');
const onOff = (b) => (b ? 'On' : 'Off');

/** SettingsActivity.refreshLabel. */
export function refreshLabel(h) {
  if (h < 0) return 'Only when I ask';
  if (h === 0) return 'Every time the app opens';
  if (h === 24) return 'Once a day';
  return `Every ${h} hours`;
}

/** SettingsActivity.lastUpdated(). */
export function lastUpdated(t = store.lastRefresh(), now = new Date()) {
  if (!t) return 'Not yet';
  const d = new Date(t);
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (d.toDateString() === now.toDateString()) return `Updated today at ${hm}`;
  return `Updated ${d.getDate()} ${MONTHS[d.getMonth()]}, ${hm}`;
}

const liveLabel = () => (store.liveFormat() === 'ts' ? 'MPEG-TS' : 'HLS');

/** SettingsActivity.refreshNow. */
export function refreshNow(v) {
  if (repo.isRefreshing()) return Promise.resolve();
  v.textContent = 'Updating…';
  return repo.refreshAll().then(
    () => { v.textContent = lastUpdated(); },
    (e) => { v.textContent = `Failed — ${api.errorMessage(e)}`; },
  );
}

/** SettingsActivity.loadStatus: the Subscription row's text. */
export async function subscriptionText() {
  try {
    return api.describeAccount(await api.login()).replace('Status: ', '');
  } catch (e) {
    return `Offline — ${api.errorMessage(e)}`;
  }
}

/** SettingsActivity.editUserAgent: Save / Default / Cancel. Resolves the saved agent, or null. */
export async function editUserAgent() {
  const d = showDialog({
    title: 'User Agent', message: UA_MESSAGE, input: { value: store.userAgent() },
    neutral: 'Default', negative: 'Cancel', positive: 'Save',
  });
  const v = await d.result;
  if (v === 'positive') store.setUserAgent(d.value().trim());
  else if (v === 'neutral') store.setUserAgent(store.DEFAULT_UA);
  else return null;
  return store.userAgent();
}

/** The sample frame's text style for the current subtitle settings (SettingsActivity.updateSample). */
export function sampleStyle() {
  const bg = store.subtitleBackground();
  return {
    fontSize: `${u(SAMPLE_SIZES[store.subtitleSize()] ?? SAMPLE_SIZES[1])}px`,
    color: SUB_COLORS[store.subtitleColor()],
    background: bg ? `rgba(0, 0, 0, ${(SUB_OPACITY_ALPHA[store.subtitleOpacity()] / 255).toFixed(3)})` : 'transparent',
    textShadow: bg ? 'none' : `0 ${u(1)}px ${u(4)}px rgba(0, 0, 0, 0.9)`,
  };
}

/** Cycle to the next of `list` after `cur` (the first when cur isn't in it). */
const next = (list, cur) => list[(list.indexOf(cur) + 1) % list.length];

export function settingsView() {
  let root; let st; let screen; let list; let side; let panes; let openAt = -1; let accountsUi; let sample; const off = [];
  const listen = (el, ev, fn) => { el.addEventListener(ev, fn); off.push(() => el.removeEventListener(ev, fn)); };
  const actions = new Map(); // row element -> (valueEl) => void

  /** "Synced 2 min ago", or why it isn't. */
  function syncLabel() {
    if (!sync.configured()) return 'Not set up in this version';
    if (!store.syncEnabled()) return 'Off';
    const st = sync.status();
    if (!st) return 'Not synced yet';
    if (!st.ok) return /HTTP 5|abort/i.test(st.error || '') ? 'The sync server is having trouble. Trying again soon' : "Couldn't reach the sync server";
    const min = Math.floor((Date.now() - st.at) / 60000);
    return min < 1 ? 'Synced just now' : min < 60 ? `Synced ${min} min ago` : `Synced ${Math.floor(min / 60)} h ago`;
  }

  /** A section: its name down the left, its settings on the right. */
  function section(name) {
    const at = side.children.length;
    const t = document.createElement('button');
    t.type = 'button'; t.className = 'set-tab'; t.textContent = name; t.dataset.section = String(at);
    side.appendChild(t);
    const pane = document.createElement('section');
    pane.className = 'set-pane'; pane.hidden = true; pane.dataset.name = name;
    const h = document.createElement('h2'); h.className = 'set-name'; h.textContent = name;
    list = document.createElement('div'); list.className = 'set-list';
    pane.append(h, list);
    panes.appendChild(pane);
  }

  function open(at) {
    if (at === openAt || !panes.children[at]) return;
    openAt = at;
    [...side.children].forEach((t, i) => t.classList.toggle('on', i === at));
    [...panes.children].forEach((p, i) => { p.hidden = i !== at; });
    panes.scrollTop = 0;
  }
  const rowsIn = (at) => [...panes.children[at].querySelectorAll('.srow:not(.info)')];
  const toSection = () => side.children[openAt].focus({ preventScroll: true });
  function intoSection(at) { const r = rowsIn(at)[0]; if (r) r.focus({ preventScroll: true }); }

  const make = (label, value, action) => {
    const r = settingsRow(label, value, !!action, ABOUT[label] || '');
    if (action && (value === 'On' || value === 'Off') && !PREVIEW_ROWS.includes(label)) asSwitch(r.querySelector('.srow-value'));
    return r;
  };

  /** SettingsActivity.row: an action makes it a focusable pill; without one it is an info row. */
  function row(key, label, value, action = null) {
    const r = make(label, value, action);
    r.dataset.key = key;
    if (action) actions.set(r, action);
    list.appendChild(r);
    return r.querySelector('.srow-value');
  }

  function updateSample() {
    if (!sample) return;
    Object.assign(sample.style, sampleStyle());
  }

  function addSample() {
    const frame = document.createElement('div');
    frame.className = 'srow-sample';
    sample = document.createElement('span');
    sample.textContent = SAMPLE_TEXT;
    frame.appendChild(sample);
    list.appendChild(frame);
    updateSample();
  }

  function build() {
    const accounts = document.createElement('div');
    accounts.className = 'settings-accounts';
    section('Accounts');
    list.appendChild(accounts);
    accountsUi = mountAccounts(accounts, (label, value, action, key) => {
      const r = make(label, value, action);
      r.dataset.key = key;
      if (action) actions.set(r, action);
      return r;
    });
    const status = accountsUi.statusValue;
    if (status) subscriptionText().then((t) => { if (status.isConnected) status.textContent = t; });

    section('Sync');
    row('sync', 'Sync With Your Other Devices', onOff(store.syncEnabled()), (v, r) => {
      store.setSyncEnabled(!store.syncEnabled());
      v.textContent = onOff(store.syncEnabled());
      const now = panes.querySelector('[data-key="sync_now"] .srow-value');
      if (now) now.textContent = syncLabel();
      if (store.syncEnabled()) sync.soon(300);
    });
    row('sync_now', 'Sync Now', syncLabel(), (v) => {
      if (!sync.configured() || !store.syncEnabled()) return;
      v.textContent = 'Syncing…';
      sync.syncNow().then(() => { if (v.isConnected) v.textContent = syncLabel(); });
    });

    section('Appearance');
    row('theme', 'Theme', store.dark() ? 'Dark' : 'Light', () => {
      store.setDark(!store.dark());
      applyTheme(store.dark()); backdrop.retheme();
      restartHome();
    });
    row('preview', 'Live TV Preview', PREVIEW[store.previewMode()] ?? PREVIEW[2], (v) => {
      store.setPreviewMode((store.previewMode() + 1) % PREVIEW.length);
      v.textContent = PREVIEW[store.previewMode()];
    });
    row('home_previews', 'Film & Series Previews', PREVIEW[store.homePreviews()], (v) => {
      store.setHomePreviews((store.homePreviews() + 1) % PREVIEW.length);
      v.textContent = PREVIEW[store.homePreviews()];
    });

    section(filterSettings.SECTION);
    row('countries', filterSettings.COUNTRIES, filterSettings.countriesLabel(), (v, r) => {
      filterSettings.countries((t) => { if (v.isConnected) { v.textContent = t; r.focus({ preventScroll: true }); } });
    });
    row('rename', filterSettings.RENAME, filterSettings.RENAME_VALUE, (v, r) => {
      filterSettings.rename().then(() => { if (r.isConnected) r.focus({ preventScroll: true }); });
    });
    row('hidden', filterSettings.HIDDEN, filterSettings.hiddenLabel(), (v, r) => {
      filterSettings.hidden((t) => { if (v.isConnected) { v.textContent = t; r.focus({ preventScroll: true }); } });
    });

    section('Customise Home Screen');
    for (const k of store.HOME_KEYS) {
      row(`home_${k}`, store.HOME_NAMES[k], onOff(store.homeShows(k)), (v) => {
        store.setHomeShows(k, !store.homeShows(k));
        v.textContent = onOff(store.homeShows(k));
      });
    }
    if (store.recBlockedCount() > 0) {
      row('rec_blocks', 'Because You Watched', `${store.recBlockedCount()} turned off  ·  Bring back`, (v) => {
        store.clearRecBlocks();
        v.textContent = 'All back on';
      });
    }

    section('Subtitles');
    row('sub_size', 'Size', SUB_SIZE_NAMES[store.subtitleSize()], (v) => {
      store.setSubtitleSize((store.subtitleSize() + 1) % SUB_SIZE_NAMES.length);
      v.textContent = SUB_SIZE_NAMES[store.subtitleSize()];
      updateSample();
    });
    row('sub_color', 'Colour', SUB_COLOR_NAMES[store.subtitleColor()], (v) => {
      store.setSubtitleColor((store.subtitleColor() + 1) % SUB_COLORS.length);
      v.textContent = SUB_COLOR_NAMES[store.subtitleColor()];
      updateSample();
    });
    row('sub_bg', 'Background', onOff(store.subtitleBackground()), (v) => {
      store.setSubtitleBackground(!store.subtitleBackground());
      v.textContent = onOff(store.subtitleBackground());
      updateSample();
    });
    row('sub_opacity', 'Background Opacity', SUB_OPACITY_NAMES[store.subtitleOpacity()], (v) => {
      store.setSubtitleOpacity((store.subtitleOpacity() + 1) % SUB_OPACITY_ALPHA.length);
      v.textContent = SUB_OPACITY_NAMES[store.subtitleOpacity()];
      if (!store.subtitleBackground()) toast('Turn Background on to see this');
      updateSample();
    });
    addSample();

    section('Playback');
    row('live_format', 'Live Stream Format', liveLabel(), (v) => {
      store.setLiveFormat(store.liveFormat() === 'ts' ? 'm3u8' : 'ts');
      v.textContent = liveLabel();
    });
    row('auto_recover', 'Fix Frozen Video Automatically', onOff(store.autoRecover()), (v) => {
      store.setAutoRecover(!store.autoRecover());
      v.textContent = onOff(store.autoRecover());
    });
    row('user_agent', 'User Agent', store.userAgent(), (v) => {
      editUserAgent().then((ua) => { if (ua !== null && v.isConnected) v.textContent = ua; });
    });

    section('Library');
    row('refresh', 'Refresh Automatically', refreshLabel(store.refreshHours()), (v) => {
      store.setRefreshHours(next(REFRESH_HOURS, store.refreshHours()));
      v.textContent = refreshLabel(store.refreshHours());
    });
    row('refresh_now', 'Refresh Now', lastUpdated(), (v) => { refreshNow(v); });
    row('clear_history', 'Clear Watch History', '', () => {
      store.clearHistory();
      toast('Watch history cleared');
    });
    row('tutorial', 'Show Tutorial', 'Quick tour of the basics', () => {
      coach.restart();
      restartHome();
    });

    section('About');
    row('version', 'Version', `YM Player ${appVersion()}`);
    row('pictures', 'Pictures', pictures.report()); // what went wrong if posters or logos don't show
    row('previews', 'Previews', previewReport());
    row('update', 'Check for Updates', 'See if there\'s a newer version', () => { updater.check(true, () => !!root); });
    row('whats_new', "What's New", 'What changed in this version', () => { whatsNew.show(); });
    const credit = document.createElement('p');
    credit.className = 'settings-credit';
    credit.textContent = CREDIT;
    list.appendChild(credit);
  }

  function reveal(el) {
    if (screen && el) bringIntoView(el, panes, true, true);
  }

  return {
    mount(rootEl, params) {
      root = rootEl;
      st = params && typeof params === 'object' ? params : {};
      const sec = mountSection(root, 'settings', { onDown: () => toSection() });
      screen = sec.el;
      screen.dataset.ownScroll = '';
      const outer = document.createElement('div');
      outer.className = 'settings';
      side = document.createElement('div');
      side.className = 'set-side';
      panes = document.createElement('div');
      panes.className = 'settings-col';
      outer.append(side, panes);
      sec.page.appendChild(outer);
      build();
      open(0);

      listen(side, 'focusin', (e) => { if (e.target.dataset.section) open(Number(e.target.dataset.section)); });
      listen(side, 'click', (e) => { const t = e.target.closest('[data-section]'); if (t) { open(Number(t.dataset.section)); intoSection(openAt); } });
      listen(panes, 'click', (e) => {
        const r = e.target.closest && e.target.closest('.srow');
        const a = r && actions.get(r);
        if (a) a(r.querySelector('.srow-value'), r);
      });
      // A dialog opened from a row: the row keeps its focused look beneath it, as the Android
      // view stays focused under the dialog window.
      listen(panes, 'focusout', (e) => {
        if (dialogOpen() && e.target.classList && e.target.classList.contains('srow')) e.target.classList.add('keep-focus');
      });
      listen(panes, 'focusin', () => { for (const k of panes.querySelectorAll('.keep-focus')) k.classList.remove('keep-focus'); });
      listen(root, 'activate', (e) => { const r = e.target.closest && e.target.closest('.srow, .set-tab'); if (r && (actions.has(r) || side.contains(r))) r.click(); });
      listen(panes, 'focusin', (e) => reveal(e.target));
      nav.register(root);

      if (tabFocused()) return;
      const back = st.focusKey && [...panes.querySelectorAll('.srow:not(.info)')].find((r) => r.dataset.key === st.focusKey);
      if (back) {
        open([...panes.children].findIndex((p) => p.contains(back)));
        panes.scrollTop = st.scrollTop || 0;
        back.focus({ preventScroll: true });
        reveal(back);
      } else {
        toSection();
      }
    },
    onKey(e) {
      const f = document.activeElement;
      if (!panes || !f) return false;
      const k = e.keyCode; const done = () => { e.preventDefault(); return true; };
      if (side.contains(f)) {
        const i = [...side.children].indexOf(f);
        if (k === 39) { intoSection(i); return done(); }
        if (k === 40) { if (side.children[i + 1]) side.children[i + 1].focus({ preventScroll: true }); return done(); }
        if (k === 38 && i > 0) { side.children[i - 1].focus({ preventScroll: true }); return done(); }
        return k === 37 ? done() : false;
      }
      if (!panes.contains(f)) return false;
      if (k === 37) { toSection(); return done(); }
      if (k === 39) return done();
      if (k !== 38 && k !== 40) return false;
      const rows = rowsIn(openAt); const i = rows.indexOf(f); const to = rows[i + (k === 40 ? 1 : -1)];
      if (to) to.focus({ preventScroll: true });
      // nothing further to stop on: the rest of the section (Version, the credit) scrolls into view
      else if (k === 40) {
        const left = panes.scrollHeight - panes.clientHeight - panes.scrollTop;
        if (left > 0) scrollBy(panes, 'scrollTop', Math.min(left, panes.clientHeight / 2));
      } else if (panes.scrollTop > 0) scrollBy(panes, 'scrollTop', -panes.scrollTop);
      return done();
    },
    /** Back from a setting: to its section. */
    onBack() {
      if (!panes || !panes.contains(document.activeElement)) return false;
      toSection();
      return true;
    },
    unmount() {
      if (st && screen) {
        const f = document.activeElement;
        st.focusKey = f && f.classList && f.classList.contains('srow') && panes.contains(f) ? f.dataset.key : null;
        st.scrollTop = panes.scrollTop;
      }
      off.forEach((fn) => fn()); off.length = 0;
      if (accountsUi) accountsUi.dispose();
      actions.clear();
      root = screen = list = side = panes = sample = accountsUi = null;
    },
  };
}
