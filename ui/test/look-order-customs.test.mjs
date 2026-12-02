// SPDX-License-Identifier: GPL-2.0-only
// GR III 2.10 / IIIx 1.60: Custom 1 / 2 as one row of the app's order (looks.ts GR3_CUSTOMS_KEY), what a build gets
// from it (the engine's 0x7e in lookLayout.order), and a saved "Custom 1 / 2 first" (up to 0.9.9) turned into that row.
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/engine', () => ({ engine: {}, EngineError: class extends Error {} }));
vi.mock('../src/host', () => ({ host: { available: false }, HostError: class extends Error {}, sha256Hex: async () => 'x', isAndroid: false, isMobile: false }));
vi.mock('../src/pixels', () => ({ ensureIconFont: vi.fn() }));
vi.mock('../src/preview', () => ({ decodePreview: vi.fn() }));

let looks, core;
beforeEach(async () => {
  vi.resetModules();
  core = await import('../src/store/core');
  looks = await import('../src/store/looks');
});

const LOOKS = ['g11', 'g12', 'g13', 'g14', 'g15', 'g16', 'g22', 'g17', 'g18', 'g19', 'g20', 'g21'];
const gr3 = (features, extra = {}) => ({
  ...core.state, model: 'GR3X_HDF', lang: 'en', filmCount: 2, lookOrder3: [], lookHidden3: [],
  info: { family: 'gr3x', version: '1.60', models: ['GR3X_HDF'], slots: [], capabilities: { build: true, presets: true, lookLayout: true }, features: { softFocus: 'adj', maxFilms: 20, ...features } },
  ...extra,
});

describe('Custom 1 / 2 in the GR III order', () => {
  it('is a row after the films where they can move, and not elsewhere', () => {
    expect(looks.lookKeys(gr3({ customsBeforeFilms: true }))).toEqual([...LOOKS, 'g64', 'g65', 'g126']);
    expect(looks.lookKeys(gr3({}))).toEqual([...LOOKS, 'g64', 'g65']);
    expect(looks.lookKeys(gr3({ customsBeforeFilms: true }, { filmCount: 0 }))).toEqual(LOOKS);
    expect(looks.KEEP_VISIBLE).toContain('g126');
    expect(looks.lookName('g126', gr3({ customsBeforeFilms: true }))).toBe('Custom 1 / 2');
  });
  it('builds nothing at the end, and 0x7e where it is moved', () => {
    const s = gr3({ customsBeforeFilms: true });
    expect(looks.lookLayoutSpec(s)).toBeUndefined();
    const moved = { ...s, lookOrder3: [...LOOKS.slice(0, 2), 'g126', ...LOOKS.slice(2), 'g64', 'g65'], lookHidden3: ['g13'] };
    expect(looks.lookLayoutSpec(moved)).toEqual({ order: [11, 12, 0x7e, 13, 14, 15, 16, 22, 17, 18, 19, 20, 21, 64, 65], hidden: [13] });
    // never hidden, even when a saved list says so
    expect(looks.lookHiddenNow({ ...moved, lookHidden3: ['g126', 'g13'] })).toEqual(['g13']);
    // without the feature (another firmware), the row is dropped from what is built
    expect(looks.lookLayoutSpec({ ...moved, info: gr3({}).info })).toEqual({ order: [11, 12, 13, 14, 15, 16, 22, 17, 18, 19, 20, 21, 64, 65], hidden: [13] });
  });
  it('keeps the row in a saved order', () => {
    expect(looks.gr3SavedKeys(['g11', 'g126', 'g64', 'g127', 'f11'])).toEqual(['g11', 'g126', 'g64']);
  });
  it('turns a saved Custom 1 / 2 first into the row before the first film', async () => {
    const { gr3OrderWithCustoms } = await import('../src/store/families');
    expect(gr3OrderWithCustoms({ customsFirst: true })).toEqual([...LOOKS, 'g126']);
    expect(gr3OrderWithCustoms({ customsFirst: true, lookOrder3: ['g64', ...LOOKS, 'g65'] })).toEqual(['g126', 'g64', ...LOOKS, 'g65']);
    expect(gr3OrderWithCustoms({ customsFirst: false, lookOrder3: ['g64', ...LOOKS] })).toEqual(['g64', ...LOOKS]);
    expect(gr3OrderWithCustoms({ customsFirst: true, lookOrder3: ['g11', 'g126', ...LOOKS.slice(1)] })).toEqual(['g11', 'g126', ...LOOKS.slice(1)]);
    // the films added after a saved order without them: the row stays before them
    const s = gr3({ customsBeforeFilms: true }, { lookOrder3: gr3OrderWithCustoms({ customsFirst: true }) });
    expect(looks.lookOrderNow(s)).toEqual([...LOOKS, 'g126', 'g64', 'g65']);
  });
});
