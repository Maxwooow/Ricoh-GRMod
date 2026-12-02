import { validateExtraSlotName } from '@grmod/core';
import type { PresetResult, SlotId } from '@grmod/core';
import { host } from '../host';
import { t } from '../i18n';
import { ask, isExtra, patchSlot, set, slotOf, state, toast } from './core';
import type { SlotKey, State } from './core';
import { familyOf, presetKey, scheduleSave } from './families';
import type { Family } from './families';
import { setActiveSlot } from './photo';
import { fitOptions, nameProblem, nextPresetRun, presetRuns, renderIcon, runPreset, setExtraName, setName } from './slots';

/**
 * The user's own preset library: looks kept outside the project, so a look imported once can go on
 * any compatible slot later. The library ships no presets of its own.
 *
 * @decision DEC-LIBRARY-001
 * @title The preset library lives in its own host store files, apart from both projects
 * @status accepted
 * @rationale A project holds the presets of one camera's slots, so a look imported once had to be
 *   imported again for the other camera, a new project or a reset. The library keeps looks across
 *   projects and camera switches. Files (store keys are lower case, at most 64 characters):
 *   `library.json` is the index `{ v: 1, entries: [{ id, name, kind, family, fileName, date, fit?, slotName?, icon? }] }`
 *   (written last, so an interrupted save leaves only orphan files, never an entry without data),
 *   `library-<id>` is the source file (XMP / CUBE text, UTF-8), `library-<id>-fit` the fitted result
 *   (PresetResult as JSON, typed arrays tagged so they come back exactly) and `library-<id>-icon` the
 *   slot icon picture as PNG bytes (never base64 in the index; written before the index too). `family`
 *   is the camera family ('gr4' | 'gr3', GR III and IIIx share one) and `fit` the key of the options
 *   that produced the stored result. `slotName` is the slot's own name when the look was saved (an
 *   added slot's typed name or the factory slot's name in the camera language) and `icon` says how the
 *   slot's icon looked: a text label (with its style) or a picture (`hasImage`, the bytes in
 *   `library-<id>-icon`). Both are optional: an entry written before them still loads and applies its
 *   preset without touching the target slot's name or icon.
 *   Compatibility. (1) An entry is offered to, and applied on, only a slot of its own family: GR IV
 *   and GR III / IIIx fit to different camera models, so a result from one is wrong on the other (the
 *   source file alone could be refitted, but the user saved a look for a camera, not a file; the
 *   library never crosses families). (2) Within the family the stored result is reused, with no
 *   fitting, only when `fit` equals the key the target would fit with now (family, kind and the
 *   options of fitOptions, so an added slot's hue sectors count). Otherwise the source is refitted
 *   with the current options through the normal runPreset path. A result that cannot be read back
 *   also falls back to a refit. The key starts with the app version, so a newer app (maybe with a
 *   better fit) refits once and keeps its own result in place of the old one. Saving under a name already in the library for that family replaces
 *   that entry.
 */
export interface LibraryIconMeta {
  mode: 'text' | 'image';
  style: 'film' | 'plain';
  text?: string;
  hasImage?: boolean;
}

export interface LibraryEntry {
  id: string;
  name: string;
  kind: 'xmp' | 'cube';
  family: Family;
  fileName: string;
  date: number;
  fit?: string;
  slotName?: string;
  icon?: LibraryIconMeta;
}

/** What `updateLibraryEntry` may change about an entry's icon: keep none, a text label, or a picture (new bytes or the one already stored). */
export type LibraryIconPatch =
  | { mode: 'none' }
  | { mode: 'text'; style: 'film' | 'plain'; text: string }
  | { mode: 'image'; style: 'film' | 'plain'; imageBytes?: Uint8Array; keepExistingImage?: boolean };

export interface LibraryEntryPatch {
  name?: string;
  slotName?: string | null;
  icon?: LibraryIconPatch;
}

export type UpdateLibraryResult = 'ok' | 'empty' | 'exists' | 'bad-slot-name' | 'missing-image' | 'missing' | 'failed';
export type LibrarySort = 'new' | 'name';
export type RenameResult = 'ok' | 'empty' | 'exists' | 'missing' | 'failed';
/** The search box shows only above this many entries, where scanning the list by eye stops being easy. */
export const LIBRARY_SEARCH_MIN = 5;

const LIBRARY_INDEX = 'library.json';
const libSrcKey = (id: string): string => 'library-' + id;
const libFitKey = (id: string): string => 'library-' + id + '-fit';
/** Where an entry's icon picture lives: PNG bytes, never in the index. */
export const libIconKey = (id: string): string => 'library-' + id + '-icon';

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function isPng(bytes: Uint8Array): boolean {
  if (bytes.length < PNG_SIG.length) return false;
  return PNG_SIG.every((v, i) => bytes[i] === v);
}
/** Base64 in pieces that are each a multiple of 3 bytes: no padding inside, no giant spread to overflow the stack. */
function encodeBase64(bytes: Uint8Array): string {
  let out = '';
  const step = 3 * 8192;
  for (let i = 0; i < bytes.length; i += step) {
    const part = bytes.subarray(i, i + step);
    for (let j = 0; j < part.length; j += 3) {
      const rest = part.length - j;
      const b1 = rest > 1 ? part[j + 1] : 0; const b2 = rest > 2 ? part[j + 2] : 0;
      const n = (part[j] << 16) | (b1 << 8) | b2;
      out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
      // the last group of the last piece carries the padding; a piece before it always ends on a full group
      if (rest > 1) out += B64[(n >> 6) & 63];
      if (rest > 2) out += B64[n & 63];
      if (rest < 3) out += rest === 1 ? '==' : '=';
    }
  }
  return out;
}
const B64_VALUES = (() => {
  const v = new Int16Array(128).fill(-1);
  for (let i = 0; i < B64.length; i++) v[B64.charCodeAt(i)] = i;
  return v;
})();
function decodeBase64(text: string): Uint8Array {
  const clean = text.replace(/[^A-Za-z0-9+/]/g, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0; let buf = 0; let bits = 0;
  for (let i = 0; i < clean.length; i++) {
    buf = (buf << 6) | B64_VALUES[clean.charCodeAt(i)]; bits += 6;
    if (bits >= 8) { bits -= 8; out[o++] = (buf >> bits) & 0xff; buf &= (1 << bits) - 1; }
  }
  return out.slice(0, o);
}
/** The PNG bytes of an image icon's data URL, or null when it is not a PNG data URL. */
export function pngBytesFromDataUrl(dataUrl: string): Uint8Array | null {
  if (typeof dataUrl !== 'string') return null;
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl.trim());
  if (!m) return null;
  try { const bytes = decodeBase64(m[1]); return isPng(bytes) ? bytes : null; } catch { return null; }
}
/** A PNG data URL for stored icon bytes, or null when they are not a PNG picture. */
export function dataUrlFromPngBytes(bytes: Uint8Array): string | null {
  if (!bytes || !isPng(bytes)) return null;
  return 'data:image/png;base64,' + encodeBase64(bytes);
}
/** An entry's stored icon picture; null when the file is missing, unreadable or not a PNG. */
export async function readLibraryIcon(entryId: string): Promise<Uint8Array | null> {
  if (!host.available) return null;
  const raw = await host.storeGet(libIconKey(entryId)).catch(() => null);
  return raw && isPng(raw) ? raw : null;
}
/** The icon fields an index may keep: known modes and styles, a trimmed text label of at most 8 characters, a picture only when it was flagged. */
function sanitizeIcon(v: unknown): LibraryIconMeta | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const icon = v as Partial<LibraryIconMeta>;
  if ((icon.mode !== 'text' && icon.mode !== 'image') || (icon.style !== 'film' && icon.style !== 'plain')) return undefined;
  if (icon.mode === 'text') return { mode: 'text', style: icon.style, ...(typeof icon.text === 'string' && icon.text.trim() ? { text: icon.text.trim().slice(0, 8) } : {}) };
  return icon.hasImage === true ? { mode: 'image', style: icon.style, hasImage: true } : undefined;
}

/**
 * The options a fit was made with, as a comparable string (undefined when nothing can be fitted: no preset support).
 * It starts with the app's version: a stored fit is only reused by the version that made it, so a later version
 * with a better fit refits the stored source once instead of reusing an older result.
 */
function fitKeyOf(id: SlotKey, kind: 'xmp' | 'cube'): string | undefined {
  if (!state.info?.capabilities.presets) return undefined;
  return [host.info?.version ?? '', familyOf(state.model), kind, JSON.stringify(fitOptions(id))].join('|');
}
const TYPED: Record<string, new (a: number[]) => ArrayLike<number>> = { Int16Array, Uint16Array, Float64Array, Float32Array, Uint8Array } as never;
/** A fit result as JSON; typed arrays are tagged `{ __ta, data }` so that reading it back gives the same arrays. */
function packFit(r: PresetResult): string {
  return JSON.stringify(r, (_k, v) => (ArrayBuffer.isView(v) ? { __ta: v.constructor.name, data: Array.from(v as unknown as ArrayLike<number>) } : v));
}
function unpackFit(text: string): PresetResult | undefined {
  try {
    const r = JSON.parse(text, (_k, v) => (v && typeof v === 'object' && typeof v.__ta === 'string' && TYPED[v.__ta] && Array.isArray(v.data) ? Reflect.construct(TYPED[v.__ta] as never, [v.data]) : v));
    return r && Array.isArray(r.curves) && r.matrixQ13 && r.params ? r as PresetResult : undefined;
  } catch { return undefined; }
}
let libraryLoad: Promise<void> | undefined;
/** Read the library index once (later calls share the first); a missing or damaged index is an empty library. */
export function loadLibrary(): Promise<void> {
  if (!host.available) return Promise.resolve();
  libraryLoad ??= (async () => {
    const raw = await host.storeGet(LIBRARY_INDEX).catch(() => null);
    let entries: LibraryEntry[] = [];
    try {
      const doc = raw ? JSON.parse(new TextDecoder().decode(raw)) : null;
      if (doc && doc.v === 1 && Array.isArray(doc.entries)) {
        entries = doc.entries.filter((e: Partial<LibraryEntry>) => e && typeof e.id === 'string' && /^[a-z0-9]{1,40}$/.test(e.id) && typeof e.name === 'string' && (e.kind === 'xmp' || e.kind === 'cube') && (e.family === 'gr4' || e.family === 'gr3')).map((e: LibraryEntry) => {
          const slotName = typeof e.slotName === 'string' && e.slotName.trim() ? e.slotName.trim() : undefined;
          const icon = sanitizeIcon(e.icon);
          return {
            id: e.id, name: e.name, kind: e.kind, family: e.family, fileName: String(e.fileName ?? e.name), date: Number(e.date) || 0,
            ...(typeof e.fit === 'string' ? { fit: e.fit } : {}),
            ...(slotName ? { slotName } : {}),
            ...(icon ? { icon } : {}),
          };
        });
      }
    } catch { /* damaged index: start empty rather than refuse to open */ }
    set({ library: entries });
  })();
  return libraryLoad;
}
/**
 * The entries a slot may use: those of the open camera family, newest first. It builds a new array, so
 * never call it inside a useStore selector (the snapshot would never settle: React error #185). Select
 * `library` and `model`, then derive with useMemo.
 */
export function libraryFor(s: Pick<State, 'library' | 'model'> = state): LibraryEntry[] {
  const fam = familyOf(s.model);
  return s.library.filter((e) => e.family === fam).sort((a, b) => b.date - a.date);
}
async function writeLibraryIndex(entries: LibraryEntry[]): Promise<boolean> {
  try { await host.storeSet(LIBRARY_INDEX, JSON.stringify({ v: 1, entries })); return true; } catch { return false; }
}
/** The name a slot's preset is saved under unless the user types one: the preset's title, else its file name without extension. */
export function defaultLibraryName(id: SlotKey): string {
  const p = slotOf(id)?.preset;
  return (p?.result?.title || p?.fileName.replace(/\.(xmp|cube)$/i, '') || '').trim();
}
export function openLibrary(slot: SlotKey, mode: 'save' | 'apply'): void { set({ libraryPicker: { slot, mode } }); void loadLibrary(); }
export function closeLibrary(): void { set({ libraryPicker: undefined }); }
/** Keep the fitted preset of a slot (with its source file, slot label and icon) in the library. False when there is nothing fitted to keep or it could not be written. */
export async function saveToLibrary(id: SlotKey, name: string = defaultLibraryName(id)): Promise<boolean> {
  const slot = slotOf(id);
  const p = slot?.preset;
  const key = p?.result ? fitKeyOf(id, p.kind) : undefined;
  const clean = name.trim().slice(0, 60);
  if (!host.available || !p?.result || !clean) return false;
  await loadLibrary();
  const fam = familyOf(state.model);
  // The slot's own label (an added slot's typed name, else the factory slot's name in the camera language);
  // the placeholder name of an unnamed added slot is not a label and is left out.
  const slotName = (isExtra(id) ? state.extras.find((x) => x.key === id)?.name ?? '' : state.slots[id as SlotId]?.names[state.lang] ?? '').trim();
  let icon: LibraryIconMeta | undefined;
  let iconBytes: Uint8Array | null = null;
  if (slot?.icon.mode === 'text') icon = { mode: 'text', style: slot.icon.style, ...(slot.icon.text.trim() ? { text: slot.icon.text.trim().slice(0, 8) } : {}) };
  else if (slot?.icon.mode === 'image' && slot.icon.image) {
    iconBytes = pngBytesFromDataUrl(slot.icon.image);
    if (iconBytes) icon = { mode: 'image', style: slot.icon.style, hasImage: true };
  }
  const old = state.library.find((e) => e.family === fam && e.name === clean);
  const entryId = old?.id ?? (Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
  const entry: LibraryEntry = {
    id: entryId, name: clean, kind: p.kind, family: fam, fileName: p.fileName, date: Date.now(),
    ...(key ? { fit: key } : {}), ...(slotName ? { slotName } : {}), ...(icon ? { icon } : {}),
  };
  try {
    // DEC-LIBRARY-001: the files first, the index last; the icon before the entry that names it.
    await host.storeSet(libSrcKey(entryId), p.text);
    await host.storeSet(libFitKey(entryId), packFit(p.result));
    if (iconBytes) await host.storeSet(libIconKey(entryId), iconBytes);
  } catch { toast(t('libSaveFailed'), 'error'); return false; }
  const entries = [...state.library.filter((e) => e.id !== entryId), entry];
  if (!(await writeLibraryIndex(entries))) { toast(t('libSaveFailed'), 'error'); return false; }
  set({ library: entries });
  // the replaced entry's picture is orphaned now; only after the index stopped naming it
  if (old?.icon?.hasImage && !icon?.hasImage) await host.storeDel(libIconKey(entryId)).catch(() => undefined);
  toast(t('libSaved', { name: clean }), 'ok');
  return true;
}
/** Put a library entry on a slot: its stored fit when the options match (no fitting), else a refit of the stored source. */
export async function applyFromLibrary(id: SlotKey, entryId: string): Promise<boolean> {
  const e = state.library.find((x) => x.id === entryId);
  if (!e || !host.available) return false;
  if (e.family !== familyOf(state.model)) { toast(t('libWrongFamily'), 'error'); return false; }
  const src = await host.storeGet(libSrcKey(e.id)).catch(() => null);
  if (!src) { toast(t('libMissing'), 'error'); return false; }
  const text = new TextDecoder().decode(src);
  setActiveSlot(id);
  await host.storeSet(presetKey(id), text).catch(() => undefined);
  const key = fitKeyOf(id, e.kind);
  const stored = key && e.fit === key ? await host.storeGet(libFitKey(e.id)).catch(() => null) : null;
  const result = stored ? unpackFit(new TextDecoder().decode(stored)) : undefined;
  if (result) {
    presetRuns.set(id, nextPresetRun()); // a conversion still running for this slot is now stale
    patchSlot(id, { preset: { fileName: e.fileName, kind: e.kind, text, busy: false, result } });
  } else {
    await runPreset(id, e.fileName, e.kind, text);
    // keep the new fit for the next time, when the slot's options are the ones the entry was saved for or it had none (an older app's)
    const fresh = slotOf(id)?.preset;
    if (key && fresh?.result && fresh.text === text && (!e.fit || e.fit.split('|').slice(1).join('|') === key.split('|').slice(1).join('|'))) {
      try {
        await host.storeSet(libFitKey(e.id), packFit(fresh.result));
        const entries = state.library.map((x) => (x.id === e.id ? { ...x, fit: key } : x));
        if (await writeLibraryIndex(entries)) set({ library: entries });
      } catch { /* the stored source is enough: the next apply refits again */ }
    }
  }
  // The look's slot label and icon come with it, but only when the entry has them: an older entry
  // leaves the target slot's own name and icon alone.
  if (e.slotName !== undefined) {
    if (isExtra(id)) {
      if (validateExtraSlotName(e.slotName) === null) setExtraName(id, e.slotName);
    } else {
      const info = state.info;
      const slotMeta = info?.slots.find((s) => s.id === id);
      if (info && slotMeta?.names?.[state.lang] && info.allowed?.[state.lang] && nameProblem(info, id as SlotId, state.lang, e.slotName) === null) setName(id as SlotId, state.lang, e.slotName);
    }
  }
  if (e.icon?.mode === 'text') {
    patchSlot(id, { icon: { mode: 'text', style: e.icon.style, text: e.icon.text ?? '', image: undefined } });
    void renderIcon(id);
  } else if (e.icon?.mode === 'image' && e.icon.hasImage) {
    // a missing or damaged picture leaves the slot's icon as it is; the preset still applies
    const raw = await host.storeGet(libIconKey(e.id)).catch(() => null);
    const dataUrl = raw ? dataUrlFromPngBytes(raw) : null;
    if (dataUrl) {
      patchSlot(id, { icon: { mode: 'image', style: e.icon.style, text: slotOf(id)?.icon.text ?? '', image: dataUrl } });
      void renderIcon(id);
    }
  }
  scheduleSave();
  closeLibrary();
  toast(t('libApplied', { name: e.name }), 'ok');
  return true;
}
/** Delete an entry (after asking): the index first, so a failure halfway leaves orphan files and no broken entry. */
export async function deleteLibraryEntry(entryId: string): Promise<void> {
  const e = state.library.find((x) => x.id === entryId);
  if (!e || !(await ask(t('libDeleteTitle'), [e.name], t('remove')))) return;
  const entries = state.library.filter((x) => x.id !== entryId);
  if (!(await writeLibraryIndex(entries))) { toast(t('libSaveFailed'), 'error'); return; }
  set({ library: entries });
  await host.storeDel(libSrcKey(entryId)).catch(() => undefined);
  await host.storeDel(libFitKey(entryId)).catch(() => undefined);
  await host.storeDel(libIconKey(entryId)).catch(() => undefined);
}

/**
 * Edit an entry's name, slot label or icon in one write of library.json. An image icon's bytes are
 * written before the index (and an old picture deleted only after it), as saving does: an interrupted
 * edit never leaves an entry whose icon file is missing. `e.date` stays, as for a rename; the UI keys
 * its thumbnail cache on what the icon says and on its own revision, not on the date.
 */
export async function updateLibraryEntry(entryId: string, patch: LibraryEntryPatch): Promise<UpdateLibraryResult> {
  const e = state.library.find((x) => x.id === entryId);
  if (!e) return 'missing';
  let name = e.name;
  if (patch.name !== undefined) {
    const clean = patch.name.trim().slice(0, 60);
    if (!clean) return 'empty';
    if (state.library.some((x) => x.id !== entryId && x.family === e.family && x.name === clean)) return 'exists';
    name = clean;
  }
  let slotName = e.slotName;
  if (patch.slotName !== undefined) {
    const clean = patch.slotName === null ? '' : patch.slotName.trim();
    if (clean && validateExtraSlotName(clean) !== null) return 'bad-slot-name';
    slotName = clean || undefined;
  }
  let icon = e.icon;
  let iconBytes: Uint8Array | null = null;
  let deleteOldIcon = false;
  if (patch.icon) {
    if (patch.icon.mode === 'none') {
      icon = undefined;
      deleteOldIcon = !!e.icon?.hasImage;
    } else if (patch.icon.mode === 'text') {
      icon = { mode: 'text', style: patch.icon.style, ...(patch.icon.text.trim() ? { text: patch.icon.text.trim().slice(0, 8) } : {}) };
      deleteOldIcon = !!e.icon?.hasImage;
    } else {
      const bytes = patch.icon.imageBytes;
      if (bytes && isPng(bytes)) {
        iconBytes = bytes;
        icon = { mode: 'image', style: patch.icon.style, hasImage: true };
      } else if (patch.icon.keepExistingImage && e.icon?.hasImage) {
        icon = { mode: 'image', style: patch.icon.style, hasImage: true };
      } else return 'missing-image';
    }
  }
  if (iconBytes) {
    try { await host.storeSet(libIconKey(entryId), iconBytes); }
    catch { toast(t('libSaveFailed'), 'error'); return 'failed'; }
  }
  const entry: LibraryEntry = { ...e, name };
  if (slotName) entry.slotName = slotName; else delete entry.slotName;
  if (icon) entry.icon = icon; else delete entry.icon;
  const entries = state.library.map((x) => (x.id === entryId ? entry : x));
  if (!(await writeLibraryIndex(entries))) { toast(t('libSaveFailed'), 'error'); return 'failed'; }
  set({ library: entries });
  if (deleteOldIcon) await host.storeDel(libIconKey(entryId)).catch(() => undefined);
  return 'ok';
}

/**
 * @decision DEC-LIBRARY-002
 * @title Renaming only edits the index; search and sort are pure views over the entries
 * @status accepted
 * @rationale An entry's files are keyed by its id (DEC-LIBRARY-001), so renaming rewrites only
 *   library.json (one write: nothing can be left half done) and keeps the id, date and files. Names
 *   stay unique per family, as saving enforces (same trimmed, 60-character, exact comparison): a
 *   clash is refused with 'exists' and nothing is written. Search matches the name or the file name,
 *   case-insensitive, on the trimmed query; sort is newest first (the default, so a fresh save is at
 *   the top) or by name (locale-aware, case-insensitive). Both are functions of the list so the
 *   dialog holds only the query and the sort choice, and they are tested without the dialog.
 */
/** Rename an entry. 'empty' for a blank name, 'exists' when another entry of its family has it, 'missing' for an unknown id, 'failed' when the index could not be written. */
export async function renameLibraryEntry(entryId: string, name: string): Promise<RenameResult> {
  const clean = name.trim().slice(0, 60);
  const e = state.library.find((x) => x.id === entryId);
  if (!e) return 'missing';
  if (!clean) return 'empty';
  if (clean === e.name) return 'ok';
  if (state.library.some((x) => x.id !== entryId && x.family === e.family && x.name === clean)) return 'exists';
  const entries = state.library.map((x) => (x.id === entryId ? { ...x, name: clean } : x));
  if (!(await writeLibraryIndex(entries))) { toast(t('libSaveFailed'), 'error'); return 'failed'; }
  set({ library: entries });
  return 'ok';
}
/** The entries whose name, file name or slot label contains the query (case-insensitive); all of them for a blank query. */
export function searchLibrary(entries: readonly LibraryEntry[], query: string): LibraryEntry[] {
  const q = query.trim().toLowerCase();
  return q ? entries.filter((e) => e.name.toLowerCase().includes(q) || e.fileName.toLowerCase().includes(q) || (e.slotName?.toLowerCase().includes(q) ?? false)) : entries.slice();
}
/** Newest first (ties keep their order), or by name. */
export function sortLibrary(entries: readonly LibraryEntry[], by: LibrarySort): LibraryEntry[] {
  const out = entries.slice();
  return by === 'name' ? out.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || b.date - a.date) : out.sort((a, b) => b.date - a.date);
}
