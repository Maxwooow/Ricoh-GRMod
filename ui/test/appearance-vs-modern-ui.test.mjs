// SPDX-License-Identifier: GPL-2.0-only
// The app's appearance (system / light / dark, theme.ts) and the GR IV camera's Modern UI ('original' | 'modern',
// FamilyDoc.theme) must live under different keys of project.json. They shared `theme`, and the appearance (written last)
// overwrote Modern UI on every save: on GR IV, Modern UI went back to Original after each restart.
// @mock-exempt: the host (HTTP API), the engine (Web Worker) and pixels (canvas) are external boundaries.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 60000, hookTimeout: 60000 });

const mocks = vi.hoisted(() => ({
  files: new Map(),
  engine: { open: vi.fn(), reset: vi.fn(), build: vi.fn(), ratio: vi.fn(), heartbeat: vi.fn() },
  host: {
    available: true, info: { token: 't', kind: 'test', version: '9.9.9' }, join: (...p) => p.join('/'),
    storeGet: vi.fn(), storeSet: vi.fn(), storeDel: vi.fn(), storeList: vi.fn(), volumes: vi.fn(), list: vi.fn(), sidecar: vi.fn(),
  },
}));
vi.mock('../src/engine', () => ({ engine: mocks.engine, EngineError: class extends Error { constructor(code, message) { super(message); this.code = code; } } }));
vi.mock('../src/host', () => ({ host: mocks.host, HostError: class extends Error { constructor(code, message) { super(message); this.code = code; } }, sha256Hex: async () => 'test-hash', isAndroid: false, isMobile: false }));
vi.mock('../src/pixels', () => ({ ensureIconFont: vi.fn() }));
vi.mock('../src/preview', () => ({ decodePreview: vi.fn() }));

const enc = (s) => new TextEncoder().encode(s);
const dec = (b) => new TextDecoder().decode(b);
const local = new Map();
const flush = () => vi.advanceTimersByTimeAsync(1);
const saved = () => JSON.parse(dec(mocks.files.get('project.json')));
let store;

beforeEach(async () => {
  local.clear(); mocks.files.clear();
  vi.resetModules(); vi.clearAllMocks(); vi.useFakeTimers();
  mocks.host.available = true;
  mocks.engine.open.mockReset().mockResolvedValue({ family: 'gr4', version: '1.21', filename: 'fwdc248b.bin', models: ['HDF', 'STANDARD', 'MONO'], capabilities: { build: true, presets: true, wallpaper: false, factoryEntry: false, bridge: false }, features: { softFocus: 'adj', dateStamp: true, monoUnlock: true }, slots: [], factoryRatios: ['3:2'], factoryEntry: { files: [] } });
  mocks.engine.ratio.mockResolvedValue({ label: '3:2', actual: '3:2', sizes: [[6000, 4000]] });
  mocks.engine.heartbeat.mockResolvedValue(true);
  mocks.host.storeGet.mockImplementation(async (k) => mocks.files.get(k) ?? null);
  mocks.host.storeSet.mockImplementation(async (k, d) => { mocks.files.set(k, typeof d === 'string' ? enc(d) : d); });
  mocks.host.storeDel.mockImplementation(async (k) => { mocks.files.delete(k); });
  mocks.host.storeList.mockImplementation(async () => [...mocks.files].map(([key, v]) => ({ key, size: v.length })));
  mocks.host.volumes.mockResolvedValue([]); mocks.host.list.mockResolvedValue([]); mocks.host.sidecar.mockResolvedValue(null);
  vi.stubGlobal('document', { hidden: true, styleSheets: [], documentElement: { dataset: {} } });
  vi.stubGlobal('window', { setTimeout: () => 0, location: { reload: vi.fn() } });
  vi.stubGlobal('localStorage', { getItem: (k) => (local.has(k) ? local.get(k) : null), setItem: (k, v) => { local.set(k, String(v)); }, removeItem: (k) => { local.delete(k); } });
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  store = await import('../src/store');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const restart = async () => { vi.resetModules(); store = await import('../src/store'); await store.init(); await flush(); };

describe('the app appearance and the GR IV Modern UI do not share a key', () => {
  it('Modern UI survives a save with a dark appearance and a restart', async () => {
    mocks.files.set('project.json', enc(JSON.stringify({ v: 1, model: 'HDF', theme: 'modern' })));
    local.set('grmod.theme', 'dark');
    await store.init();
    expect(store.getState().theme).toBe('modern');
    await store.saveProject();
    expect(saved().theme).toBe('modern');
    await restart();
    expect(store.getState().theme).toBe('modern');
  });
  it('the appearance is saved with the project under its own key and restored when the page storage is gone', async () => {
    mocks.files.set('project.json', enc(JSON.stringify({ v: 1, model: 'HDF' })));
    local.set('grmod.theme', 'light');
    await store.init();
    await store.saveProject();
    expect(saved().appearance).toBe('light');
    local.clear(); // the desktop page's storage goes with its port
    await restart();
    expect(local.get('grmod.theme')).toBe('light');
  });
  it('a project saved before the split (appearance under `theme`) still restores its appearance, and is not read as Modern UI', async () => {
    mocks.files.set('project.json', enc(JSON.stringify({ v: 1, model: 'HDF', theme: 'dark' })));
    await store.init();
    expect(local.get('grmod.theme')).toBe('dark');
    expect(store.getState().theme).toBe('original');
  });
});
