// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
vi.mock('../js/tmdb.js', async (orig) => ({ ...(await orig()), getJson: vi.fn() }));
vi.mock('../js/version.js', () => ({ appVersion: vi.fn(() => '1.0.18') }));
import { getJson } from '../js/tmdb.js';
import { appVersion } from '../js/version.js';
import * as updater from '../js/updater.js';
import * as toast from '../js/ui/toast.js';

const dialog = () => document.querySelector('.dialog');
const flush = () => new Promise((r) => setTimeout(r, 0));
beforeEach(() => { localStorage.clear(); document.body.innerHTML = ''; appVersion.mockReturnValue('1.0.18'); });
afterEach(() => { toast.hide(); });

describe('Check for Updates', () => {
  it('reads the number off a tag or a version', () => { expect(updater.number('v19')).toBe(19); expect(updater.number('1.0.19')).toBe(19); expect(updater.number(undefined)).toBe(0); });
  it('a newer release is mentioned once on launch, and always from Settings', async () => {
    getJson.mockResolvedValue({ tag_name: 'v20' });
    updater.check(); await flush();
    expect(dialog().textContent).toContain('YM Player 1.0.20 is out; this TV has 1.0.18');
    document.querySelector('.dialog-buttons button').click(); await flush();
    await updater.check(); expect(dialog()).toBeNull();
    updater.check(true); await flush(); expect(dialog()).not.toBeNull();
  });
  it('up to date, or no answer: only Settings says so', async () => {
    getJson.mockResolvedValue({ tag_name: 'v18' });
    await updater.check(); expect(toast.current()).toBeNull();
    await updater.check(true); expect(toast.current()).toBe("You're up to date (YM Player 1.0.18)");
    getJson.mockRejectedValue(new Error('offline'));
    await updater.check(true); expect(toast.current()).toContain("Couldn't check");
  });
  it('a development build never asks on launch', async () => {
    appVersion.mockReturnValue('1.0.0'); getJson.mockClear();
    await updater.check(); expect(getJson).not.toHaveBeenCalled();
  });
});
