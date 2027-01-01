// SPDX-License-Identifier: GPL-2.0-only
// @mock-exempt: engine worker, host bridge, pixels and preview are external boundaries (same pattern as store-gr3.test.mjs)
// Flash enhancements: one switch for the engine's two additions (Direct Flash and, on GR IV 1.20 / 1.21, flash TTL), the saved
// state of earlier versions, a change of the base firmware and the build wiring.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
    directFlash: true,
    keepGf2On: true,
    ...(version !== '1.11' ? { flashTtl: true } : {}),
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

describe('Flash enhancements', () => {
  const both = () => [store.directFlashOn(), store.flashTtlOn()];
  const reopen = async (saved, version) => {
    mocks.files.set('project.json', new TextEncoder().encode(JSON.stringify({ v: 1, model: 'HDF', ...saved })));
    vi.resetModules();
    store = await import('../src/store');
    i18n = await import('../src/i18n');
    await store.init();
    await adopt(version);
  };
  const adopt = async (version) => {
    mocks.engine.open.mockResolvedValue(gr4Info(version));
    await store.adoptFirmware('fwdc248b.bin', version, new Uint8Array([1]));
  };
  /** Builds to a folder; gives the text of the question before the build and the options engine.build got. */
  const build = async () => {
    const out = store.outputFirmware({ kind: 'folder' });
    await flush();
    const asked = JSON.stringify(store.getState().confirm);
    store.answerConfirm(true);
    await out;
    return { asked, options: mocks.engine.build.mock.calls.at(-1)[3] };
  };

  it('is off at first; the switch sets the two together', () => {
    expect(store.flashPlusOn()).toBe(false);
    expect(both()).toEqual([false, false]);
    store.setFlashPlus(true);
    expect(store.flashPlusOn()).toBe(true);
    expect(both()).toEqual([true, true]);
    store.setFlashPlus(false);
    expect(store.flashPlusOn()).toBe(false);
    expect(both()).toEqual([false, false]);
  });

  it.each([
    ['only Direct Flash (before 0.8.17)', { directFlash: true }],
    ['Direct Flash on and flash TTL off', { directFlash: true, flashTtl: false }],
    ['only flash TTL', { flashTtl: true }],
  ])('a project saved with %s opens with the switch on, and builds the two', async (_name, saved) => {
    await reopen(saved, '1.21');
    expect(store.flashPlusOn()).toBe(true);
    const { asked, options } = await build();
    expect(options).toMatchObject({ directFlash: true, flashTtl: true });
    expect(asked).toContain(i18n.t('navFlashTtl'));
    expect(options.keepGf2On).toBeUndefined();
    // switching it off clears whatever was saved
    store.setFlashPlus(false);
    expect(both()).toEqual([false, false]);
  });

  it('switched on with GR IV 1.11 (Direct Flash alone there), flash TTL is built too once the base firmware is 1.20', async () => {
    await adopt('1.11');
    store.setFlashPlus(true);
    expect(both()).toEqual([true, false]);
    const old = await build();
    expect(old.options.directFlash).toBe(true);
    expect(old.options.flashTtl ?? false).toBe(false);
    expect(old.asked).not.toContain(i18n.t('navFlashTtl'));
    await adopt('1.20');
    expect(store.flashPlusOn()).toBe(true);
    expect((await build()).options).toMatchObject({ directFlash: true, flashTtl: true });
  });

  it('saves and builds Keep On without enabling the exposure modes', async () => {
    expect(store.keepGf2On()).toBe(false);
    store.setKeepGf2On(true);
    await flush();
    const saved = JSON.parse(new TextDecoder().decode(mocks.files.get('project.json')));
    expect(saved.keepGf2On).toBe(true);
    await reopen(saved, '1.11');
    expect(store.keepGf2On()).toBe(true);
    expect(store.extrasOn()).toBe(true);
    expect(both()).toEqual([false, false]);
    const { asked, options } = await build();
    expect(asked).toContain(i18n.t('keepGf2On'));
    expect(options.keepGf2On).toBe(true);
    expect(options.directFlash).toBeUndefined();
    expect(options.flashTtl).toBeUndefined();
    await adopt('1.21');
    store.setFlashPlus(true);
    expect((await build()).options).toMatchObject({ keepGf2On: true, directFlash: true, flashTtl: true });
    store.setKeepGf2On(false);
    expect((await build()).options.keepGf2On).toBeUndefined();
    expect(both()).toEqual([true, true]);
  });

  it('ignores a non-boolean project value and gates the switch on firmware support', async () => {
    await reopen({ keepGf2On: 'true' }, '1.21');
    expect(store.keepGf2On()).toBe(false);
    const info = gr4Info();
    delete info.features.keepGf2On;
    mocks.engine.open.mockResolvedValue(info);
    await store.adoptFirmware('fwdc248b.bin', '1.21', new Uint8Array([2]));
    store.setKeepGf2On(true);
    expect(store.getState().keepGf2On).toBe(false);
  });

  it('without the switch neither is built', async () => {
    store.setDateStamp(true);
    const { options } = await build();
    expect(options.directFlash ?? false).toBe(false);
    expect(options.flashTtl ?? false).toBe(false);
  });
});
