// SPDX-License-Identifier: GPL-2.0-only
// @mock-exempt: engine worker, host bridge, pixels and preview are external boundaries (same pattern as store-gr3.test.mjs)
// The camera's interface theme (Original / Modern UI / iOS 27 Camera Style) and the program's own appearance (light / dark /
// system) are both kept in project.json, each under its own key.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  files: new Map(),
  engine: { open: vi.fn(), reset: vi.fn(), build: vi.fn(), ratio: vi.fn(), convert: vi.fn(), heartbeat: vi.fn() },
  host: {
    available: true,
    info: { token: 't', kind: 'test', version: '9.9.9', os: 'linux' },
    storeGet: vi.fn(),
    storeSet: vi.fn(),
    storeDel: vi.fn(),
    storeList: vi.fn(),
    volumes: vi.fn(),
    sidecar: vi.fn(),
  },
}));
vi.mock('../src/engine', () => ({ engine: mocks.engine, EngineError: class extends Error {} }));
vi.mock('../src/host', () => ({ host: mocks.host, HostError: class extends Error {}, sha256Hex: async () => 'h', isAndroid: false, isMobile: false }));
vi.mock('../src/pixels', () => ({ ensureIconFont: vi.fn(), textIcon: vi.fn(() => new Uint8Array(1)), imageIcon: vi.fn(() => new Uint8Array(1)) }));
vi.mock('../src/preview', () => ({ decodePreview: vi.fn() }));

const gr4Info = () => ({
  family: 'gr4', version: '1.21', filename: 'fwdc248b.bin', models: ['STANDARD', 'HDF', 'MONO'],
  capabilities: { build: true, presets: true, wallpaper: false, factoryEntry: false, bridge: false, lookLayout: true },
  features: { modernTheme: true, meterView: true, maxAdjSlots: 8, softFocus: 'adj', dateStamp: true },
  looks: { factory: [11, 12, 13], extraFirst: 38, monoOnly: [] },
  slots: [{ id: 'CY', defaultName: 'Cinema Yellow', names: {} }, { id: 'CG', defaultName: 'Cinema Green', names: {} }],
  contentArea: { film: { x0: 0, y0: 0, x1: 1, y1: 1 }, plain: { x: 0, y0: 0, x1: 1, y1: 1 } },
  factoryRatios: ['3:2'], factoryEntry: { files: [] }, tiles: { film: new Uint8Array(1), plain: new Uint8Array(1) },
});
const PROJECT = 'project.json';
const put = (key, doc) => mocks.files.set(key, new TextEncoder().encode(JSON.stringify(doc)));
const saved = () => JSON.parse(new TextDecoder().decode(mocks.files.get(PROJECT)));
let store, theme, prefs;

/** The program starts (again) on what is in the data folder; what the page itself kept (localStorage) is gone. */
async function start() {
  prefs = new Map();
  vi.stubGlobal('localStorage', { getItem: (k) => prefs.get(k) ?? null, setItem: (k, v) => { prefs.set(k, String(v)); }, removeItem: (k) => { prefs.delete(k); } });
  vi.resetModules();
  store = await import('../src/store');
  theme = await import('../src/theme');
  await store.init();
}
const adopt = () => store.adoptFirmware('fwdc248b.bin', '1.21', new Uint8Array([1]));
const flush = () => vi.advanceTimersByTimeAsync(500);

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  mocks.files.clear();
  mocks.host.storeGet.mockImplementation(async (k) => mocks.files.get(k) ?? null);
  mocks.host.storeSet.mockImplementation(async (k, d) => { mocks.files.set(k, typeof d === 'string' ? new TextEncoder().encode(d) : d); });
  mocks.host.storeDel.mockImplementation(async (k) => { mocks.files.delete(k); });
  mocks.host.storeList.mockResolvedValue([]);
  mocks.host.volumes.mockResolvedValue([]);
  mocks.host.sidecar.mockResolvedValue(null);
  mocks.engine.open.mockResolvedValue(gr4Info());
  vi.stubGlobal('document', { hidden: true, documentElement: { dataset: {} }, styleSheets: [] });
  vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('the camera theme in project.json', () => {
  it.each(['modern', 'ios', 'original'])('%s comes back after a restart, beside a dark appearance', async (camera) => {
    await start();
    await adopt();
    store.setTheme(camera);
    theme.setThemePref('dark');
    store.scheduleSave();
    await flush();
    expect(saved()).toMatchObject({ cameraTheme: camera, theme: 'dark' });
    await start();
    await adopt();
    expect(store.getState().theme).toBe(camera);
    expect(theme.themePref()).toBe('dark');
    // and the next save keeps the two
    store.scheduleSave();
    await flush();
    expect(saved()).toMatchObject({ cameraTheme: camera, theme: 'dark' });
  });

  it('the Modern UI goes with more ADJ lever slots, iOS 27 Camera Style does not', async () => {
    await start();
    await adopt();
    store.setAdjSlots(8);
    store.setTheme('modern');
    expect(store.getState()).toMatchObject({ theme: 'modern', adjSlots: 8 });
    store.setAdjSlots(5);
    store.setAdjSlots(7);
    expect(store.getState()).toMatchObject({ theme: 'modern', adjSlots: 7 });
    await store.saveProject();
    await start();
    await adopt();
    expect(store.getState()).toMatchObject({ theme: 'modern', adjSlots: 7 });
    store.setTheme('ios');
    expect(store.getState()).toMatchObject({ theme: 'ios', adjSlots: 5 });
    store.setAdjSlots(6);
    expect(store.getState()).toMatchObject({ theme: 'original', adjSlots: 6 });
  });

  it('the zone metering display goes with more ADJ lever slots; iOS 27 Camera Style undoes both', async () => {
    await start();
    await adopt();
    store.setMeterView(true);
    store.setAdjSlots(8);
    expect(store.getState()).toMatchObject({ meterView: true, adjSlots: 8, theme: 'original' });
    store.setTheme('ios');
    expect(store.getState()).toMatchObject({ meterView: false, adjSlots: 5, theme: 'ios' });
  });

  it('reads the camera theme of an older file from `theme`', async () => {
    put(PROJECT, { v: 1, model: 'HDF', theme: 'modern' });
    await start();
    expect(store.getState().theme).toBe('modern');
  });

  it.each(['light', 'dark', 'system'])('takes %s in an older file for the appearance only', async (appearance) => {
    put(PROJECT, { v: 1, model: 'HDF', theme: appearance });
    await start();
    expect(store.getState().theme).toBe('original');
    expect(theme.themePref()).toBe(appearance);
  });

  it('keeps the camera theme of an older file when a GR III is the open camera', async () => {
    put(PROJECT, { v: 1, model: 'GR3', theme: 'modern' });
    put('project-gr3.json', { v: 1 });
    await start();
    expect(store.getState()).toMatchObject({ model: 'GR3', theme: 'original' });
    await store.saveProject();
    expect(saved().cameraTheme).toBe('modern');
    await start();
    store.setModel('HDF');
    expect(store.getState().theme).toBe('modern');
  });
});

// The zone metering display draws on the camera's own interface only: it is not built with a theme, so the two undo each other.
describe('the zone metering display and the interface theme', () => {
  it.each(['modern', 'ios'])('choosing %s switches the display off; switching the display on puts the theme back to Original', async (camera) => {
    await start();
    await adopt();
    store.setMeterView(true);
    expect(store.getState()).toMatchObject({ meterView: true, theme: 'original' });
    expect(store.meterViewOn()).toBe(true);
    store.setTheme(camera);
    expect(store.getState()).toMatchObject({ meterView: false, theme: camera });
    expect(store.meterViewOn()).toBe(false);
    store.setMeterView(true);
    expect(store.getState()).toMatchObject({ meterView: true, theme: 'original' });
    expect(store.modernThemeOn()).toBe(false);
  });

  it('Original leaves the display as it is, and switching the display off leaves the theme', async () => {
    await start();
    await adopt();
    store.setMeterView(true);
    store.setTheme('original');
    expect(store.getState()).toMatchObject({ meterView: true, theme: 'original' });
    store.setTheme('modern');
    store.setMeterView(false);
    expect(store.getState()).toMatchObject({ meterView: false, theme: 'modern' });
  });

  it('comes back after a restart; a file that has both keeps the theme', async () => {
    await start();
    await adopt();
    store.setMeterView(true);
    await flush();
    expect(saved()).toMatchObject({ meterView: true, cameraTheme: 'original' });
    await start();
    await adopt();
    expect(store.getState()).toMatchObject({ meterView: true, theme: 'original' });
    put(PROJECT, { v: 1, model: 'HDF', meterView: true, cameraTheme: 'ios' });
    await start();
    expect(store.getState()).toMatchObject({ meterView: false, theme: 'ios' });
  });

  it('stays off on a firmware that cannot have it', async () => {
    mocks.engine.open.mockResolvedValue({ ...gr4Info(), features: { modernTheme: true, maxAdjSlots: 8, softFocus: 'adj', dateStamp: true } });
    await start();
    await adopt();
    store.setMeterView(true);
    expect(store.getState().meterView).toBe(false);
  });
});
