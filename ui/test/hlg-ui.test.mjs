// SPDX-License-Identifier: GPL-2.0-only
// @mock-exempt: engine worker, host bridge, pixels and preview are external boundaries (same pattern as store-gr3.test.mjs)
// HLG Photo UI store state, shared 20-slot limit, menu order integration, persistence, and build wiring.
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

describe('HLG Photo UI store & integration', () => {
  it('offers HLG Photo on GR IV colour models, defaults off, and adds the HLG look and slot cap when enabled', async () => {
    expect(store.hlgPhotoOffered()).toBe(true);
    expect(store.getState().hlgPhoto).toBe(false);
    expect(store.hlgPhotoOn()).toBe(false);
    expect(store.maxExtraSlots()).toBe(core.MAX_EXTRA_SLOTS);
    expect(store.lookKeys()).not.toContain(store.HLG_LOOK_KEY);

    store.setHlgPhoto(true);
    expect(store.hlgPhotoOn()).toBe(true);
    expect(store.extrasOn()).toBe(true);
    expect(store.maxExtraSlots()).toBe(core.MAX_EXTRA_SLOTS - 1);
    expect(store.lookKeys().at(-1)).toBe(store.HLG_LOOK_KEY);
    expect(store.lookName(store.HLG_LOOK_KEY)).toBe(core.HLG_SLOT_NAME);
    expect(store.lookStyleOf(store.HLG_LOOK_KEY)).toBe(38);

    // Menu reordering & hiding map HLG look key to its firmware style ID after user extras.
    store.setExtraCount(2);
    expect(store.lookStyleOf(store.HLG_LOOK_KEY)).toBe(40);
    store.moveLookTo(store.HLG_LOOK_KEY, 0);
    store.setLookHidden(store.HLG_LOOK_KEY, true);
    const spec = store.lookLayoutSpec();
    expect(spec.order[0]).toBe(40);
    expect(spec.hidden).toEqual([40]);
  });

  it('enforces the shared 20-slot limit between custom slots and HLG Photo across add, count, duplicate, batch, and toggle', async () => {
    store.setHlgPhoto(true);
    store.setExtraCount(20);
    expect(store.getState().extras).toHaveLength(19);
    store.addExtraSlot();
    expect(store.getState().extras).toHaveLength(19);
    expect(store.getState().toasts.at(-1)?.text).toBe(i18n.t('extraMax', { n: 19 }));
    expect(store.duplicateExtraProblem()).toBe(i18n.t('extraDuplicateFull', { n: 19 }));

    await store.loadPresetFiles([cubeFile('a.cube')], store.getState().extras[0].key);
    await store.loadPresetFiles([cubeFile('b.cube'), cubeFile('c.cube')], store.getState().extras[0].key);
    expect(store.getState().extras).toHaveLength(19);

    store.setHlgPhoto(false);
    expect(store.maxExtraSlots()).toBe(20);
    store.setExtraCount(20);
    expect(store.getState().extras).toHaveLength(20);

    store.setHlgPhoto(true);
    expect(store.getState().hlgPhoto).toBe(false);
    expect(store.getState().toasts.at(-1)?.text).toBe(i18n.t('hlgNeedSlot', { n: 20 }));
  });

  it('persists hlgPhoto and its lookOrder entry across restart, and clears hlgPhoto if project holds 20 extras', async () => {
    store.setHlgPhoto(true);
    store.moveLookTo(store.HLG_LOOK_KEY, 0);
    await flush();

    const saved = JSON.parse(new TextDecoder().decode(mocks.files.get('project.json')));
    expect(saved.hlgPhoto).toBe(true);
    expect(saved.lookOrder[0]).toBe(store.HLG_LOOK_KEY);

    // Reloading store (real restart via init) preserves hlgPhoto and its lookOrder position.
    vi.resetModules();
    store = await import('../src/store');
    await store.init();
    await store.adoptFirmware('fwdc248b.bin', '1.21', new Uint8Array([1]));
    expect(store.getState().hlgPhoto).toBe(true);
    expect(store.lookOrderNow()[0]).toBe(store.HLG_LOOK_KEY);

    // If a stored project has 20 user extra slots AND hlgPhoto: true, reload drops hlgPhoto and keeps 20 extras.
    mocks.files.set('project.json', new TextEncoder().encode(JSON.stringify({
      v: 1,
      model: 'HDF',
      hlgPhoto: true,
      extras: Array.from({ length: 20 }, (_, i) => ({ key: 'x-' + i, name: 'S' + i })),
      lookOrder: [store.HLG_LOOK_KEY],
      lookHidden: [store.HLG_LOOK_KEY],
    })));
    vi.resetModules();
    store = await import('../src/store');
    await store.init();
    await store.adoptFirmware('fwdc248b.bin', '1.21', new Uint8Array([1]));
    expect(store.getState().hlgPhoto).toBe(false);
    expect(store.getState().extras).toHaveLength(20);
    expect(store.lookOrderNow()).not.toContain(store.HLG_LOOK_KEY);
    expect(store.lookHiddenNow()).toEqual([]);
  });

  it('hides HLG Photo on GR IV Monochrome and GR III / IIIx and refuses enabling it', async () => {
    store.set({ model: 'MONO' });
    expect(store.hlgPhotoOffered()).toBe(false);
    expect(store.hlgPhotoOn()).toBe(false);
    store.setHlgPhoto(true);
    expect(store.getState().hlgPhoto).toBe(false);
    expect(store.lookKeys()).not.toContain(store.HLG_LOOK_KEY);

    mocks.engine.open.mockResolvedValue(gr3Info());
    await store.adoptFirmware('fwdc243b.bin', '1.60', new Uint8Array([2]));
    expect(store.hlgPhotoOffered()).toBe(false);
    store.setHlgPhoto(true);
    expect(store.hlgPhotoOn()).toBe(false);
  });

  it('passes hlgPhoto (and wbPerLook/halationAll without user extras) to engine.build and formats build summary lines', async () => {
    store.setHlgPhoto(true);
    store.setWbPerLook(true);
    store.set({ halationAll: true });
    // A folder export asks the build summary first (#70): answer it.
    const out = store.outputFirmware({ kind: 'folder' });
    await flush();
    expect(store.getState().confirm).toBeTruthy();
    store.answerConfirm(true);
    await out;
    await flush();

    expect(mocks.engine.build).toHaveBeenCalledTimes(1);
    const opts = mocks.engine.build.mock.calls[0][3];
    expect(opts.hlgPhoto).toBe(true);
    expect(opts.wbPerLook).toBe(true);
    expect(opts.halationAll).toBe(true);

    const lines = store.describeCopy({
      sha256: 'abc',
      kind: 'modified',
      changedBytes: 123,
      verified: true,
      slots: [],
      ratios: [],
      softFocus: [],
      adjSoftFocus: false,
      dateStamp: false,
      monoUnlock: false,
      extraSlots: [],
      hlgPhoto: true,
    });
    expect(lines).toContain(i18n.t('hlgLine'));
  });
});
