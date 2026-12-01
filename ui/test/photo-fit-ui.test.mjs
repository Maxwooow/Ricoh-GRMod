// SPDX-License-Identifier: GPL-2.0-only
// @mock-exempt: the engine worker, the host bridge, pixels and preview are external boundaries (same pattern as library.test.mjs); the store under test is real
// The photo fit of GR IV .cube imports (PR #42) on the real UI store with an in-memory host: on by default on the
// desktop program without a switch, off by default in the phone app, kept per preset with the project, its slow
// result kept and reused.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  mobile: false,
  engine: { open: vi.fn(), reset: vi.fn(), convert: vi.fn(), heartbeat: vi.fn(), ratio: vi.fn() },
  host: {
    available: true, info: { token: 'test', kind: 'test' },
    storeGet: vi.fn(), storeSet: vi.fn(), storeDel: vi.fn(), pickDirectory: vi.fn(), write: vi.fn(),
    volumes: vi.fn(), sidecar: vi.fn(), join: (...p) => p.join('/'),
  },
}));
vi.mock('../src/engine', () => ({ engine: mocks.engine, EngineError: class extends Error {} }));
vi.mock('../src/host', () => ({
  host: mocks.host, HostError: class extends Error {}, isAndroid: false, get isMobile() { return mocks.mobile; },
  sha256Hex: async (b) => (await import('node:crypto')).createHash('sha256').update(b).digest('hex'),
}));
vi.mock('../src/pixels', () => ({ ensureIconFont: vi.fn(), textIcon: vi.fn(() => new Uint8Array(1)), imageIcon: vi.fn(() => new Uint8Array(1)) }));
vi.mock('../src/preview', () => ({ decodePreview: vi.fn() }));

const caps = { build: true, presets: true, wallpaper: false, factoryEntry: false, bridge: false };
const gr4 = () => ({
  family: 'gr4', version: '1.11', filename: 'fwdc248b.bin', sha256: 'f'.repeat(64), models: ['HDF'], capabilities: caps,
  features: { softFocus: 'clarity', dateStamp: false, monoUnlock: false }, slots: [{ id: 'CY' }, { id: 'CG' }],
  contentArea: { film: { x0: 0, y0: 0, x1: 1, y1: 1 }, plain: { x0: 0, y0: 0, x1: 1, y1: 1 } }, factoryRatios: ['3:2'], factoryEntry: { files: [] }, tiles: { film: new Uint8Array(1), plain: new Uint8Array(1) },
});
const fitted = (title) => ({
  kind: 'cube', title, meanDE: 1, p95DE: 2, warnings: [], unsupported: [],
  params: { M1: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], ck: [new Float64Array([0, 0.5, 1]), new Float64Array([0, 0.5, 1]), new Float64Array([0, 0.5, 1])] },
  matrixQ13: new Int16Array([8192, 0, 0, 0, 8192, 0, 0, 0, 8192]), curves: [new Uint16Array([0, 65535]), new Uint16Array([0, 65535]), new Uint16Array([0, 65535])],
});
const file = (name, body) => ({ name, size: 10, arrayBuffer: async () => new TextEncoder().encode(body).buffer });

let store, files;
async function start(mobile) {
  vi.resetModules(); vi.clearAllMocks(); vi.useFakeTimers();
  mocks.mobile = mobile;
  files = new Map();
  mocks.host.storeSet.mockImplementation(async (key, value) => { files.set(key, typeof value === 'string' ? new TextEncoder().encode(value) : value); });
  mocks.host.storeDel.mockImplementation(async (key) => { files.delete(key); });
  mocks.host.storeGet.mockImplementation(async (key) => files.get(key) ?? null);
  mocks.host.volumes.mockResolvedValue([]); mocks.host.sidecar.mockResolvedValue(null);
  mocks.engine.reset.mockResolvedValue(true);
  mocks.engine.convert.mockImplementation(async (_kind, text, options) => fitted((options?.photoFit ? 'photo ' : '') + text));
  mocks.engine.open.mockResolvedValue(gr4());
  vi.stubGlobal('document', { hidden: true });
  store = await import('../src/store');
  await store.adoptFirmware('fwdc248b.bin', '1.11', new Uint8Array([1]));
}
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('photo fit of .cube imports (desktop)', () => {
  beforeEach(() => start(false));
  it('fits every new .cube with real photo colours, without a switch', async () => {
    await store.loadPresetFile('CY', file('warm.cube', 'LUT_3D_SIZE 2 warm'));
    expect(mocks.engine.convert).toHaveBeenCalledWith('cube', 'LUT_3D_SIZE 2 warm', { photoFit: true });
    const p = store.getState().slots.CY.preset;
    expect(p.photoFit).toBe(true);
    expect(p.result.title).toBe('photo LUT_3D_SIZE 2 warm');
  });
  it('leaves .xmp presets as they are', async () => {
    await store.loadPresetFile('CY', file('look.xmp', '<x:xmpmeta/>'));
    expect(mocks.engine.convert).toHaveBeenCalledWith('xmp', '<x:xmpmeta/>', {});
    expect(store.getState().slots.CY.preset.photoFit).toBeUndefined();
  });
  it('keeps the slow result and reuses it for the same LUT instead of fitting again', async () => {
    await store.loadPresetFile('CY', file('warm.cube', 'LUT_3D_SIZE 2 warm'));
    const kept = [...files.keys()].filter((k) => k.startsWith('fit-'));
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatch(/^fit-[0-9a-f]{60}$/);
    mocks.engine.convert.mockClear();
    await store.loadPresetFile('CG', file('warm.cube', 'LUT_3D_SIZE 2 warm'));
    expect(mocks.engine.convert).not.toHaveBeenCalled();
    expect(store.getState().slots.CG.preset.result.title).toBe('photo LUT_3D_SIZE 2 warm');
    expect(store.getState().slots.CG.preset.result.matrixQ13).toBeInstanceOf(Int16Array);
  });
  it('ignores the phone app\'s switch: a project saved with it off still gets the photo fit', async () => {
    store.setPhotoFit(false);
    await store.loadPresetFile('CG', file('cool.cube', 'LUT_3D_SIZE 2 cool'));
    expect(mocks.engine.convert).toHaveBeenLastCalledWith('cube', 'LUT_3D_SIZE 2 cool', { photoFit: true });
  });
});

describe('photo fit of .cube imports (phone)', () => {
  beforeEach(() => start(true));
  it('is off by default on a phone', async () => {
    expect(store.getState().photoFit).toBe(false);
    await store.loadPresetFile('CY', file('warm.cube', 'LUT_3D_SIZE 2 warm'));
    expect(mocks.engine.convert).toHaveBeenCalledWith('cube', 'LUT_3D_SIZE 2 warm', {});
    expect(store.getState().slots.CY.preset.photoFit).toBeUndefined();
  });
  it('switched on, later imports fit with photo colours; switched off again, earlier ones keep their photo fit', async () => {
    store.setPhotoFit(true);
    await store.loadPresetFile('CY', file('warm.cube', 'LUT_3D_SIZE 2 warm'));
    expect(mocks.engine.convert).toHaveBeenLastCalledWith('cube', 'LUT_3D_SIZE 2 warm', { photoFit: true });
    store.setPhotoFit(false);
    await store.loadPresetFile('CG', file('cool.cube', 'LUT_3D_SIZE 2 cool'));
    expect(mocks.engine.convert).toHaveBeenLastCalledWith('cube', 'LUT_3D_SIZE 2 cool', {});
    expect(store.getState().slots.CG.preset.photoFit).toBeUndefined();
    expect(store.getState().slots.CY.preset.photoFit).toBe(true);
  });
});
