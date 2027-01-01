import { CAMERA_GRID, GRID_LINE_COUNT, MAX_EXTRA_SLOTS, isCameraGrid } from '@grmod/core';
import type { ClarityChange, CustomGrid, SoftFocusRequest, SoftFocusStrength } from '@grmod/core';
import { t } from '../i18n';
import { State, hlgPhotoActive, hlgPhotoOffered, set, state, toast } from './core';
import { scheduleSave } from './families';
import { hasLookLayout } from './looks';
import { framingProblem, framingValues } from '@grmod/core';

/** The framing guides have a preset of their own (store/framing.ts framingOf, without importing it here). */
const framingValuesOn = (s: State): boolean => framingProblem(s.framing) === null && framingValues(s.framing).length > 0;

// ------------------------------------------------------------------ soft focus
/**
 * The soft focus switch: on, the firmware gets soft focus as a function of the ADJ lever (off /
 * weak / medium / strong, fixed strengths). The clarity table stays official. (GR Mod 0.4.x put
 * fixed strengths on clarity -2 / -3 / -4 instead; such files are still recognised, see `softText`.)
 */
export function setSoft(soft: boolean): void { set({ soft }); scheduleSave(); }
export function softOn(s: State = state): boolean { return !!s.soft; }

// ------------------------------------------------------------------ date imprint, monochrome looks
/** Date imprint: the firmware gets the imprint and its menu (Shooting Assist > Date Imprint); it starts off. */
export function setDateStamp(dateStamp: boolean): void {
  if (dateStamp && !state.info?.features.dateStamp) return;
  set({ dateStamp }); scheduleSave();
}
/** The six looks of the GR IV Monochrome on a colour GR IV. Nothing to unlock on the Monochrome. */
export function setMonoUnlock(monoUnlock: boolean): void {
  if (monoUnlock && !state.info?.features.monoUnlock) return;
  set({ monoUnlock }); scheduleSave();
}
export function monoUnlockOn(s: State = state): boolean { return !!s.monoUnlock && s.model !== 'MONO' && !!s.info?.features.monoUnlock; }
export const GR3X_SOFT_FOCUS: readonly SoftFocusRequest[] = [
  { level: -1, strength: 'weak' }, { level: -2, strength: 'medium' }, { level: -3, strength: 'strong' },
];
export function setBrightAuto(brightAuto: State['brightAuto']): void {
  if (brightAuto && !state.info?.features.brightAuto) return;
  set({ brightAuto }); scheduleSave();
}
export function brightAutoOf(s: State = state): State['brightAuto'] { return s.info?.features.brightAuto ? s.brightAuto : false; }
export function setHdr(hdr: boolean): void {
  if (hdr && !state.info?.features.hdrGainMap) return;
  set({ hdr }); scheduleSave();
}
export function hdrOn(s: State = state): boolean { return !!s.hdr && !!s.info?.features.hdrGainMap; }
export function setHlgPhoto(hlgPhoto: boolean): void {
  if (hlgPhoto && !hlgPhotoOffered()) return;
  if (hlgPhoto && state.extras.length >= MAX_EXTRA_SLOTS) { toast(t('hlgNeedSlot', { n: MAX_EXTRA_SLOTS }), 'info'); return; }
  set({ hlgPhoto }); scheduleSave();
}
export function hlgPhotoOn(s: State = state): boolean { return hlgPhotoActive(s); }
export function setExposurePreview(exposurePreview: boolean): void {
  if (exposurePreview && !state.info?.features.exposurePreview) return;
  set({ exposurePreview }); scheduleSave();
}
export function exposurePreviewOn(s: State = state): boolean { return !!s.exposurePreview && !!s.info?.features.exposurePreview; }
export function setBattery(battery: boolean): void {
  if (battery && !state.info?.features.batteryPercent) return;
  set({ battery }); scheduleSave();
}
export function batteryOn(s: State = state): boolean { return !!s.battery && !!s.info?.features.batteryPercent; }
export function setCustomGrid(customGrid: boolean): void {
  if (customGrid && !state.info?.features.customGrid) return;
  set({ customGrid }); scheduleSave();
}
/** Line `index` of the 3x3 ('g3') or 4x4 ('g4') grid on or off. */
export function setGridLine(style: 'g3' | 'g4', index: number, on: boolean): void {
  if (!(Number.isInteger(index) && index >= 0 && index < GRID_LINE_COUNT)) return;
  const lines = [...state.gridLines[style]];
  lines[index] = on;
  set({ gridLines: { ...state.gridLines, [style]: lines } }); scheduleSave();
}
/** The grid lines a build gets: none when the switch is off, the firmware cannot have them, or they are the camera's own. */
export function customGridOf(s: State = state): CustomGrid | undefined {
  return s.customGrid && s.info?.features.customGrid && !s.info.features.framing && !isCameraGrid(s.gridLines) ? s.gridLines : undefined;
}
/** How many lines a style of a custom grid draws, for the summaries. */
export function gridText(g: CustomGrid, style: 'g3' | 'g4'): string {
  if (g[style].every((v, i) => v === CAMERA_GRID[style][i])) return t('gridCameraLines');
  const n = g[style].filter(Boolean).length;
  return n === 0 ? t('gridNoLines') : t('gridLinesN', { n });
}
export function setShadowLearn(shadowLearn: boolean): void {
  if (shadowLearn && !state.info?.features.shadowLearn) return;
  set({ shadowLearn }); scheduleSave();
}
export function shadowLearnOn(s: State = state): boolean { return !!s.shadowLearn && !!s.info?.features.shadowLearn; }
export function setFilmGrain(filmGrain: boolean): void {
  if (filmGrain && !state.info?.features.filmGrain) return;
  set({ filmGrain }); scheduleSave();
}
export function filmGrainOn(s: State = state): boolean { return !!s.filmGrain && !!s.info?.features.filmGrain; }
/**
 * "Flash enhancements": Direct Flash and, where the firmware has it (GR IV 1.20 / 1.21), flash TTL, one switch
 * in the interface. The store keeps the engine's two names, as the saved state of earlier versions has them; either of
 * them set there counts as the switch on, and what the firmware has of the two is built together. So flash TTL is there too
 * with a project saved before it existed (0.8.17), or switched on with GR IV 1.11, which has Direct Flash alone.
 */
export function setFlashPlus(on: boolean): void {
  const f = state.info?.features;
  if (on && !f?.directFlash && !f?.flashTtl) return;
  set({ directFlash: on, flashTtl: on }); scheduleSave();
}
export function directFlashOn(s: State = state): boolean { return (!!s.directFlash || !!s.flashTtl) && !!s.info?.features.directFlash; }
export function flashTtlOn(s: State = state): boolean { return (!!s.directFlash || !!s.flashTtl) && !!s.info?.features.flashTtl; }
export function flashPlusOn(s: State = state): boolean { return directFlashOn(s) || flashTtlOn(s); }
/** Subject recognition for photo AF (GR IV 1.20 / 1.21). */
export function setSubjectAf(subjectAf: boolean): void {
  if (subjectAf && !state.info?.features.subjectAf) return;
  set({ subjectAf, ...(subjectAf ? { dspModernAf: false } : {}) }); scheduleSave();
}
export function subjectAfOn(s: State = state): boolean { return !!s.subjectAf && !!s.info?.features.subjectAf; }
/** Modern CEVA-XM4 DSP AI AF with Seqlock bus and One Euro tracking (GR IV 1.20 / 1.21; mutually exclusive with subjectAf). */
export function setDspModernAf(dspModernAf: boolean): void {
  if (dspModernAf && !state.info?.features.dspModernAf) return;
  set({ dspModernAf, ...(dspModernAf ? { subjectAf: false } : {}) }); scheduleSave();
}
export function dspModernAfOn(s: State = state): boolean { return !!s.dspModernAf && !!s.info?.features.dspModernAf; }
/** The mode dial's lock button protects the picture in single-picture playback (GR IV 1.20 / 1.21). */
export function setLockProtect(lockProtect: boolean): void {
  if (lockProtect && !state.info?.features.lockProtect) return;
  set({ lockProtect }); scheduleSave();
}
export function lockProtectOn(s: State = state): boolean { return !!s.lockProtect && !!s.info?.features.lockProtect; }
/** The focus distance while autofocusing: the distance scale and a number under the focus frame (GR IV 1.20 / 1.21). */
export function setAfDistance(afDistance: boolean): void {
  if (afDistance && !state.info?.features.afDistance) return;
  set({ afDistance }); scheduleSave();
}
export function afDistanceOn(s: State = state): boolean { return !!s.afDistance && !!s.info?.features.afDistance; }
/** Handheld Night (GR IV 1.20 / 1.21). */
export function setHandheldNight(handheldNight: boolean): void {
  if (handheldNight && !state.info?.features.handheldNight) return;
  set({ handheldNight }); scheduleSave();
}
export function handheldNightOn(s: State = state): boolean { return !!s.handheldNight && !!s.info?.features.handheldNight; }
/** The interface theme (GR IV 1.20 / 1.21). Neither theme is combined with the zone metering display, and iOS Style not with more than five ADJ lever slots: choosing one undoes the other. */
export function setTheme(theme: 'original' | 'modern' | 'ios'): void {
  if (theme !== 'original' && !state.info?.features.modernTheme) return;
  set({ theme, ...(theme !== 'original' ? { meterView: false } : {}), ...(theme === 'ios' ? { adjSlots: 5 } : {}) }); scheduleSave();
}
/** Modern or iOS Style (the Modern theme with the iOS Style live view). */
export function modernThemeOn(s: State = state): boolean { return s.theme !== 'original' && !!s.info?.features.modernTheme; }
/**
 * Video Recording Enhancements: one switch for the engine's additions for movies, which a firmware has together (GR IV 1.20 / 1.21):
 * 3K and 4K movies (`movie3k`, `movie4k`), the movie AF by phase data (`videoAf`, in 4K too when 4K is in the build) and the shake reduction for
 * movies by sensor shift (`movieSr`; with the movie AF its list is Off / Sensor Shift, and the AF needs a live view without the
 * electronic shake reduction's margin). The store keeps the engine's names, as the saved state of earlier versions has
 * them; any of them set there counts as the switch on, and all are built together.
 */
export function videoPlusOk(s: State = state): boolean { const f = s.info?.features; return !!f?.videoAf && !!f?.movie4k && !!f?.movieSr; }
export function videoPlusOn(s: State = state): boolean { return videoPlusOk(s) && (!!s.videoAf || !!s.movie4k || !!s.movie3k || !!s.movieSr); }
export function setVideoPlus(on: boolean): void {
  if (on && !videoPlusOk()) return;
  set({ videoAf: on, movie4k: on, movie3k: on, movieSr: on }); scheduleSave();
}
export function videoAfOn(s: State = state): boolean { return videoPlusOn(s); }
export function setDimLightAf(dimLightAf: boolean): void {
  if (dimLightAf && !state.info?.features.dimLightAf) return;
  set({ dimLightAf }); scheduleSave();
}
export function dimLightAfOn(s: State = state): boolean { return !!s.dimLightAf && !!s.info?.features.dimLightAf; }
export function setAwbLearn(awbLearn: boolean): void {
  if (awbLearn && !state.info?.features.awbLearn) return;
  set({ awbLearn }); scheduleSave();
}
export function awbLearnOn(s: State = state): boolean { return !!s.awbLearn && !!s.info?.features.awbLearn; }
export function setWbPerLook(wbPerLook: boolean): void {
  if (wbPerLook && !state.info?.features.wbPerLook) return;
  set({ wbPerLook }); scheduleSave();
}
/** White balance per look: offered on GR IV 1.20 / 1.21, built only with at least one added look (output.ts). */
export function wbPerLookOn(s: State = state): boolean { return !!s.wbPerLook && !!s.info?.features.wbPerLook; }
/** Custom 1 / 2 before the films (GR III 2.10 / IIIx 1.60), built only with at least one film (output.ts). */
export function setCustomsFirst(customsFirst: boolean): void {
  if (customsFirst && !state.info?.features.customsBeforeFilms) return;
  set({ customsFirst }); scheduleSave();
}
export function customsFirstOn(s: State = state): boolean { return !!s.customsFirst && !!s.info?.features.customsBeforeFilms; }
/** The looks' order kept in the camera and its screen (GR III 2.10 / IIIx 1.60), built only with at least one film. */
export function setLookMenu(lookMenu: boolean): void {
  if (lookMenu && !state.info?.features.lookMenu) return;
  set({ lookMenu }); scheduleSave();
}
export function lookMenuOn(s: State = state): boolean { return !!s.lookMenu && !!s.info?.features.lookMenu; }
export function setMovieExposure(movieExposure: boolean): void {
  if (movieExposure && !state.info?.features.movieExposure) return;
  set({ movieExposure }); scheduleSave();
}
export function movieExposureOn(s: State = state): boolean { return !!s.movieExposure && !!s.info?.features.movieExposure; }
export function setConstantLight(constantLight: boolean): void {
  if (constantLight && !state.info?.features.constantLight) return;
  set({ constantLight }); scheduleSave();
}
export function constantLightOn(s: State = state): boolean { return !!s.constantLight && !!s.info?.features.constantLight; }
export function setSensorShift(sensorShift: boolean): void {
  if (sensorShift && !state.info?.features.sensorShift) return;
  set({ sensorShift }); scheduleSave();
}
export function sensorShiftOn(s: State = state): boolean { return !!s.sensorShift && !!s.info?.features.sensorShift; }
/** The zone metering display. The camera's own interface only: switching it on puts the interface theme back to Original (`setTheme` switches it off). */
export function setMeterView(meterView: boolean): void {
  if (meterView && !state.info?.features.meterView) return;
  set(meterView ? { meterView, theme: 'original' } : { meterView }); scheduleSave();
}
export function meterViewOn(s: State = state): boolean { return !!s.meterView && s.theme === 'original' && !!s.info?.features.meterView; }
export function movie4kOn(s: State = state): boolean { return videoPlusOn(s); }
export function movie3kOn(s: State = state): boolean { return videoPlusOn(s) && !!s.info?.features.movie3k; }
export function movieSrOn(s: State = state): boolean { return videoPlusOn(s); }
/** Distances in feet (Snap Focus Distance, the manual focus scale) instead of metres. */
export function setDistanceFeet(distanceFeet: boolean): void {
  if (distanceFeet && !state.info?.features.distanceFeet) return;
  set({ distanceFeet }); scheduleSave();
}
export function distanceFeetOn(s: State = state): boolean { return !!s.distanceFeet && !!s.info?.features.distanceFeet; }
/** ADJ lever slots (5..8): the camera's five unless the firmware can have more. */
export function setAdjSlots(adjSlots: number): void {
  if (!(Number.isInteger(adjSlots) && adjSlots >= 5 && adjSlots <= (state.info?.features.maxAdjSlots ?? 5))) return;
  set(adjSlots > 5 && state.theme === 'ios' ? { adjSlots, theme: 'original' } : { adjSlots }); scheduleSave();
}
/** The ADJ lever slots the build gets (5: none added). */
export function adjSlotsOf(s: State = state): number { const max = s.info?.features.maxAdjSlots ?? 5; return s.adjSlots > 5 && s.adjSlots <= max ? s.adjSlots : 5; }
/** Any addition that is not a slot or a ratio. */
export function extrasOn(s: State = state): boolean { return !!brightAutoOf(s) || exposurePreviewOn(s) || filmGrainOn(s) || flashTtlOn(s) || handheldNightOn(s) || subjectAfOn(s) || dspModernAfOn(s) || lockProtectOn(s) || modernThemeOn(s) || afDistanceOn(s) || videoAfOn(s) || dimLightAfOn(s) || awbLearnOn(s) || wbPerLookOn(s) || hlgPhotoOn(s) || customsFirstOn(s) || lookMenuOn(s) || movieExposureOn(s) || sensorShiftOn(s) || movie4kOn(s) || movie3kOn(s) || movieSrOn(s) || distanceFeetOn(s) || constantLightOn(s) || meterViewOn(s) || softOn(s) || !!s.dateStamp || monoUnlockOn(s) || hasLookLayout(s) || directFlashOn(s) || adjSlotsOf(s) > 5 || hdrOn(s) || batteryOn(s) || (!!customGridOf(s) || (!!s.customGrid && !!s.info?.features.framing && framingValuesOn(s))) || shadowLearnOn(s); }
const MINUS = '\u2212';
const strengthLabel = (st: SoftFocusStrength | 'custom'): string => t(st === 'weak' ? 'softWeak' : st === 'medium' ? 'softMedium' : st === 'strong' ? 'softStrong' : 'softCustom');
/** "−2 weak / −3 medium" (−1 first), for confirmations and the copies page. */
export function softText(list: readonly (SoftFocusRequest | ClarityChange)[]): string {
  return [...list].sort((a, b) => b.level - a.level).map((f) => `${f.level < 0 ? MINUS : '+'}${Math.abs(f.level)} ${strengthLabel(f.strength)}`).join(' / ');
}
