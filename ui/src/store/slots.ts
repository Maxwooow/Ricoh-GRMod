import type { FirmwareInfo, LangCode, SlotId } from '@grmod/core';
import type { PresetResult } from '@grmod/core';
import { engine, EngineError } from '../engine';
import { host, isMobile, sha256Hex } from '../host';
import { t } from '../i18n';
import type { Key } from '../i18n';
import { ensureIconFont, imageIcon, loadBitmap, textIcon } from '../pixels';
import { HalationState, IconState, SlotKey, State, availableSlots, halationAllOffered, fail, isExtra, isGr3, maxExtraSlots, patchSlot, set, setSlot, slotOf, state, toast } from './core';
import { presetKey, scheduleSave } from './families';
import { normalizeLookOrder } from './looks';
import { setActiveSlot } from './photo';
import { recordDeleted } from './undo';

// ------------------------------------------------------------------ presets
const PRESET_ERRORS: Record<string, Key> = {
  'not-xmp': 'errNotXmp', 'no-table': 'errNoTable', 'look-profile-missing': 'errLookMissing', 'unsupported-table': 'errUnsupportedTable', 'bad-table': 'errUnsupportedTable',
  'not-cube': 'errNotXmp', 'bad-cube': 'errBadCube', 'gr3x-cube-only': 'gr3xCubeOnly',
};
/** The newest conversion of each slot: an older one that finishes later is dropped. */
export const presetRuns = new Map<SlotKey, number>();
let presetRun = 0;
/** A new conversion run number (the preset library makes a running conversion stale with it). */
export function nextPresetRun(): number { return ++presetRun; }
/**
 * The fitting options a slot's conversion runs with: GR IV added slots also try hue sectors (the
 * conversion keeps them only when they come out closer), and a GR IV .cube imported with the photo fit
 * (`photoFit`, PR #42) also fits with real picture colours. Shared by runPreset and the preset library's
 * compatibility check, so the two cannot disagree.
 */
export function fitOptions(id: SlotKey, photoFit = false): { hue?: boolean; photoFit?: boolean } {
  const gr4 = state.info?.family !== 'gr3x';
  return { ...(isExtra(id) && gr4 ? { hue: true } : {}), ...(photoFit && state.info?.family === 'gr4' ? { photoFit: true } : {}) };
}
/**
 * Whether a preset imported now gets the photo fit: every GR IV .cube in the desktop program (no switch: the
 * photo fit keeps the default fit whenever it does not come out closer, so it is simply the best of them); in
 * the phone app only with the switch on (`state.photoFit`, off by default: a fit takes several times as long).
 */
export function photoFitWanted(kind: 'xmp' | 'cube', s: State = state): boolean {
  return kind === 'cube' && s.info?.family === 'gr4' && (!isMobile || s.photoFit);
}
/** Phone app, GR IV: the photo fit for .cube presets imported from now on (those already imported keep how they were fitted). */
export function setPhotoFit(photoFit: boolean): void {
  set({ photoFit }); scheduleSave();
}

const TYPED: Record<string, new (a: number[]) => ArrayLike<number>> = { Int16Array, Uint16Array, Float64Array, Float32Array, Uint8Array } as never;
/** A fit result as JSON; typed arrays are tagged `{ __ta, data }` so that reading it back gives the same arrays. */
export function packFit(r: PresetResult): string {
  return JSON.stringify(r, (_k, v) => (ArrayBuffer.isView(v) ? { __ta: v.constructor.name, data: Array.from(v as unknown as ArrayLike<number>) } : v));
}
export function unpackFit(text: string): PresetResult | undefined {
  try {
    const r = JSON.parse(text, (_k, v) => (v && typeof v === 'object' && typeof v.__ta === 'string' && TYPED[v.__ta] && Array.isArray(v.data) ? Reflect.construct(TYPED[v.__ta] as never, [v.data]) : v));
    return r && Array.isArray(r.curves) && r.matrixQ13 && r.params ? r as PresetResult : undefined;
  } catch { return undefined; }
}
/** Bumped when the photo fit changes, so that kept results of an older fit are not used. */
const PHOTO_FIT_VERSION = 1;
/**
 * A photo fit takes several times as long as the default one (several fits), so its result is kept in the
 * host store under the LUT, the options and the firmware (`fit-` and 60 hex digits: store keys are at most
 * 64 characters) and reused when the project is opened again. Null without a store.
 */
async function photoFitKey(text: string, kind: 'xmp' | 'cube', options: object): Promise<string | null> {
  if (!host.available || !state.info) return null;
  try { return 'fit-' + (await sha256Hex(new TextEncoder().encode(JSON.stringify([PHOTO_FIT_VERSION, state.info.sha256, kind, options, text])))).slice(0, 60); } catch { return null; }
}
/** `photoFit`: fit a .cube with the photo fit (how the preset was imported; GR IV only). */
export async function runPreset(id: SlotKey, fileName: string, kind: 'xmp' | 'cube', text: string, photoFit = false): Promise<void> {
  const pf = photoFit && kind === 'cube';
  const flag = pf ? { photoFit: true } : {};
  patchSlot(id, { preset: { fileName, kind, text, busy: !!state.info?.capabilities.presets, ...flag } });
  if (!state.info?.capabilities.presets) return;
  const run = ++presetRun;
  presetRuns.set(id, run);
  try {
    const options = fitOptions(id, pf);
    const key = options.photoFit ? await photoFitKey(text, kind, options) : null;
    const kept = key ? await host.storeGet(key).then((b) => (b ? unpackFit(new TextDecoder().decode(b)) : undefined), () => undefined) : undefined;
    const result = kept ?? await engine.convert(kind, text, options);
    if (key && !kept) void host.storeSet(key, packFit(result)).catch(() => undefined);
    if (presetRuns.get(id) !== run || slotOf(id)?.preset?.text !== text) return; // replaced, removed or converted again meanwhile
    patchSlot(id, { preset: { fileName, kind, text, busy: false, result, ...flag } });
  } catch (e) {
    if (presetRuns.get(id) !== run || slotOf(id)?.preset?.text !== text) return;
    const code = e instanceof EngineError ? e.code : '';
    patchSlot(id, { preset: { fileName, kind, text, busy: false, error: PRESET_ERRORS[code] ? t(PRESET_ERRORS[code]) : t('errNotXmp'), ...flag } });
  }
}
/** Text of a preset file whatever its encoding: UTF-8, UTF-16 (with or without BOM) or GB18030. */
export function decodeText(buf: Uint8Array): string {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf.subarray(2));
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf.subarray(2));
  const n = Math.min(buf.length, 4096);
  let zeros = 0;
  for (let i = 0; i < n; i++) if (buf[i] === 0) zeros++;
  if (n > 8 && zeros > n / 4) return new TextDecoder(buf[1] === 0 ? 'utf-16le' : 'utf-16be').decode(buf);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { /* not UTF-8 */ }
  try { return new TextDecoder('gb18030').decode(buf); } catch { return new TextDecoder('utf-8').decode(buf); }
}
export async function loadPresetFile(id: SlotKey, file: File): Promise<void> {
  if (file.size > 120_000_000) { toast(t('errTooBig'), 'error'); return; }
  const text = decodeText(new Uint8Array(await file.arrayBuffer()));
  const lower = file.name.toLowerCase();
  const kind: 'xmp' | 'cube' = lower.endsWith('.cube') ? 'cube' : lower.endsWith('.xmp') ? 'xmp' : /LUT_(3D|1D)_SIZE/i.test(text) ? 'cube' : 'xmp';
  setActiveSlot(id);
  if (host.available) await host.storeSet(presetKey(id), text).catch(() => undefined);
  await runPreset(id, file.name, kind, text, photoFitWanted(kind));
  scheduleSave();
}
export function removePreset(id: SlotKey): void {
  patchSlot(id, { preset: undefined });
  if (host.available) void host.storeDel(presetKey(id)).catch(() => undefined);
  scheduleSave();
}

// ------------------------------------------------------------------ added slots
/** Every slot key: the two Cinema slots, then the added ones. */
/** The slots of the open firmware (GR IV: Cinema Yellow / Green and the added slots; GR IIIx: its nine films). */
export function allSlotKeys(s: State = state): SlotKey[] {
  const gr3x = s.info ? s.info.family === 'gr3x' : isGr3(s.model);
  return [...availableSlots(s), ...(gr3x ? [] : s.extras.map((x) => x.key))];
}

// ------------------------------------------------------------------ halation of an added slot
/** A halation read from a saved project (older ones also kept the settings, now fixed), or null. */
export function validHalation(v: unknown): HalationState | null {
  if (!v || typeof v !== 'object') return null;
  const h = v as Partial<HalationState>;
  return { on: h.on === true, preview: h.preview === 1 || h.preview === 2 || h.preview === 3 ? h.preview : 0, ...(h.colour === 'white' ? { colour: 'white' as const } : {}) };
}
/** A slot's halation: every added slot has it (the camera switches it); a Cinema slot when it is switched on (with a preset). With halation for every look: the one switch and the preview's level and colour. */
export function halationOf(k: SlotKey, s: State = state): HalationState {
  if (halationAllOffered(s)) return { on: s.halationAll, preview: s.haloPreview, colour: s.haloColour };
  // GR III / IIIx: every film has it, as GR IV's added slots.
  if (s.info?.family === 'gr3x' && !isExtra(k)) return { ...(s.slots[k as SlotId]?.halation ?? { preview: 0 }), on: true };
  if (isExtra(k)) return { ...(s.extras.find((x) => x.key === k)?.halation ?? { preview: 0 }), on: true };
  return s.slots[k as SlotId]?.halation ?? { on: false, preview: 0 };
}
/** Halation for every look: the switch, and the level and colour the preview shows. */
export function setHalationAll(patch: Partial<Pick<State, 'halationAll' | 'haloPreview' | 'haloColour'>>): void {
  set(patch); scheduleSave();
}
/** Change a slot's halation (on / off for a Cinema slot, strength, the level the preview shows). */
export function setHalation(key: SlotKey, patch: Partial<HalationState>): void {
  const next = { ...halationOf(key), ...patch };
  if (isExtra(key)) set((s) => ({ extras: s.extras.map((x) => (x.key === key ? { ...x, halation: next } : x)) }));
  else setSlot(key as SlotId, { halation: next });
  scheduleSave();
}
export function addExtraSlot(): void {
  const max = maxExtraSlots();
  if (state.extras.length >= max) { toast(t('extraMax', { n: max }), 'info'); return; }
  const key = 'x-' + Math.random().toString(36).slice(2, 10);
  const n = state.extras.length + 1;
  set((s) => ({ extras: [...s.extras, { key, name: '', icon: { mode: 'text', text: `GR${n}`, style: 'film' } }], lookOrder: [...normalizeLookOrder(s.lookOrder, s.extras), key] }));
  void renderIcon(key);
  scheduleSave();
}
/** Take an added slot away; with `undoable` (the default) the toast's Undo brings it back. Setting the count lower removes without it. */
export function removeExtraSlot(key: string, undoable = true): void {
  const was = state, index = was.extras.findIndex((x) => x.key === key), item = was.extras[index];
  const orderAt = normalizeLookOrder(was.lookOrder, was.extras).indexOf(key), hidden = was.lookHidden.includes(key), active = was.activeSlot === key;
  set((s) => ({ extras: s.extras.filter((x) => x.key !== key), activeSlot: s.activeSlot === key ? 'CY' : s.activeSlot, lookOrder: normalizeLookOrder(s.lookOrder, s.extras.filter((x) => x.key !== key)), lookHidden: s.lookHidden.filter((k) => k !== key) }));
  const file = presetKey(key); // fixed now: the delete may run after a switch to the other family, whose files are named differently
  const del = (): void => { if (host.available) void host.storeDel(file).catch(() => undefined); };
  scheduleSave();
  if (!undoable || !item) { del(); return; }
  recordDeleted(t('undoExtra'), () => {
    if (state.extras.length >= maxExtraSlots()) return false;
    set((s) => {
      const extras = s.extras.slice(); extras.splice(Math.min(index, extras.length), 0, item);
      const order = normalizeLookOrder(s.lookOrder, extras).filter((k) => k !== key); order.splice(orderAt < 0 ? order.length : Math.min(orderAt, order.length), 0, key);
      return { extras, lookOrder: order, lookHidden: hidden ? [...s.lookHidden, key] : s.lookHidden, ...(active ? { activeSlot: key } : {}) };
    });
    return true;
  }, del);
}
/** Set how many slots are added: the last ones are taken away, new empty ones appended. */
export function setExtraCount(n: number): void {
  const want = Math.max(0, Math.min(maxExtraSlots(), Math.round(n)));
  while (state.extras.length < want) addExtraSlot();
  while (state.extras.length > want) removeExtraSlot(state.extras[state.extras.length - 1].key, false);
}
export function setExtraName(key: string, name: string): void {
  set((s) => ({ extras: s.extras.map((x) => (x.key === key ? { ...x, name } : x)) }));
  scheduleSave();
}

// ------------------------------------------------------------------ names
export function nameProblem(info: FirmwareInfo, id: SlotId, lang: LangCode, text: string): string | null {
  if (!text) return null;
  const slot = info.slots.find((s) => s.id === id);
  if (!slot) return null;
  const cap = slot.names[lang].capacity;
  if (text.length > cap) return t('nameTooLong', { n: cap });
  const allowed = info.allowed[lang];
  const bad: string[] = [];
  for (const ch of text) if (ch.length !== 1 || !allowed.includes(ch)) { if (!bad.includes(ch)) bad.push(ch); }
  if (/^\s|\s$/.test(text) && !bad.includes('␣')) bad.push('␣');
  return bad.length ? t('nameBadChar', { c: bad.join(' ') }) : null;
}
export function setName(id: SlotId, lang: LangCode, text: string): void {
  setSlot(id, (s) => ({ names: { ...s.names, [lang]: text } }));
  scheduleSave();
}

// ------------------------------------------------------------------ icons
const iconBitmaps = new Map<string, ImageBitmap>();
async function bitmapOf(dataUrl: string): Promise<ImageBitmap> {
  let b = iconBitmaps.get(dataUrl);
  if (!b) { b = await createImageBitmap(await (await fetch(dataUrl)).blob()); iconBitmaps.set(dataUrl, b); }
  return b;
}
export async function renderIcon(id: SlotKey): Promise<void> {
  const info = state.info; const ic = slotOf(id)?.icon;
  if (!ic) return;
  if (!info?.capabilities.presets || ic.mode === 'keep') { if (ic.pixels) patchSlot(id, (s) => ({ icon: { ...s.icon, pixels: undefined } })); return; }
  const tile = info.tiles[ic.style]; const area = info.contentArea[ic.style];
  let pixels: Uint8Array | undefined;
  if (ic.mode === 'text') { await ensureIconFont(); pixels = ic.text.trim() ? textIcon(tile, ic.text, area) : undefined; }
  else if (ic.image) { const b = await bitmapOf(ic.image); pixels = imageIcon(tile, b, b.width, b.height, area); }
  const cur = slotOf(id)?.icon;
  if (cur && cur.mode === ic.mode && cur.text === ic.text && cur.style === ic.style && cur.image === ic.image) patchSlot(id, { icon: { ...cur, pixels } });
}
export function setIcon(id: SlotKey, patch: Partial<IconState>): void {
  patchSlot(id, (s) => ({ icon: { ...s.icon, ...patch } }));
  void renderIcon(id);
  scheduleSave();
}
export async function loadIconImage(id: SlotKey, file: File): Promise<void> {
  try {
    const bmp = await loadBitmap(file);
    const scale = Math.min(1, 240 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(bmp.width * scale)); c.height = Math.max(1, Math.round(bmp.height * scale));
    const g = c.getContext('2d')!; g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, c.width, c.height);
    setIcon(id, { mode: 'image', image: c.toDataURL('image/png') });
  } catch (e) { fail(e); }
}
