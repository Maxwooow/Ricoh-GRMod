// SPDX-License-Identifier: GPL-2.0-only
// The preset library in the interface: two buttons on a slot's preset row and one dialog.
// The logic (files, compatibility, reuse of a stored fit) is in store/library.ts.
import { useEffect, useMemo, useState } from 'react';
import { validateExtraSlotName } from '@grmod/core';
import { FileButton, Ico, IconCanvas, Segmented } from './components';
import { t } from './i18n';
import { host } from './host';
import { ensureIconFont, imageIcon, loadBitmap, normalizeIconImage, textIcon } from './pixels';
import {
  applyFromLibrary, closeLibrary, defaultLibraryName, deleteLibraryEntry, LIBRARY_SEARCH_MIN, libraryFor, loadLibrary, openLibrary, readLibraryIcon, saveToLibrary, searchLibrary, slotOf, sortLibrary, updateLibraryEntry, useStore,
} from './store';
import type { LibraryEntry, LibraryIconMeta, LibraryIconPatch, LibrarySort, SlotKey } from './store';

/** "Save to library" (when the slot has a fitted preset) and "Apply from library" under a slot's preset. Both need the host: the library is its files. */
/** The library's two buttons for a slot's preset row (inside its row of small buttons). */
export function LibraryButtons({ k }: { k: SlotKey }) {
  const ready = useStore((s) => !!slotOf(k, s)?.preset?.result);
  useEffect(() => { void loadLibrary(); }, []);
  if (!host.available) return null;
  return (
    <>
      {ready && <button className="btn small" onClick={() => openLibrary(k, 'save')}>{t('libSave')}</button>}
      <button className="btn small" onClick={() => openLibrary(k, 'apply')}>{t('libApply')}</button>
    </>
  );
}

/** Rendered thumbnails, by entry id, icon description, date and the dialog's own revision for an edited entry. */
const LIB_THUMB_CACHE = new Map<string, Uint8Array>();
function clearThumbCache(entryId?: string): void {
  if (!entryId) { LIB_THUMB_CACHE.clear(); return; }
  const needle = `|${entryId}|`;
  for (const k of LIB_THUMB_CACHE.keys()) if (k.includes(needle)) LIB_THUMB_CACHE.delete(k);
}

/**
 * A library icon as the camera shows it (40x40), worked out lazily from the firmware's tiles and content
 * area: text through the icon font, a picture from the entry's stored PNG. A missing or corrupt picture
 * leaves the placeholder; closing the list cancels the work.
 */
function LibraryIcon({ entry, icon, rev, imageBytes, cache = true }: { entry: LibraryEntry; icon: LibraryIconMeta; rev: number; imageBytes?: Uint8Array; cache?: boolean }) {
  const info = useStore((s) => s.info);
  const [pixels, setPixels] = useState<Uint8Array | undefined>();
  const { mode, style, text, hasImage } = icon;
  // The firmware's tiles are part of the picture: a version or camera change makes a new thumbnail.
  const tilesKey = info ? `${info.family}:${info.version}:${info.filename}` : '';
  const key = !cache || imageBytes ? '' : `${tilesKey}|${entry.id}|${mode}|${style}|${text ?? ''}|${hasImage ? 1 : 0}|${entry.date}|${rev}`;
  useEffect(() => {
    let live = true;
    const cached = key ? LIB_THUMB_CACHE.get(key) : undefined;
    setPixels(cached);
    if (cached || !info) return () => { live = false; };
    const tile = info.tiles[style]; const area = info.contentArea[style];
    void (async () => {
      try {
        let px: Uint8Array | undefined;
        if (mode === 'text') {
          if (text?.trim()) { await ensureIconFont(); px = textIcon(tile, text, area); }
        } else if (hasImage || imageBytes) {
          const bytes = imageBytes ?? await readLibraryIcon(entry.id);
          if (!bytes) return;
          const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
          const bmp = await loadBitmap(new Blob([buf], { type: 'image/png' }));
          try { px = imageIcon(tile, bmp, bmp.width, bmp.height, area); } finally { bmp.close?.(); }
        }
        if (!live || !px) return;
        if (key) LIB_THUMB_CACHE.set(key, px);
        setPixels(px);
      } catch { /* a picture this browser cannot decode: the placeholder stays */ }
    })();
    return () => { live = false; };
  }, [key, info, mode, style, text, hasImage, entry.id, imageBytes]);
  return pixels ? <IconCanvas pixels={pixels} scale={1} /> : <span className="lib-thumb" aria-hidden />;
}

type EditIconMode = 'none' | 'text' | 'image';
interface EditState {
  id: string;
  name: string;
  slotName: string;
  mode: EditIconMode;
  style: 'film' | 'plain';
  text: string;
  imageBytes?: Uint8Array;
  keepImage: boolean;
}
/** The icon the edit form previews, before it is saved. */
const draftIcon = (s: EditState): LibraryIconMeta => ({
  mode: s.mode === 'image' ? 'image' : 'text', style: s.style,
  ...(s.mode === 'text' && s.text.trim() ? { text: s.text.trim().slice(0, 8) } : {}),
  ...(s.mode === 'image' && (s.keepImage || !!s.imageBytes) ? { hasImage: true } : {}),
});

/** The dialog behind both buttons: a name field in save mode, in apply mode the entries of this camera family, with search and sort from LIBRARY_SEARCH_MIN entries, an edit and a delete each. */
export function LibraryDialog() {
  const picker = useStore((s) => s.libraryPicker);
  // Stable fields only: libraryFor filters and sorts into a fresh array, which as a selector never settles (React error #185).
  const library = useStore((s) => s.library); const model = useStore((s) => s.model);
  const info = useStore((s) => s.info);
  const entries = useMemo(() => libraryFor({ library, model }), [library, model]);
  const [name, setName] = useState('');
  // Search text, sort choice, the entry being edited and the revision of every entry edited here (thumbnail cache busting)
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<LibrarySort>('new');
  const [edit, setEdit] = useState<EditState | null>(null);
  const [rev, setRev] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!picker) return;
    setName(defaultLibraryName(picker.slot));
    setQuery(''); setEdit(null);
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') closeLibrary(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [picker]);
  const shown = useMemo(() => sortLibrary(searchLibrary(entries, query), sort), [entries, query, sort]);
  // The edit form's own checks, shown before anything is written (the store repeats them).
  const slotProblem = edit && edit.slotName.trim() ? validateExtraSlotName(edit.slotName.trim()) : null;
  const nameDup = !!edit && entries.some((x) => x.id !== edit.id && x.name === edit.name.trim().slice(0, 60));
  const imageMissing = !!edit && edit.mode === 'image' && !edit.keepImage && !edit.imageBytes;
  const canSave = !!edit && !!edit.name.trim() && !nameDup && !slotProblem && !imageMissing;
  const startEdit = (e: LibraryEntry): void => setEdit({
    id: e.id, name: e.name, slotName: e.slotName ?? '', mode: e.icon?.mode ?? 'none', style: e.icon?.style ?? 'film',
    text: e.icon?.text ?? '', keepImage: !!e.icon?.hasImage,
  });
  const chooseIcon = (id: string, file: File | undefined): void => {
    if (!file) return;
    void normalizeIconImage(file).then(({ bytes }) => {
      setEdit((cur) => (cur && cur.id === id ? { ...cur, mode: 'image', imageBytes: bytes, keepImage: false } : cur));
    }).catch(() => undefined); // not a picture: the form stays as it was
  };
  const saveEdit = (): void => {
    if (!edit || !canSave) return;
    const icon: LibraryIconPatch = edit.mode === 'none' ? { mode: 'none' }
      : edit.mode === 'text' ? { mode: 'text', style: edit.style, text: edit.text }
        : { mode: 'image', style: edit.style, imageBytes: edit.imageBytes, keepExistingImage: edit.keepImage };
    const id = edit.id;
    void updateLibraryEntry(id, { name: edit.name, slotName: edit.slotName.trim() || null, icon }).then((r) => {
      if (r === 'ok') { clearThumbCache(id); setEdit(null); setRev((m) => ({ ...m, [id]: (m[id] ?? 0) + 1 })); }
      else if (r === 'missing') setEdit(null);
      // 'failed' already shows the store's error toast; the form keeps what was typed
    });
  };
  if (!picker) return null;
  const save = picker.mode === 'save';
  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) closeLibrary(); }}>
      <div className="dialog lib-dialog" role="dialog" aria-modal="true" aria-label={save ? t('libTitleSave') : t('libTitleApply')}>
        <h3>{save ? t('libTitleSave') : t('libTitleApply')}</h3>
        {save ? (
          <form className="lib-save" onSubmit={(e) => { e.preventDefault(); void saveToLibrary(picker.slot, name).then((ok) => { if (ok) { clearThumbCache(); closeLibrary(); } }); }}>
            <label className="small muted" htmlFor="lib-name">{t('libName')}</label>
            <input id="lib-name" className="input" value={name} maxLength={60} autoFocus spellCheck={false} onChange={(e) => setName(e.target.value)} />
            <div className="dialog-actions">
              <button type="button" className="btn" onClick={closeLibrary}>{t('cancel')}</button>
              <button type="submit" className="btn primary" disabled={!name.trim()}>{t('libSaveBtn')}</button>
            </div>
          </form>
        ) : (
          <>
            {entries.length === 0 && <p className="small muted">{t('libEmpty')}</p>}
            {entries.length > LIBRARY_SEARCH_MIN && (
              <div className="lib-tools">
                <input className="input" type="search" value={query} placeholder={t('libSearch')} aria-label={t('libSearch')} spellCheck={false} onChange={(e) => setQuery(e.target.value)} />
                <Segmented value={sort} onChange={setSort} options={[{ value: 'new', label: t('libSortNew') }, { value: 'name', label: t('libSortName') }]} />
              </div>
            )}
            {entries.length > 0 && shown.length === 0 && <p className="small muted">{t('libNoMatch')}</p>}
            <ul className="lib-list">
              {shown.map((e) => (
                <li key={e.id}>
                  {edit?.id === e.id ? (
                    <div className="lib-edit" role="group" aria-label={t('libEdit')}
                      onKeyDown={(ev) => {
                        if (ev.key === 'Escape') { ev.stopPropagation(); setEdit(null); }
                        // Enter in a field saves; inside a button it keeps its own meaning (the picture picker)
                        else if (ev.key === 'Enter' && (ev.target as HTMLElement).tagName === 'INPUT') { ev.preventDefault(); saveEdit(); }
                      }}>
                      <div className="lib-edit-row">
                        <label className="lib-edit-label" htmlFor={`lib-edit-name-${e.id}`}>{t('libName')}</label>
                        <input id={`lib-edit-name-${e.id}`} className={`input ${nameDup || !edit.name.trim() ? 'bad' : ''}`} value={edit.name} maxLength={60} autoFocus spellCheck={false} aria-label={t('libName')}
                          onChange={(ev) => setEdit({ ...edit, name: ev.target.value })} />
                      </div>
                      {(nameDup || !edit.name.trim()) && <div className="lib-edit-error small">{nameDup ? t('libRenameExists') : t('libNameEmpty')}</div>}
                      <div className="lib-edit-row">
                        <label className="lib-edit-label" htmlFor={`lib-edit-slot-${e.id}`}>{t('libSlotName')}</label>
                        <input id={`lib-edit-slot-${e.id}`} className={`input ${slotProblem ? 'bad' : ''}`} value={edit.slotName} maxLength={12} spellCheck={false} aria-label={t('libSlotName')}
                          onChange={(ev) => setEdit({ ...edit, slotName: ev.target.value })} />
                        {edit.slotName && <button type="button" className="btn ghost icon-only" title={t('remove')} aria-label={t('remove')} onClick={() => setEdit({ ...edit, slotName: '' })}>{Ico.x}</button>}
                      </div>
                      <div className="lib-edit-hint small muted">{t('libSlotNameHint')}</div>
                      {slotProblem && <div className="lib-edit-error small">{t(slotProblem === 'too-long' ? 'extraNameLong' : 'extraNameBad')}</div>}
                      <div className="lib-edit-row">
                        <span className="lib-edit-label">{t('icon')}</span>
                        <div className="lib-edit-icon">
                          <Segmented value={edit.mode} onChange={(mode) => setEdit({ ...edit, mode })}
                            options={[{ value: 'none', label: t('libIconNone') }, { value: 'text', label: t('iconText') }, { value: 'image', label: t('iconImage') }]} />
                          {edit.mode !== 'none' && <Segmented value={edit.style} onChange={(style) => setEdit({ ...edit, style })} options={[{ value: 'film', label: t('styleFilm') }, { value: 'plain', label: t('stylePlain') }]} />}
                        </div>
                      </div>
                      {edit.mode === 'text' && (
                        <div className="lib-edit-row">
                          <span className="lib-edit-label" />
                          <input className="input short" value={edit.text} maxLength={8} spellCheck={false} placeholder="400" aria-label={t('iconText')} onChange={(ev) => setEdit({ ...edit, text: ev.target.value })} />
                        </div>
                      )}
                      {edit.mode === 'image' && (
                        <div className="lib-edit-row">
                          <span className="lib-edit-label" />
                          <div className="lib-edit-icon">
                            <FileButton className="btn small" accept="image/*" onFiles={(f) => chooseIcon(e.id, f[0])}>{t('chooseImage')}</FileButton>
                            {(edit.imageBytes || edit.keepImage) && <button type="button" className="btn ghost small" onClick={() => setEdit({ ...edit, imageBytes: undefined, keepImage: false })}>{t('libClearIcon')}</button>}
                          </div>
                        </div>
                      )}
                      {imageMissing && <div className="lib-edit-error small">{t('libIconNeedImage')}</div>}
                      {edit.mode !== 'none' && info && (
                        <div className="lib-edit-row">
                          <span className="lib-edit-label">{t('preview')}</span>
                          <LibraryIcon entry={e} icon={draftIcon(edit)} rev={(rev[e.id] ?? 0) + 1} imageBytes={edit.imageBytes} cache={false} />
                        </div>
                      )}
                      <div className="lib-edit-foot">
                        <button type="button" className="btn small" onClick={() => setEdit(null)}>{t('cancel')}</button>
                        <button type="button" className="btn small primary" disabled={!canSave} onClick={saveEdit}>{t('libSaveBtn')}</button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <button className="lib-pick" onClick={() => { void applyFromLibrary(picker.slot, e.id); }}>
                        {e.icon && <LibraryIcon entry={e} icon={e.icon} rev={rev[e.id] ?? 0} />}
                        <span className="lib-text">
                          <span className="lib-name ellipsis">{e.name}</span>
                          <span className="lib-meta small muted">
                            {e.kind.toUpperCase()} · {t(e.family === 'gr3' ? 'libFamilyGr3' : 'libFamilyGr4')} · {e.date ? new Date(e.date).toLocaleDateString() : ''}
                            {e.slotName && e.slotName !== e.name ? ` · ${e.slotName}` : ''}
                          </span>
                        </span>
                      </button>
                      <button className="btn ghost small" title={t('libEdit')} aria-label={t('libEdit')} onClick={() => startEdit(e)}>{t('libEdit')}</button>
                    </>
                  )}
                  <button className="btn ghost icon-only" title={t('libDelete')} aria-label={t('libDelete')} onClick={() => { void deleteLibraryEntry(e.id).then(() => clearThumbCache(e.id)); }}>{Ico.x}</button>
                </li>
              ))}
            </ul>
            <div className="dialog-actions"><button className="btn" onClick={closeLibrary}>{t('done')}</button></div>
          </>
        )}
      </div>
    </div>
  );
}
