// SPDX-License-Identifier: GPL-2.0-only
// @mock-exempt: the engine worker, the host bridge, pixels and preview are external boundaries (same pattern as store-gr3.test.mjs); the store under test is real
// The preset library on the real UI store with an in-memory host.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  engine: { open: vi.fn(), reset: vi.fn(), convert: vi.fn(), heartbeat: vi.fn(), ratio: vi.fn() },
  host: {
    available: true, info: { token: 'test', kind: 'test' },
    storeGet: vi.fn(), storeSet: vi.fn(), storeDel: vi.fn(), pickDirectory: vi.fn(), write: vi.fn(),
    volumes: vi.fn(), sidecar: vi.fn(), join: (...p) => p.join('/'),
  },
  pixels: { ensureIconFont: vi.fn(), textIcon: vi.fn(() => new Uint8Array(1)), imageIcon: vi.fn(() => new Uint8Array(1)) },
}));
vi.mock('../src/engine', () => ({ engine: mocks.engine, EngineError: class extends Error {} }));
vi.mock('../src/host', () => ({ host: mocks.host, HostError: class extends Error {}, sha256Hex: async () => 'test-hash', isAndroid: false, isMobile: true })); // as the phone app, where the photo fit of .cube imports can be switched off (photo-fit-ui.test.mjs covers it)
vi.mock('../src/pixels', () => mocks.pixels);
vi.mock('../src/preview', () => ({ decodePreview: vi.fn() }));

const caps = { build: true, presets: true, wallpaper: false, factoryEntry: false, bridge: false };
const NAMES = (text, capacity = 12) => ({ en: { text, capacity }, 'zh-CN': { text, capacity }, 'zh-TW': { text, capacity }, ja: { text, capacity }, ko: { text, capacity }, es: { text, capacity }, de: { text, capacity }, fr: { text, capacity } });
const ALLOWED = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('');
const gr4 = () => ({
  family: 'gr4', version: '1.11', filename: 'fwdc248b.bin', models: ['HDF'], capabilities: caps,
  features: { softFocus: 'clarity', dateStamp: false, monoUnlock: false },
  slots: [{ id: 'CY', defaultName: 'Cinema Yellow', icon: new Uint8Array(1), names: NAMES('Cinema Yellow') }, { id: 'CG', defaultName: 'Cinema Green', icon: new Uint8Array(1), names: NAMES('Cinema Green') }],
  allowed: { en: ALLOWED, 'zh-CN': ALLOWED, 'zh-TW': ALLOWED, ja: ALLOWED, ko: ALLOWED, es: ALLOWED, de: ALLOWED, fr: ALLOWED },
  contentArea: { film: { x0: 0, y0: 0, x1: 1, y1: 1 }, plain: { x0: 0, y0: 0, x1: 1, y1: 1 } }, factoryRatios: ['3:2'], factoryEntry: { files: [] }, tiles: { film: new Uint8Array(1), plain: new Uint8Array(1) },
});
const fitted = (title) => ({
  kind: 'cube', title, meanDE: 1, p95DE: 2, warnings: [], unsupported: [],
  params: { M1: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], ck: [new Float64Array([0, 0.5, 1]), new Float64Array([0, 0.5, 1]), new Float64Array([0, 0.5, 1])] },
  matrixQ13: new Int16Array([8192, 0, 0, 0, 8192, 0, 0, 0, 8192]), curves: [new Uint16Array([0, 65535]), new Uint16Array([0, 65535]), new Uint16Array([0, 65535])],
});
const file = (name, body) => ({ name, size: 10, arrayBuffer: async () => new TextEncoder().encode(body).buffer });

let store, files;
beforeEach(async () => {
  vi.resetModules(); vi.clearAllMocks(); vi.useFakeTimers();
  files = new Map();
  mocks.host.available = true;
  mocks.host.storeSet.mockImplementation(async (key, value) => { files.set(key, typeof value === 'string' ? new TextEncoder().encode(value) : value); });
  mocks.host.storeDel.mockImplementation(async (key) => { files.delete(key); });
  mocks.host.storeGet.mockImplementation(async (key) => files.get(key) ?? null);
  mocks.host.volumes.mockResolvedValue([]); mocks.host.sidecar.mockResolvedValue(null);
  mocks.engine.reset.mockResolvedValue(true);
  mocks.engine.convert.mockImplementation(async (_kind, text) => fitted('Look ' + text.length));
  mocks.engine.open.mockResolvedValue(gr4());
  vi.stubGlobal('document', { hidden: true });
  store = await import('../src/store');
  store.setPhotoFit(false); // off, as by default in the phone app (the photo fit has its own tests: photo-fit-ui.test.mjs)
  store.set({ lang: 'en' });
  await store.adoptFirmware('fwdc248b.bin', '1.11', new Uint8Array([1]));
  await store.loadPresetFile('CY', file('warm.cube', 'LUT_3D_SIZE 2 warm'));
  mocks.engine.convert.mockClear();
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const index = () => JSON.parse(new TextDecoder().decode(files.get('library.json')));

describe('preset library', () => {
  it('starts empty: the library ships no presets of its own', async () => {
    await store.loadLibrary();
    expect(store.getState().library).toEqual([]);
    expect(store.libraryFor()).toEqual([]);
  });
  it('saving a preset writes the index, the source and the fit to the library files', async () => {
    expect(await store.saveToLibrary('CY', 'Warm')).toBe(true);
    const [e] = index().entries;
    expect(index().v).toBe(1);
    expect(e).toMatchObject({ name: 'Warm', kind: 'cube', family: 'gr4', fileName: 'warm.cube' });
    expect(new TextDecoder().decode(files.get('library-' + e.id))).toBe('LUT_3D_SIZE 2 warm');
    expect(files.has('library-' + e.id + '-fit')).toBe(true);
    expect(store.getState().library).toHaveLength(1);
    // shell/internal/server/store.go keyPattern: the desktop host accepts only these keys
    for (const k of mocks.host.storeSet.mock.calls.map((c) => c[0])) expect(k, k).toMatch(/^[a-z0-9][a-z0-9._-]{0,63}$/);
  });
  it('defaults the name to the preset title and replaces an entry saved under the same name', async () => {
    expect(store.defaultLibraryName('CY')).toBe(store.getState().slots.CY.preset.result.title);
    await store.saveToLibrary('CY', 'Warm'); await store.saveToLibrary('CY', 'Warm');
    expect(index().entries).toHaveLength(1);
  });
  it('saves nothing for a slot without a fitted preset or a blank name', async () => {
    expect(await store.saveToLibrary('CG', 'Nothing')).toBe(false);
    expect(await store.saveToLibrary('CY', '   ')).toBe(false);
    expect(files.has('library.json')).toBe(false);
  });
  it('applies to another slot with the same params and no fitting when the options match', async () => {
    await store.saveToLibrary('CY', 'Warm');
    const id = index().entries[0].id;
    expect(await store.applyFromLibrary('CG', id)).toBe(true);
    expect(mocks.engine.convert).not.toHaveBeenCalled();
    const a = store.getState().slots.CY.preset.result, b = store.getState().slots.CG.preset.result;
    expect(b.params).toEqual(a.params);
    expect(b.params.ck[0]).toBeInstanceOf(Float64Array);
    expect(b.matrixQ13).toBeInstanceOf(Int16Array);
    expect(store.getState().slots.CG.preset).toMatchObject({ fileName: 'warm.cube', busy: false });
    expect(new TextDecoder().decode(files.get('preset-cg'))).toBe('LUT_3D_SIZE 2 warm'); // kept in the project like an imported file
    expect(store.getState().libraryPicker).toBeUndefined();
  });
  it('refits the stored source when the options differ (an added slot fits with hue sectors)', async () => {
    await store.saveToLibrary('CY', 'Warm');
    const id = index().entries[0].id;
    store.setExtraCount(1);
    const x = store.getState().extras[0].key;
    mocks.engine.convert.mockClear();
    await store.applyFromLibrary(x, id);
    expect(mocks.engine.convert).toHaveBeenCalledWith('cube', 'LUT_3D_SIZE 2 warm', { hue: true });
    expect(store.getState().extras[0].preset).toMatchObject({ fileName: 'warm.cube', busy: false });
  });
  it('refits once after an app update (a newer version may fit better) and keeps the new fit', async () => {
    mocks.host.info = { token: 'test', kind: 'test', version: '0.9.3' };
    await store.saveToLibrary('CY', 'Warm');
    const id = index().entries[0].id;
    expect(index().entries[0].fit.startsWith('0.9.3|')).toBe(true);
    mocks.host.info = { token: 'test', kind: 'test', version: '0.9.4' };
    mocks.engine.convert.mockClear();
    await store.applyFromLibrary('CG', id);
    expect(mocks.engine.convert).toHaveBeenCalledTimes(1);
    expect(index().entries[0].fit.startsWith('0.9.4|')).toBe(true);
    mocks.engine.convert.mockClear();
    await store.applyFromLibrary('CY', id);
    expect(mocks.engine.convert).not.toHaveBeenCalled();
    mocks.host.info = { token: 'test', kind: 'test' };
  });
  it('does not replace the stored fit with one made for other options', async () => {
    await store.saveToLibrary('CY', 'Warm');
    const before = index().entries[0].fit;
    store.setExtraCount(1);
    await store.applyFromLibrary(store.getState().extras[0].key, index().entries[0].id);
    expect(index().entries[0].fit).toBe(before);
  });
  it('refits when the stored fit cannot be read back', async () => {
    await store.saveToLibrary('CY', 'Warm');
    const id = index().entries[0].id;
    files.set('library-' + id + '-fit', new TextEncoder().encode('{broken'));
    mocks.engine.convert.mockClear();
    expect(await store.applyFromLibrary('CG', id)).toBe(true);
    expect(mocks.engine.convert).toHaveBeenCalledWith('cube', 'LUT_3D_SIZE 2 warm', {});
  });
  it('never offers or applies a GR III entry on a GR IV slot', async () => {
    files.set('library.json', new TextEncoder().encode(JSON.stringify({ v: 1, entries: [{ id: 'g3', name: 'Film', kind: 'cube', family: 'gr3', fileName: 'f.cube', date: 1 }] })));
    files.set('library-g3', new TextEncoder().encode('LUT_3D_SIZE 2 g3'));
    await store.saveToLibrary('CY', 'Warm'); // loads the index too
    expect(store.getState().library.map((e) => e.id)).toContain('g3');
    expect(store.libraryFor().map((e) => e.name)).toEqual(['Warm']);
    expect(await store.applyFromLibrary('CG', 'g3')).toBe(false);
    expect(mocks.engine.convert).not.toHaveBeenCalled();
    expect(store.getState().slots.CG.preset).toBeUndefined();
  });
  it('offers each family its own entries across a camera switch and survives a restart', async () => {
    await store.saveToLibrary('CY', 'Warm');
    store.setModel('GR3_HDF');
    expect(store.libraryFor()).toEqual([]);
    vi.resetModules();
    const again = await import('../src/store');
    await again.loadLibrary();
    expect(again.getState().library.map((e) => e.name)).toEqual(['Warm']);
  });
  it('opens and closes the dialog for a slot in either mode', () => {
    store.openLibrary('CG', 'apply');
    expect(store.getState().libraryPicker).toEqual({ slot: 'CG', mode: 'apply' });
    store.closeLibrary();
    expect(store.getState().libraryPicker).toBeUndefined();
  });
  it('deletes an entry and its files only after confirmation', async () => {
    await store.saveToLibrary('CY', 'Warm');
    const id = index().entries[0].id;
    const declined = store.deleteLibraryEntry(id);
    await vi.advanceTimersByTimeAsync(1);
    expect(store.getState().confirm).toBeTruthy();
    store.answerConfirm(false);
    await declined;
    expect(index().entries).toHaveLength(1);
    expect(files.has('library-' + id)).toBe(true);
    const done = store.deleteLibraryEntry(id);
    await vi.advanceTimersByTimeAsync(1);
    store.answerConfirm(true);
    await done;
    expect(index().entries).toEqual([]);
    expect(files.has('library-' + id)).toBe(false);
    expect(files.has('library-' + id + '-fit')).toBe(false);
  });
  it('treats a damaged index as an empty library', async () => {
    files.set('library.json', new TextEncoder().encode('{not json'));
    await store.loadLibrary();
    expect(store.getState().library).toEqual([]);
  });
  it('save, apply, rename, apply again, delete: the sequence a user actually goes through', async () => {
    await store.saveToLibrary('CY', 'Warm');
    const id = index().entries[0].id;
    await store.applyFromLibrary('CG', id);
    expect(await store.renameLibraryEntry(id, 'Golden')).toBe('ok');
    await store.applyFromLibrary('CG', id); // the renamed entry still applies: files are keyed by id
    expect(store.getState().slots.CG.preset.fileName).toBe('warm.cube');
    const done = store.deleteLibraryEntry(id);
    await vi.advanceTimersByTimeAsync(1); store.answerConfirm(true); await done;
    expect(await store.applyFromLibrary('CG', id)).toBe(false);
    expect(store.getState().slots.CG.preset).toBeTruthy(); // the slot keeps its own copy
  });
});

describe('library rename, search and sort', () => {
  beforeEach(async () => {
    await store.saveToLibrary('CY', 'Warm');
    await store.loadPresetFile('CY', file('Cool-Tone.cube', 'LUT_3D_SIZE 2 cool'));
    await store.saveToLibrary('CY', 'Cool');
  });
  it('renames an entry, persists it to library.json and keeps id, date and files', async () => {
    const before = index().entries.find((e) => e.name === 'Warm');
    expect(await store.renameLibraryEntry(before.id, '  Golden hour ')).toBe('ok');
    const after = index().entries.find((e) => e.id === before.id);
    expect(after).toMatchObject({ name: 'Golden hour', date: before.date, fileName: 'warm.cube' });
    expect(store.getState().library.find((e) => e.id === before.id).name).toBe('Golden hour');
    expect(files.has('library-' + before.id)).toBe(true);
    expect(await store.renameLibraryEntry(before.id, 'Golden hour')).toBe('ok'); // unchanged: no clash with itself
  });
  it('rejects a duplicate name in the same family, a blank name and an unknown id, writing nothing', async () => {
    const warm = index().entries.find((e) => e.name === 'Warm');
    const raw = files.get('library.json');
    expect(await store.renameLibraryEntry(warm.id, 'Cool')).toBe('exists');
    expect(await store.renameLibraryEntry(warm.id, '   ')).toBe('empty');
    expect(await store.renameLibraryEntry('nope', 'X')).toBe('missing');
    expect(files.get('library.json')).toBe(raw);
    expect(store.getState().library.map((e) => e.name).sort()).toEqual(['Cool', 'Warm']);
  });
  it('a name used by the other camera family is allowed', async () => {
    const warm = index().entries.find((e) => e.name === 'Warm');
    files.set('library.json', new TextEncoder().encode(JSON.stringify({ v: 1, entries: [...index().entries, { id: 'g3', name: 'Mine', kind: 'cube', family: 'gr3', fileName: 'm.cube', date: 1 }] })));
    vi.resetModules();
    const again = await import('../src/store');
    await again.loadLibrary();
    expect(await again.renameLibraryEntry(warm.id, 'Mine')).toBe('ok');
  });
  it('search matches name and file name case-insensitively; sort is newest first or by name', () => {
    const e = (id, name, fileName, date) => ({ id, name, kind: 'cube', family: 'gr4', fileName, date });
    const list = [e('a', 'Warm', 'one.cube', 1), e('b', 'cool', 'Film-TONE.cube', 3), e('c', 'Amber', 'two.xmp', 2)];
    expect(store.searchLibrary(list, ' WARM ').map((x) => x.id)).toEqual(['a']);
    expect(store.searchLibrary(list, 'tone').map((x) => x.id)).toEqual(['b']);
    expect(store.searchLibrary(list, '.xmp').map((x) => x.id)).toEqual(['c']);
    expect(store.searchLibrary(list, 'zzz')).toEqual([]);
    expect(store.searchLibrary(list, '  ')).toHaveLength(3);
    expect(store.sortLibrary(list, 'new').map((x) => x.id)).toEqual(['b', 'c', 'a']);
    expect(store.sortLibrary(list, 'name').map((x) => x.id)).toEqual(['c', 'b', 'a']);
    expect(store.LIBRARY_SEARCH_MIN).toBe(5);
  });
});

// A minimal PNG (1x1): only the signature matters to the library, which stores it unchanged.
const PNG = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
const PNG2 = new Uint8Array([...PNG, 7]);
const enc = (s) => new TextEncoder().encode(s);
const pngUrl = () => store.dataUrlFromPngBytes(PNG);
const rawEntry = (id, name, extra = {}) => ({ id, name, kind: 'cube', family: 'gr4', fileName: name.toLowerCase() + '.cube', date: 1, ...extra });
/** An added slot with a fitted preset (the same conversion the beforeEach setup makes for CY). */
const addExtraWithPreset = async (presetName, name) => {
  store.setExtraCount(store.getState().extras.length + 1);
  const key = store.getState().extras.at(-1).key;
  await store.loadPresetFile(key, file(presetName, 'LUT_3D_SIZE 2 ' + presetName));
  if (name) store.setExtraName(key, name);
  return key;
};
const byId = () => Object.fromEntries(store.getState().library.map((e) => [e.id, e]));

describe('preset library slot labels and icons', () => {
  it('round-trips a factory text icon and an added slot image icon through library.json and a restart', async () => {
    mocks.host.storeSet.mockClear();
    store.setName('CY', 'en', '  Sunny  ');
    store.patchSlot('CY', { icon: { mode: 'text', style: 'film', text: '  400  ' } });
    expect(await store.saveToLibrary('CY', 'Warm')).toBe(true);
    const extra = await addExtraWithPreset('night.cube', 'Night');
    store.patchSlot(extra, { icon: { mode: 'image', style: 'plain', text: 'ignored', image: pngUrl() } });
    expect(await store.saveToLibrary(extra, 'Night')).toBe(true);

    const warm = index().entries.find((e) => e.name === 'Warm');
    const night = index().entries.find((e) => e.name === 'Night');
    expect(warm).toMatchObject({ slotName: 'Sunny', icon: { mode: 'text', style: 'film', text: '400' } });
    expect(night).toMatchObject({ slotName: 'Night', icon: { mode: 'image', style: 'plain', hasImage: true } });
    expect(files.get(store.libIconKey(night.id))).toEqual(PNG);
    expect(files.has(store.libIconKey(warm.id))).toBe(false);
    expect(JSON.stringify(index())).not.toContain('data:');
    // shell/internal/server/store.go keyPattern: every key the store is given
    for (const key of mocks.host.storeSet.mock.calls.map((c) => c[0])) expect(key, key).toMatch(/^[a-z0-9][a-z0-9._-]{0,63}$/);
    // DEC-LIBRARY-001: the icon bytes are written before the index that names them
    const keys = mocks.host.storeSet.mock.calls.map((c) => c[0]);
    expect(keys.lastIndexOf(store.libIconKey(night.id))).toBeLessThan(keys.lastIndexOf('library.json'));

    vi.resetModules();
    const again = await import('../src/store');
    await again.loadLibrary();
    const reloaded = again.getState().library;
    expect(reloaded.find((e) => e.id === warm.id)).toMatchObject({ slotName: 'Sunny', icon: { mode: 'text', style: 'film', text: '400' } });
    expect(reloaded.find((e) => e.id === night.id)).toMatchObject({ slotName: 'Night', icon: { mode: 'image', style: 'plain', hasImage: true } });
    expect(await again.readLibraryIcon(night.id)).toEqual(PNG);
    expect(await again.readLibraryIcon(warm.id)).toBeNull();
  });
  it('leaves out the GR Mod placeholder of an unnamed added slot and an empty text label', async () => {
    const key = await addExtraWithPreset('plain.cube', '');
    store.patchSlot(key, { icon: { mode: 'text', style: 'film', text: '   ' } });
    expect(await store.saveToLibrary(key, 'Unnamed')).toBe(true);
    expect(index().entries[0].slotName).toBeUndefined();
    expect(index().entries[0].icon).toEqual({ mode: 'text', style: 'film' });
  });
  it('saves no icon when the slot picture is not a PNG data URL', async () => {
    store.patchSlot('CY', { icon: { mode: 'image', style: 'film', text: '', image: 'data:image/jpeg;base64,AAAA' } });
    expect(await store.saveToLibrary('CY', 'NoIcon')).toBe(true);
    expect(index().entries[0].icon).toBeUndefined();
    expect([...files.keys()].some((k) => k.endsWith('-icon'))).toBe(false);
  });
  it('deletes the old icon file when an image entry is overwritten by a text or original-icon entry', async () => {
    const key = await addExtraWithPreset('mood.cube', 'Mood');
    store.patchSlot(key, { icon: { mode: 'image', style: 'film', text: '', image: pngUrl() } });
    await store.saveToLibrary(key, 'Mood');
    let e = index().entries.find((x) => x.name === 'Mood');
    expect(files.has(store.libIconKey(e.id))).toBe(true);

    store.patchSlot(key, { icon: { mode: 'text', style: 'film', text: 'X' } });
    expect(await store.saveToLibrary(key, 'Mood')).toBe(true);
    e = index().entries.find((x) => x.name === 'Mood');
    expect(e.icon).toEqual({ mode: 'text', style: 'film', text: 'X' });
    expect(files.has(store.libIconKey(e.id))).toBe(false);

    store.patchSlot(key, { icon: { mode: 'image', style: 'plain', text: '', image: pngUrl() } });
    await store.saveToLibrary(key, 'Mood');
    e = index().entries.find((x) => x.name === 'Mood');
    expect(files.has(store.libIconKey(e.id))).toBe(true);
    store.patchSlot(key, { icon: { mode: 'keep', style: 'film', text: '' } });
    expect(await store.saveToLibrary(key, 'Mood')).toBe(true);
    e = index().entries.find((x) => x.name === 'Mood');
    expect(e.icon).toBeUndefined();
    expect(files.has(store.libIconKey(e.id))).toBe(false);
  });
  it('loads an older v1 entry and applies it without touching the target slot name or icon', async () => {
    files.set('library.json', enc(JSON.stringify({ v: 1, entries: [rawEntry('old1', 'Legacy')] })));
    files.set('library-old1', enc('LUT_3D_SIZE 2 legacy'));
    await store.loadLibrary();
    store.setName('CG', 'en', 'Keep Me');
    store.patchSlot('CG', { icon: { mode: 'text', style: 'plain', text: 'OLD' } });
    expect(await store.applyFromLibrary('CG', 'old1')).toBe(true);
    expect(store.getState().slots.CG.names.en).toBe('Keep Me');
    expect(store.getState().slots.CG.icon).toMatchObject({ mode: 'text', style: 'plain', text: 'OLD' });
    expect(store.getState().slots.CG.icon.image).toBeUndefined();
    expect(store.getState().slots.CG.preset.fileName).toBe('legacy.cube');
  });
  it('sanitizes slot labels and icons read from a v1 index', async () => {
    files.set('library.json', enc(JSON.stringify({ v: 1, entries: [
      rawEntry('a1', 'A', { slotName: '   ', icon: { mode: 'text', style: 'film', text: '   ' } }),
      rawEntry('b1', 'B', { slotName: '  Label  ', icon: { mode: 'text', style: 'plain', text: '  ABCDEFGHIJ  ' } }),
      rawEntry('c1', 'C', { icon: { mode: 'image', style: 'film', hasImage: false } }),
      rawEntry('d1', 'D', { icon: { mode: 'image', style: 'plain', hasImage: true } }),
      rawEntry('e1', 'E', { icon: { mode: 'bogus', style: 'film' } }),
    ] })));
    await store.loadLibrary();
    expect(byId().a1.slotName).toBeUndefined();
    expect(byId().a1.icon).toEqual({ mode: 'text', style: 'film' });
    expect(byId().b1.slotName).toBe('Label');
    expect(byId().b1.icon).toEqual({ mode: 'text', style: 'plain', text: 'ABCDEFGH' });
    expect(byId().c1.icon).toBeUndefined();
    expect(byId().d1.icon).toEqual({ mode: 'image', style: 'plain', hasImage: true });
    expect(byId().e1.icon).toBeUndefined();
  });
  it('search matches the slot label as well as the name and file name', () => {
    const list = [rawEntry('a', 'Warm'), { ...rawEntry('b', 'Cool'), slotName: 'Evening' }];
    expect(store.searchLibrary(list, ' even ').map((e) => e.id)).toEqual(['b']);
    expect(store.searchLibrary(list, 'warm').map((e) => e.id)).toEqual(['a']);
  });
  it('converts PNG icon bytes and data URLs in both directions, in chunks', () => {
    expect(store.libIconKey('abc')).toBe('library-abc-icon');
    expect(store.pngBytesFromDataUrl(pngUrl())).toEqual(PNG);
    expect(store.dataUrlFromPngBytes(PNG)).toBe(pngUrl());
    // the standard base64 alphabet, as canvas.toDataURL writes it (PNG is 61 bytes: one '==' padding group)
    expect(pngUrl()).toBe('data:image/png;base64,' + Buffer.from(PNG).toString('base64'));
    expect(store.pngBytesFromDataUrl('data:image/png;base64,' + Buffer.from(PNG).toString('base64'))).toEqual(PNG);
    expect(store.pngBytesFromDataUrl('data:image/jpeg;base64,AAAA')).toBeNull();
    expect(store.pngBytesFromDataUrl('data:image/png;base64,AAAA')).toBeNull();
    expect(store.dataUrlFromPngBytes(new Uint8Array([1, 2, 3]))).toBeNull();
    const big = new Uint8Array(200_000); big.set(PNG);
    expect(store.pngBytesFromDataUrl(store.dataUrlFromPngBytes(big))).toEqual(big);
    expect(store.dataUrlFromPngBytes(big)).toBe('data:image/png;base64,' + Buffer.from(big).toString('base64'));
  });
  it('degrades an icon picture that cannot be decoded without an unhandled rejection', async () => {
    store.patchSlot('CY', { icon: { mode: 'image', style: 'film', text: '', image: pngUrl(), pixels: new Uint8Array(1) } });
    await expect(store.renderIcon('CY')).resolves.toBeUndefined();
    expect(store.getState().slots.CY.icon.pixels).toBeUndefined();
  });
});

describe('applying library metadata to slots', () => {
  it('restores an added slot name and a text icon, and renders it', async () => {
    const key = await addExtraWithPreset('evening.cube', 'Evening');
    store.patchSlot(key, { icon: { mode: 'text', style: 'plain', text: 'EVE' } });
    await store.saveToLibrary(key, 'Evening');
    const e = index().entries.find((x) => x.name === 'Evening');
    store.setExtraName(key, 'Changed');
    store.patchSlot(key, { icon: { mode: 'text', style: 'film', text: 'NO' } });
    mocks.pixels.textIcon.mockClear();
    expect(await store.applyFromLibrary(key, e.id)).toBe(true);
    const x = store.getState().extras.find((s) => s.key === key);
    expect(store.extraName(x)).toBe('Evening');
    expect(x.icon).toMatchObject({ mode: 'text', style: 'plain', text: 'EVE' });
    expect(mocks.pixels.textIcon).toHaveBeenCalled();
  });
  it('restores an added slot image icon', async () => {
    const key = await addExtraWithPreset('night.cube', 'Night');
    store.patchSlot(key, { icon: { mode: 'image', style: 'plain', text: '', image: pngUrl() } });
    await store.saveToLibrary(key, 'Night');
    const e = index().entries.find((x) => x.name === 'Night');
    store.setExtraName(key, 'Other');
    store.patchSlot(key, { icon: { mode: 'text', style: 'film', text: 'NO' } });
    expect(await store.applyFromLibrary(key, e.id)).toBe(true);
    const x = store.getState().extras.find((s) => s.key === key);
    expect(store.extraName(x)).toBe('Night');
    expect(x.icon).toMatchObject({ mode: 'image', style: 'plain' });
    expect(store.pngBytesFromDataUrl(x.icon.image)).toEqual(PNG);
  });
  it('restores a valid factory slot name and icon, leaving the LUT applied', async () => {
    store.setName('CY', 'en', 'Sunny');
    store.patchSlot('CY', { icon: { mode: 'text', style: 'plain', text: '400' } });
    await store.saveToLibrary('CY', 'Warm');
    const e = index().entries[0];
    store.setName('CG', 'en', 'Other');
    store.patchSlot('CG', { icon: { mode: 'text', style: 'film', text: 'NO' } });
    mocks.pixels.textIcon.mockClear();
    expect(await store.applyFromLibrary('CG', e.id)).toBe(true);
    expect(store.getState().slots.CG.names.en).toBe('Sunny');
    expect(store.getState().slots.CG.icon).toMatchObject({ mode: 'text', style: 'plain', text: '400' });
    expect(mocks.pixels.textIcon).toHaveBeenCalled();
    expect(store.getState().slots.CG.preset.fileName).toBe('warm.cube');
  });
  it('skips an overlong or disallowed factory name but still restores the icon and the LUT', async () => {
    const icon = { mode: 'text', style: 'plain', text: '400' };
    files.set('library.json', enc(JSON.stringify({ v: 1, entries: [
      rawEntry('b1', 'Long', { slotName: 'ABCDEFGHIJKLMNOP', icon }),
      rawEntry('b2', 'Odd', { slotName: 'Bad✦', icon }),
    ] })));
    files.set('library-b1', enc('LUT_3D_SIZE 2 long'));
    files.set('library-b2', enc('LUT_3D_SIZE 2 odd'));
    await store.loadLibrary();
    store.setName('CG', 'en', 'Keep');
    store.patchSlot('CG', { icon: { mode: 'text', style: 'film', text: 'NO' } });
    expect(await store.applyFromLibrary('CG', 'b1')).toBe(true);
    expect(store.getState().slots.CG.names.en).toBe('Keep');
    expect(store.getState().slots.CG.icon).toMatchObject({ mode: 'text', style: 'plain', text: '400' });
    expect(store.getState().slots.CG.preset.fileName).toBe('long.cube');

    store.setName('CG', 'en', 'Keep2');
    store.patchSlot('CG', { icon: { mode: 'text', style: 'film', text: 'NO' } });
    expect(await store.applyFromLibrary('CG', 'b2')).toBe(true);
    expect(store.getState().slots.CG.names.en).toBe('Keep2');
    expect(store.getState().slots.CG.icon).toMatchObject({ mode: 'text', style: 'plain', text: '400' });
    expect(store.getState().slots.CG.preset.fileName).toBe('odd.cube');
  });
  it('skips a factory slot name that exceeds a narrower camera language capacity (e.g. zh-CN 6 chars)', async () => {
    const info = gr4();
    info.slots = info.slots.map((s) => ({ ...s, names: { ...s.names, 'zh-CN': { text: s.defaultName, capacity: 6 } } }));
    mocks.engine.open.mockResolvedValueOnce(info);
    await store.adoptFirmware('fwdc248b.bin', '1.11', new Uint8Array([1]));
    store.set({ lang: 'zh-CN' });
    files.set('library.json', enc(JSON.stringify({ v: 1, entries: [
      rawEntry('cjk1', 'Portra', { slotName: 'Portra 400', icon: { mode: 'text', style: 'plain', text: 'P400' } }),
    ] })));
    files.set('library-cjk1', enc('LUT_3D_SIZE 2 portra'));
    await store.loadLibrary();
    store.setName('CG', 'zh-CN', '电影绿');
    expect(await store.applyFromLibrary('CG', 'cjk1')).toBe(true);
    expect(store.getState().slots.CG.names['zh-CN']).toBe('电影绿');
    expect(store.getState().slots.CG.icon).toMatchObject({ mode: 'text', style: 'plain', text: 'P400' });
    expect(store.getState().slots.CG.preset.fileName).toBe('portra.cube');
  });
  it('still applies the preset when an entry icon file is missing, corrupt or unreadable', async () => {
    const key = await addExtraWithPreset('night.cube', 'Night');
    store.patchSlot(key, { icon: { mode: 'image', style: 'plain', text: '', image: pngUrl() } });
    await store.saveToLibrary(key, 'Night');
    const e = index().entries.find((x) => x.name === 'Night');
    const targetIcon = () => store.getState().extras.find((x) => x.key === key).icon;
    const resetTarget = () => { store.setExtraName(key, 'Target'); store.patchSlot(key, { icon: { mode: 'text', style: 'film', text: 'NO' } }); };

    files.delete(store.libIconKey(e.id));
    resetTarget();
    expect(await store.applyFromLibrary(key, e.id)).toBe(true);
    expect(targetIcon()).toMatchObject({ mode: 'text', style: 'film', text: 'NO' });

    files.set(store.libIconKey(e.id), new Uint8Array([1, 2, 3, 4]));
    resetTarget();
    expect(await store.applyFromLibrary(key, e.id)).toBe(true);
    expect(targetIcon()).toMatchObject({ mode: 'text', style: 'film', text: 'NO' });

    files.set(store.libIconKey(e.id), PNG);
    mocks.host.storeGet.mockImplementation(async (k) => { if (k === store.libIconKey(e.id)) throw new Error('io'); return files.get(k) ?? null; });
    resetTarget();
    expect(await store.applyFromLibrary(key, e.id)).toBe(true);
    expect(targetIcon()).toMatchObject({ mode: 'text', style: 'film', text: 'NO' });
    expect(store.getState().extras.find((x) => x.key === key).preset.fileName).toBe('night.cube');
  });
});

describe('editing and deleting library entries', () => {
  const saveTwo = async () => {
    await store.saveToLibrary('CY', 'Warm');
    await store.loadPresetFile('CY', file('Cool-Tone.cube', 'LUT_3D_SIZE 2 cool'));
    await store.saveToLibrary('CY', 'Cool');
  };
  it('edits the name, slot label, style and text of an entry in place', async () => {
    await store.saveToLibrary('CY', 'Warm');
    const before = index().entries[0];
    expect(await store.updateLibraryEntry(before.id, { name: ' Golden ', slotName: ' New Label ', icon: { mode: 'text', style: 'plain', text: ' 800 ' } })).toBe('ok');
    const after = index().entries.find((e) => e.id === before.id);
    expect(after).toMatchObject({ name: 'Golden', slotName: 'New Label', date: before.date, fileName: before.fileName });
    expect(after.icon).toEqual({ mode: 'text', style: 'plain', text: '800' });
    expect(files.has('library-' + before.id)).toBe(true);
    expect(store.getState().library.find((e) => e.id === before.id).name).toBe('Golden');
    expect(await store.updateLibraryEntry(before.id, { slotName: null })).toBe('ok');
    expect(index().entries.find((e) => e.id === before.id).slotName).toBeUndefined();
    expect(await store.updateLibraryEntry(before.id, { slotName: '   ' })).toBe('ok');
    expect(index().entries.find((e) => e.id === before.id).slotName).toBeUndefined();
  });
  it('switches text to image, replaces and keeps the picture, then clears the icon', async () => {
    await store.saveToLibrary('CY', 'Warm');
    const id = index().entries[0].id;
    expect(await store.updateLibraryEntry(id, { icon: { mode: 'image', style: 'film', imageBytes: PNG } })).toBe('ok');
    expect(index().entries[0].icon).toEqual({ mode: 'image', style: 'film', hasImage: true });
    expect(files.get(store.libIconKey(id))).toEqual(PNG);

    expect(await store.updateLibraryEntry(id, { icon: { mode: 'image', style: 'plain', keepExistingImage: true } })).toBe('ok');
    expect(index().entries[0].icon).toEqual({ mode: 'image', style: 'plain', hasImage: true });
    expect(files.get(store.libIconKey(id))).toEqual(PNG);

    expect(await store.updateLibraryEntry(id, { icon: { mode: 'image', style: 'plain', imageBytes: PNG2 } })).toBe('ok');
    expect(files.get(store.libIconKey(id))).toEqual(PNG2);
    expect(await store.updateLibraryEntry(id, { icon: { mode: 'image', style: 'plain' } })).toBe('missing-image');

    expect(await store.updateLibraryEntry(id, { icon: { mode: 'text', style: 'film', text: 'X' } })).toBe('ok');
    expect(index().entries[0].icon).toEqual({ mode: 'text', style: 'film', text: 'X' });
    expect(files.has(store.libIconKey(id))).toBe(false);

    await store.updateLibraryEntry(id, { icon: { mode: 'image', style: 'film', imageBytes: PNG } });
    expect(files.has(store.libIconKey(id))).toBe(true);
    expect(await store.updateLibraryEntry(id, { icon: { mode: 'none' } })).toBe('ok');
    expect(index().entries[0].icon).toBeUndefined();
    expect(files.has(store.libIconKey(id))).toBe(false);
  });
  it('rejects a bad slot label, an empty or duplicate name and an unknown entry without writing', async () => {
    await saveTwo();
    const warm = index().entries.find((e) => e.name === 'Warm');
    const raw = files.get('library.json');
    expect(await store.updateLibraryEntry(warm.id, { slotName: 'ABCDEFGHIJKLMNOP' })).toBe('bad-slot-name');
    expect(await store.updateLibraryEntry(warm.id, { slotName: 'Bad✦' })).toBe('bad-slot-name');
    expect(await store.updateLibraryEntry(warm.id, { icon: { mode: 'image', style: 'film', imageBytes: new Uint8Array([1, 2, 3]) } })).toBe('missing-image');
    expect(files.has(store.libIconKey(warm.id))).toBe(false);
    expect(await store.updateLibraryEntry(warm.id, { name: '   ' })).toBe('empty');
    expect(await store.updateLibraryEntry(warm.id, { name: 'Cool' })).toBe('exists');
    expect(await store.updateLibraryEntry('nope', { name: 'X' })).toBe('missing');
    expect(files.get('library.json')).toBe(raw);
    expect(store.getState().library.map((e) => e.name).sort()).toEqual(['Cool', 'Warm']);
  });
  it('returns failed and leaves the index alone when the icon bytes cannot be written', async () => {
    await store.saveToLibrary('CY', 'Warm');
    const id = index().entries[0].id;
    const raw = files.get('library.json');
    mocks.host.storeSet.mockImplementation(async (key, value) => {
      if (key.endsWith('-icon')) throw new Error('io');
      files.set(key, typeof value === 'string' ? enc(value) : value);
    });
    expect(await store.updateLibraryEntry(id, { icon: { mode: 'image', style: 'film', imageBytes: PNG } })).toBe('failed');
    expect(files.get('library.json')).toBe(raw);
  });
  it('deletes the icon file with the entry', async () => {
    const key = await addExtraWithPreset('gone.cube', 'Gone');
    store.patchSlot(key, { icon: { mode: 'image', style: 'film', text: '', image: pngUrl() } });
    await store.saveToLibrary(key, 'Gone');
    const e = index().entries.find((x) => x.name === 'Gone');
    const done = store.deleteLibraryEntry(e.id);
    await vi.advanceTimersByTimeAsync(1); store.answerConfirm(true); await done;
    expect(index().entries).toEqual([]);
    expect(files.has(store.libIconKey(e.id))).toBe(false);
  });
});
