// SPDX-License-Identifier: GPL-2.0-only
// @mock-exempt: engine worker, host bridge, pixels and preview are external boundaries (same pattern as store-gr3.test.mjs)
// Video Recording Enhancements: one switch for the engine's three additions (4K movies, the movie AF, the sensor-shift shake
// reduction for movies), the saved state of earlier versions, the build wiring and the summary line.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as core from '@grmod/core';

const mocks = vi.hoisted(() => ({
  files: new Map(),
  engine: { open: vi.fn(), reset: vi.fn(), build: vi.fn(), ratio: vi.fn(), convert: vi.fn(), heartbeat: vi.fn() },
  host: {
    available: true,
    info: { token: 't', kind: 'test', version: '9.9.9', os: 'linux' },
    sep: '/',
    join: (...p) => p.join('/'),
    storeGet: vi.fn(),
    storeSet: vi.fn(),
    storeDel: vi.fn(),
    storeList: vi.fn(),
    pickDirectory: vi.fn(),
    write: vi.fn(),
    volumes: vi.fn(),
    list: vi.fn(),
    sidecar: vi.fn(),
  },
}));
vi.mock('../src/engine', () => ({ engine: mocks.engine, EngineError: class extends Error {} }));
vi.mock('../src/host', () => ({ host: mocks.host, HostError: class extends Error {}, sha256Hex: async () => 'h', isAndroid: false, isMobile: false }));
vi.mock('../src/pixels', () => ({ ensureIconFont: vi.fn(), textIcon: vi.fn(() => new Uint8Array(1)), imageIcon: vi.fn(() => new Uint8Array(1)) }));
vi.mock('../src/preview', () => ({ decodePreview: vi.fn() }));

const caps = { build: true, presets: true, wallpaper: false, factoryEntry: false, bridge: false, lookLayout: true };
const gr4Info = (version = '1.21') => ({
  family: 'gr4',
  version,
  filename: 'fwdc248b.bin',
  models: ['STANDARD', 'HDF', 'MONO'],
  capabilities: caps,
  features: {
    softFocus: 'adj',
    dateStamp: true,
    monoUnlock: true,
    hdrGainMap: true,
    hlgPhoto: true,
    wbPerLook: version !== '1.11',
    halationAll: version !== '1.11',
    ...(version !== '1.11' ? { videoAf: true, movie4k: true, movie3k: true, movieSr: true, sensorShift: true } : {}),
  },
  looks: {
    factory: [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32],
    extraFirst: version === '1.11' ? 34 : 38,
    monoOnly: [25, 26, 27, 28, 29, 30],
  },
  slots: [{ id: 'CY', defaultName: 'Cinema Yellow', names: {} }, { id: 'CG', defaultName: 'Cinema Green', names: {} }],
  contentArea: { film: { x0: 0, y0: 0, x1: 1, y1: 1 }, plain: { x: 0, y0: 0, x1: 1, y1: 1 } },
  factoryRatios: ['3:2'],
  factoryEntry: { files: [] },
  tiles: { film: new Uint8Array(1), plain: new Uint8Array(1) },
});
const gr3Info = () => ({
  family: 'gr3x',
  version: '1.60',
  filename: 'fwdc243b.bin',
  models: ['GR3X_HDF'],
  capabilities: { build: true, presets: false, wallpaper: false, factoryEntry: false, bridge: false, lookLayout: true },
  features: { softFocus: 'clarity', dateStamp: false, monoUnlock: false },
  slots: [],
  factoryRatios: ['3:2'],
  factoryEntry: { files: [] },
  tiles: { film: new Uint8Array(1), plain: new Uint8Array(1) },
});

const fitted = (title) => ({
  kind: 'cube',
  title,
  meanDE: 1,
  p95DE: 2,
  warnings: [],
  unsupported: [],
  params: { M1: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], ck: [0, 1, 2].map(() => Float64Array.from({ length: 17 }, (_, i) => i / 16)) },
  matrixQ13: new Int16Array([8192, 0, 0, 0, 8192, 0, 0, 0, 8192]),
  curves: [new Uint16Array([0, 65535]), new Uint16Array([0, 65535]), new Uint16Array([0, 65535])],
});
const cubeFile = (name) => ({ name, size: 20, arrayBuffer: async () => new TextEncoder().encode('LUT_3D_SIZE 2 ' + name).buffer });

let store, i18n;
beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.useFakeTimers();
  mocks.files.clear();
  mocks.host.available = true;
  mocks.host.storeGet.mockImplementation(async (k) => mocks.files.get(k) ?? null);
  mocks.host.storeSet.mockImplementation(async (k, d) => {
    mocks.files.set(k, typeof d === 'string' ? new TextEncoder().encode(d) : d);
  });
  mocks.host.storeDel.mockImplementation(async (k) => { mocks.files.delete(k); });
  mocks.host.storeList.mockImplementation(async () => [...mocks.files].map(([key, v]) => ({ key, size: v.length })));
  mocks.host.pickDirectory.mockResolvedValue('/out');
  mocks.host.write.mockImplementation(async (_p, d) => ({ size: d.length, sha256: 'sha' }));
  mocks.host.volumes.mockResolvedValue([]);
  mocks.host.list.mockResolvedValue([]);
  mocks.host.sidecar.mockResolvedValue(null);
  mocks.engine.reset.mockResolvedValue(true);
  mocks.engine.open.mockResolvedValue(gr4Info('1.21'));
  mocks.engine.build.mockResolvedValue({ file: new Uint8Array([1, 2, 3, 4]), checks: { ok: true } });
  mocks.engine.convert.mockImplementation(async (_k, text) => fitted('Look ' + text.length));
  vi.stubGlobal('document', { hidden: true });
  vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  store = await import('../src/store');
  i18n = await import('../src/i18n');
  await store.init();
  await store.adoptFirmware('fwdc248b.bin', '1.21', new Uint8Array([1]));
  await vi.advanceTimersByTimeAsync(10);
}, 60000);
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const flush = () => vi.advanceTimersByTimeAsync(500);

describe('Video Recording Enhancements', () => {
  const three = () => { const s = store.getState(); return [s.videoAf, s.movie4k, s.movieSr]; };

  it('is offered where the firmware has the three additions, off at first; the switch sets the three together', () => {
    expect(store.videoPlusOk()).toBe(true);
    expect(store.videoPlusOn()).toBe(false);
    expect([store.videoAfOn(), store.movie4kOn(), store.movieSrOn()]).toEqual([false, false, false]);
    store.setVideoPlus(true);
    expect(three()).toEqual([true, true, true]);
    expect(store.videoPlusOn()).toBe(true);
    expect([store.videoAfOn(), store.movie4kOn(), store.movieSrOn()]).toEqual([true, true, true]);
    expect(store.extrasOn()).toBe(true);
    store.setVideoPlus(false);
    expect(three()).toEqual([false, false, false]);
    expect(store.videoPlusOn()).toBe(false);
  });

  it('is not offered on GR IV 1.11, and cannot be switched on there', async () => {
    mocks.engine.open.mockResolvedValue(gr4Info('1.11'));
    await store.adoptFirmware('fwdc248b.bin', '1.11', new Uint8Array([1]));
    expect(store.videoPlusOk()).toBe(false);
    store.setVideoPlus(true);
    expect(three()).toEqual([false, false, false]);
    expect(store.videoPlusOn()).toBe(false);
  });

  it.each([
    ['only the sensor-shift shake reduction', { movieSr: true }],
    ['only 4K', { movie4k: true }],
    ['only the movie AF', { videoAf: true }],
    ['the movie AF and 4K', { videoAf: true, movie4k: true }],
  ])('a project saved by an earlier version with %s opens with the switch on, and builds the three', async (_name, saved) => {
    mocks.files.set('project.json', new TextEncoder().encode(JSON.stringify({ v: 1, model: 'HDF', ...saved })));
    vi.resetModules();
    store = await import('../src/store');
    await store.init();
    await store.adoptFirmware('fwdc248b.bin', '1.21', new Uint8Array([1]));
    expect(store.videoPlusOn()).toBe(true);
    expect([store.videoAfOn(), store.movie4kOn(), store.movieSrOn()]).toEqual([true, true, true]);
    const out = store.outputFirmware({ kind: 'folder' });
    await flush();
    store.answerConfirm(true);
    await out;
    const opts = mocks.engine.build.mock.calls[0][3];
    expect(opts).toMatchObject({ videoAf: true, movie4k: true, movie3k: true, movieSr: true });
    // switching it off clears whatever was saved
    store.setVideoPlus(false);
    expect(three()).toEqual([false, false, false]);
  });

  it('is saved, comes back after a restart, goes to engine.build as the three options and shows as one line of the summary', async () => {
    store.setVideoPlus(true);
    await flush();
    const saved = JSON.parse(new TextDecoder().decode(mocks.files.get('project.json')));
    expect(saved).toMatchObject({ videoAf: true, movie4k: true, movie3k: true, movieSr: true });
    vi.resetModules();
    store = await import('../src/store');
    i18n = await import('../src/i18n');
    await store.init();
    await store.adoptFirmware('fwdc248b.bin', '1.21', new Uint8Array([1]));
    expect(store.videoPlusOn()).toBe(true);

    const out = store.outputFirmware({ kind: 'folder' });
    await flush();
    const text = JSON.stringify(store.getState().confirm);
    expect(text).toContain(i18n.t('navVideoPlus'));
    for (const part of ['navVideoAf', 'navMovie4k', 'navMovieSr']) expect(text).not.toContain(i18n.t(part));
    store.answerConfirm(true);
    await out;
    expect(mocks.engine.build).toHaveBeenCalledTimes(1);
    expect(mocks.engine.build.mock.calls[0][3]).toMatchObject({ videoAf: true, movie4k: true, movie3k: true, movieSr: true });
  });

  it('a firmware on a card is described by one line when it holds the three, by its parts otherwise', () => {
    const sum = (more) => ({ sha256: 'abc', kind: 'modified', changedBytes: 1, verified: true, slots: [], ratios: [], softFocus: [], adjSoftFocus: false, dateStamp: false, monoUnlock: false, extraSlots: [], ...more });
    const all = store.describeCopy(sum({ videoAf: true, movie4k: true, movieSr: true, movie3k: true }));
    expect(all).toContain(i18n.t('videoPlusLine'));
    for (const k of ['videoAfLine', 'movie4kLine', 'movieSrLine', 'movie3kLine']) expect(all).not.toContain(i18n.t(k));
    // made with 0.9.10: the same three, without 3K
    const before = store.describeCopy(sum({ videoAf: true, movie4k: true, movieSr: true }));
    expect(before).toContain(i18n.t('videoPlusLine4k'));
    expect(before.join()).not.toContain('3K');
    const old = store.describeCopy(sum({ movie4k: true, movieSr: true }));
    expect(old).not.toContain(i18n.t('videoPlusLine'));
    expect(old).toContain(i18n.t('movie4kLine'));
    expect(old).toContain(i18n.t('movieSrLine'));
  });

  it('without the switch none of the three is built', async () => {
    store.setDateStamp(true);
    const out = store.outputFirmware({ kind: 'folder' });
    await flush();
    store.answerConfirm(true);
    await out;
    const opts = mocks.engine.build.mock.calls[0][3];
    expect(opts.videoAf ?? false).toBe(false);
    expect(opts.movie4k ?? false).toBe(false);
    expect(opts.movieSr ?? false).toBe(false);
  });

  it('gives 3K and 4K together, also from a state saved without 3K; 3K only where the engine has it', () => {
    expect(store.movie3kOn()).toBe(false);
    store.setVideoPlus(true);
    expect([store.videoPlusOn(), store.movie3kOn(), store.movie4kOn(), store.movieSrOn(), store.videoAfOn()]).toEqual([true, true, true, true, true]);
    store.setVideoPlus(false);
    expect([store.videoPlusOn(), store.movie3kOn(), store.movie4kOn(), store.movieSrOn(), store.videoAfOn()]).toEqual([false, false, false, false, false]);
    const info = gr4Info();
    expect(store.movie3kOn({ videoAf: true, movie4k: true, movieSr: true, info })).toBe(true);
    delete info.features.movie3k;
    expect(store.movie3kOn({ videoAf: true, movie4k: true, movieSr: true, info })).toBe(false);
  });
});
