import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DragEvent as ReactDragEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { isIOS, isMobile, useBack } from './host-android';
import { ICON_H, ICON_W, RATIO_ICON_H, RATIO_ICON_W } from '@grmod/core';
import { uiScale } from './fit';
import { rgbToCanvas, rgbaToCanvas } from './pixels';
import { answerConfirm, dismissToast, useStore } from './store';
import { t } from './i18n';

const P = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
export const Ico = {
  camera: <svg viewBox="0 0 20 20" {...P}><rect x="2.6" y="5.6" width="14.8" height="10" rx="2" /><circle cx="10" cy="10.6" r="2.8" /><path d="M5.2 5.6l1-2h3l1 2" /></svg>,
  send: <svg viewBox="0 0 20 20" {...P}><path d="M10 15.5V5M5.8 9.2L10 5l4.2 4.2" /><path d="M4 16.5h12" /></svg>,
  sliders: <svg viewBox="0 0 20 20" {...P}><path d="M3.5 6h8M15 6h1.5M3.5 14h1.5M8.5 14h8" /><circle cx="13" cy="6" r="1.8" /><circle cx="6.8" cy="14" r="1.8" /></svg>,
  save: <svg viewBox="0 0 20 20" {...P}><path d="M10 3.5V13M6 9.2l4 4 4-4" /><path d="M4 16.5h12" /></svg>,
  aperture: <svg viewBox="0 0 20 20" {...P}><circle cx="10" cy="10" r="7.2" /><path d="M7.66 8.65L14.73 4.57M10.00 7.30L17.07 11.38M12.34 8.65L12.34 16.81M12.34 11.35L5.27 15.43M10.00 12.70L2.93 8.62M7.66 11.35L7.66 3.19" /></svg>,
  bright: <svg viewBox="0 0 20 20" {...P}><circle cx="10" cy="10" r="3.4" /><path d="M10 6.6a3.4 3.4 0 0 1 0 6.8z" fill="currentColor" /><path d="M10 2.6v1.6M10 15.8v1.6M2.6 10h1.6M15.8 10h1.6M4.8 4.8l1.1 1.1M14.1 14.1l1.1 1.1M4.8 15.2l1.1-1.1M14.1 5.9l1.1-1.1" /></svg>,
  pen: <svg viewBox="0 0 20 20" {...P}><path d="M12.6 4.4l3 3L7.4 15.6 3.6 16.4l.8-3.8z" /><path d="M11.1 5.9l3 3" /></svg>,
  swatch: <svg viewBox="0 0 20 20" {...P}><rect x="3" y="3" width="6" height="6" rx="1.4" /><rect x="11" y="3" width="6" height="6" rx="1.4" /><rect x="3" y="11" width="6" height="6" rx="1.4" /><rect x="11" y="11" width="6" height="6" rx="1.4" /></svg>,
  image: <svg viewBox="0 0 20 20" {...P}><rect x="2.8" y="4" width="14.4" height="12" rx="2" /><circle cx="7.3" cy="8.2" r="1.3" /><path d="M3.2 14l4-3.6 3 2.6 2.6-2.2 4 3.4" /></svg>,
  card: <svg viewBox="0 0 20 20" {...P}><path d="M5.5 2.8h6.2l3.3 3.3v9.6a1.5 1.5 0 0 1-1.5 1.5h-8A1.5 1.5 0 0 1 4 15.7V4.3a1.5 1.5 0 0 1 1.5-1.5z" /><path d="M7.4 5.6v2.2M9.8 5.6v2.2M12.2 6.6v1.2" /></svg>,
  folder: <svg viewBox="0 0 20 20" {...P}><path d="M2.8 6a1.5 1.5 0 0 1 1.5-1.5h3.3l1.6 1.8h6.5a1.5 1.5 0 0 1 1.5 1.5v6.4a1.5 1.5 0 0 1-1.5 1.5H4.3a1.5 1.5 0 0 1-1.5-1.5z" /></svg>,
  more: <svg viewBox="0 0 20 20" fill="currentColor"><circle cx="4.5" cy="10" r="1.4" /><circle cx="10" cy="10" r="1.4" /><circle cx="15.5" cy="10" r="1.4" /></svg>,
  x: <svg viewBox="0 0 20 20" {...P}><path d="M5.5 5.5l9 9M14.5 5.5l-9 9" /></svg>,
  check: <svg viewBox="0 0 20 20" {...P} strokeWidth={2}><path d="M4.5 10.5l3.6 3.6 7.4-8" /></svg>,
  copy: <svg viewBox="0 0 20 20" {...P}><rect x="7" y="7" width="9" height="9" rx="1.8" /><path d="M13 7V5.2A1.7 1.7 0 0 0 11.3 3.5H5.2A1.7 1.7 0 0 0 3.5 5.2v6.1A1.7 1.7 0 0 0 5.2 13H7" /></svg>,
  plus: <svg viewBox="0 0 20 20" {...P}><path d="M10 4.5v11M4.5 10h11" /></svg>,
  crop: <svg viewBox="0 0 20 20" {...P}><path d="M5.5 2.5v10.5a1.5 1.5 0 0 0 1.5 1.5h10.5M2.5 5.5h10.5a1.5 1.5 0 0 1 1.5 1.5v10.5" /></svg>,
  refresh: <svg viewBox="0 0 20 20" {...P}><path d="M16 10a6 6 0 1 1-1.8-4.3M16 3.5v3h-3" /></svg>,
  chip: <svg viewBox="0 0 20 20" {...P}><rect x="5.5" y="5.5" width="9" height="9" rx="1.5" /><path d="M8 2.8v2.7M12 2.8v2.7M8 14.5v2.7M12 14.5v2.7M2.8 8h2.7M2.8 12h2.7M14.5 8h2.7M14.5 12h2.7" /></svg>,
  tool: <svg viewBox="0 0 20 20" {...P}><path d="M12.4 3.1a4.1 4.1 0 0 0-4.8 5.4l-4.5 4.5a1.65 1.65 0 0 0 2.3 2.3l4.5-4.5a4.1 4.1 0 0 0 5.4-4.8l-2.5 2.5-2.2-.6-.6-2.2z" /></svg>,
  archive: <svg viewBox="0 0 20 20" {...P}><rect x="2.8" y="3.6" width="14.4" height="4" rx="1.2" /><path d="M4 7.6v7.3a1.5 1.5 0 0 0 1.5 1.5h9a1.5 1.5 0 0 0 1.5-1.5V7.6M8 10.8h4" /></svg>,
  trash: <svg viewBox="0 0 20 20" {...P}><path d="M3.8 5.6h12.4M8 5.6V4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.6M5.4 5.6l.7 9.6a1.5 1.5 0 0 0 1.5 1.4h4.8a1.5 1.5 0 0 0 1.5-1.4l.7-9.6M8.4 8.6v5M11.6 8.6v5" /></svg>,
  ratio: <svg viewBox="0 0 20 20" {...P}><rect x="2.8" y="3.6" width="14.4" height="12.8" rx="2" /><path d="M2.8 7.4h14.4M2.8 12.6h14.4" /></svg>,
  file: <svg viewBox="0 0 20 20" {...P}><path d="M6 2.8h5.2L15 6.6v9.1a1.5 1.5 0 0 1-1.5 1.5H6a1.5 1.5 0 0 1-1.5-1.5V4.3A1.5 1.5 0 0 1 6 2.8z" /><path d="M11 3v3.8h3.8" /></svg>,
  left: <svg viewBox="0 0 20 20" {...P}><path d="M12 5l-5 5 5 5" /></svg>,
  right: <svg viewBox="0 0 20 20" {...P}><path d="M8 5l5 5-5 5" /></svg>,
  updown: <svg viewBox="0 0 20 20" {...P}><path d="M6.5 8l3.5-3.5L13.5 8M6.5 12l3.5 3.5 3.5-3.5" /></svg>,
  up: <svg viewBox="0 0 20 20" {...P}><path d="M5.5 12.2L10 7.7l4.5 4.5" /></svg>,
  down: <svg viewBox="0 0 20 20" {...P}><path d="M5.5 7.8L10 12.3l4.5-4.5" /></svg>,
  grip: <svg viewBox="0 0 20 20" fill="currentColor"><circle cx="7.4" cy="5.2" r="1.25" /><circle cx="12.6" cy="5.2" r="1.25" /><circle cx="7.4" cy="10" r="1.25" /><circle cx="12.6" cy="10" r="1.25" /><circle cx="7.4" cy="14.8" r="1.25" /><circle cx="12.6" cy="14.8" r="1.25" /></svg>,
  eye: <svg viewBox="0 0 20 20" {...P}><path d="M2.6 10S5.3 5 10 5s7.4 5 7.4 5-2.7 5-7.4 5-7.4-5-7.4-5z" /><circle cx="10" cy="10" r="2.2" /></svg>,
  eyeOff: <svg viewBox="0 0 20 20" {...P}><path d="M8.3 5.2A7.4 7.4 0 0 1 10 5c4.7 0 7.4 5 7.4 5a12.4 12.4 0 0 1-2 2.6M12.3 14.6A6.8 6.8 0 0 1 10 15c-4.7 0-7.4-5-7.4-5a12.6 12.6 0 0 1 3.1-3.6M8.5 8.5a2.2 2.2 0 0 0 3 3M3.6 3.6l12.8 12.8" /></svg>,
  download: <svg viewBox="0 0 20 20" {...P}><path d="M10 3.2v9.6M6 9.2l4 3.8 4-3.8M4 16.2h12" /></svg>,
  info: <svg viewBox="0 0 20 20" {...P}><circle cx="10" cy="10" r="7.2" /><path d="M10 9.2v4.4" /><circle cx="10" cy="6.4" r="0.6" fill="currentColor" /></svg>,
  lock: <svg viewBox="0 0 20 20" {...P}><rect x="4.6" y="8.8" width="10.8" height="8" rx="1.6" /><path d="M7 8.8V6.4a3 3 0 0 1 6 0v2.4" /><path d="M10 11.8v2" /></svg>,
  halo: <svg viewBox="0 0 20 20" {...P}><circle cx="10" cy="10" r="2.6" fill="currentColor" stroke="none" /><circle cx="10" cy="10" r="4.9" opacity="0.6" /><circle cx="10" cy="10" r="7.3" opacity="0.3" /></svg>,
  soft: <svg viewBox="0 0 20 20" {...P}><circle cx="10" cy="10" r="3.3" /><circle cx="10" cy="10" r="7.2" strokeDasharray="1.4 2.35" /></svg>,
  date: <svg viewBox="0 0 20 20" {...P}><rect x="2.8" y="4.4" width="14.4" height="12" rx="2" /><path d="M2.8 8.2h14.4M6.6 2.8v3M13.4 2.8v3M6.4 11.4h1.6M9.2 11.4h1.6M12 11.4h1.6M6.4 13.8h1.6M9.2 13.8h1.6" /></svg>,
  adj: <svg viewBox="0 0 20 20" {...P}><rect x="1.8" y="6.6" width="3.4" height="3.4" rx="0.8" /><rect x="6.4" y="6.6" width="3.4" height="3.4" rx="0.8" /><rect x="11" y="6.6" width="3.4" height="3.4" rx="0.8" /><rect x="15.6" y="6.6" width="2.6" height="3.4" rx="0.8" /><path d="M3.5 13.4h13" /></svg>,
  lamp: <svg viewBox="0 0 20 20" {...P}><circle cx="10" cy="10" r="3.2" /><path d="M10 2.6v2M10 15.4v2M2.6 10h2M15.4 10h2M4.8 4.8l1.4 1.4M13.8 13.8l1.4 1.4M4.8 15.2l1.4-1.4M13.8 6.2l1.4-1.4" /></svg>,
  meter: <svg viewBox="0 0 20 20" {...P}><path d="M10 2.6l6.41 3.7v7.4L10 17.4l-6.41-3.7V6.3z" /><path d="M7.6 8.4h4.8M10 6v4.8M7.6 13.4h4.8" /></svg>,
  flash: <svg viewBox="0 0 20 20" {...P}><path d="M11.8 2.6L5.4 11h4.2l-1.8 6.4 6.8-8.8h-4.4l1.6-6z" /></svg>,
  hdr: <svg viewBox="0 0 20 20" {...P}><circle cx="10" cy="10" r="3.2" /><path d="M10 2.2v2.2M10 15.6v2.2M2.2 10h2.2M15.6 10h2.2M4.5 4.5l1.6 1.6M13.9 13.9l1.6 1.6M4.5 15.5l1.6-1.6M13.9 6.1l1.6-1.6" /></svg>,
  battery: <svg viewBox="0 0 20 20" {...P}><rect x="4.2" y="6" width="13" height="8" rx="1.6" /><path d="M2.6 8.6v2.8" /><path d="M7.4 8.4v3.2M10 8.4h1.8v3.2H10zM14.6 8.4l-1.2 3.2" strokeWidth="1.1" /></svg>,
  extras: <svg viewBox="0 0 20 20" {...P}><rect x="2.6" y="3.2" width="14.8" height="5.6" rx="2.8" /><circle cx="14.6" cy="6" r="1.5" fill="currentColor" stroke="none" /><rect x="2.6" y="11.2" width="14.8" height="5.6" rx="2.8" /><circle cx="5.4" cy="14" r="1.5" /></svg>,
  grid: <svg viewBox="0 0 20 20" {...P}><rect x="2.8" y="4.2" width="14.4" height="11.6" rx="1.6" /><path d="M7.6 4.2v11.6M12.4 4.2v11.6M2.8 8.1h14.4M2.8 11.9h14.4" /></svg>,
  /* a tone curve lifted in the shadows */
  shadow: <svg viewBox="0 0 20 20" {...P}><rect x="2.8" y="2.8" width="14.4" height="14.4" rx="2" /><path d="M5 15C6.4 9.6 9.6 6.6 15 5" /><path d="M5 15l10-10" strokeDasharray="1.2 2" /></svg>,
  /* film grain: dots of a few sizes */
  grain: <svg viewBox="0 0 20 20" {...P}><rect x="2.8" y="2.8" width="14.4" height="14.4" rx="2" /><circle cx="6.6" cy="6.8" r="1" fill="currentColor" stroke="none" /><circle cx="12.2" cy="5.9" r="0.6" fill="currentColor" stroke="none" /><circle cx="9.6" cy="10.2" r="1.4" fill="currentColor" stroke="none" /><circle cx="14" cy="11.4" r="0.8" fill="currentColor" stroke="none" /><circle cx="6.2" cy="13.4" r="0.7" fill="currentColor" stroke="none" /><circle cx="11.6" cy="14.4" r="0.9" fill="currentColor" stroke="none" /></svg>,
  /* a focus frame round a head */
  subject: <svg viewBox="0 0 20 20" {...P}><path d="M3 6.6V4.2C3 3.5 3.5 3 4.2 3h2.4M13.4 3h2.4c.7 0 1.2.5 1.2 1.2v2.4M17 13.4v2.4c0 .7-.5 1.2-1.2 1.2h-2.4M6.6 17H4.2C3.5 17 3 16.5 3 15.8v-2.4" /><circle cx="10" cy="8.4" r="2.2" /><path d="M6.3 14.2c.6-1.8 2-2.8 3.7-2.8s3.1 1 3.7 2.8" /></svg>,
  /* a crescent moon over a stack of frames */
  night: <svg viewBox="0 0 20 20" {...P}><path d="M12.6 3.2a4.6 4.6 0 1 0 4.2 6.4 3.6 3.6 0 0 1-4.2-6.4z" /><path d="M3 13.2h9.4M3.8 15.4h7.8M4.6 17.6h6.2" /></svg>,
  /* a movie camera with a focus frame */
  af: <svg viewBox="0 0 20 20" {...P}><path d="M3 7V4.5A1.5 1.5 0 0 1 4.5 3H7M13 3h2.5A1.5 1.5 0 0 1 17 4.5V7M17 13v2.5a1.5 1.5 0 0 1-1.5 1.5H13M7 17H4.5A1.5 1.5 0 0 1 3 15.5V13" /><circle cx="10" cy="10" r="1.6" /></svg>,
  /* a focus frame with a distance scale under it */
  afDist: <svg viewBox="0 0 20 20" {...P}><path d="M4.4 5.6V4.3A1.1 1.1 0 0 1 5.5 3.2h1.7M12.8 3.2h1.7a1.1 1.1 0 0 1 1.1 1.1v1.3M15.6 9v1.3a1.1 1.1 0 0 1-1.1 1.1h-1.7M7.2 11.4H5.5a1.1 1.1 0 0 1-1.1-1.1V9" /><path d="M4.4 16.8h11.2M6.6 16.8v-1.5M10 16.8v-2.2M13.4 16.8v-1.5" /></svg>,
  movie: <svg viewBox="0 0 20 20" {...P}><rect x="2" y="5.6" width="11" height="8.8" rx="1.6" /><path d="M13 8.8l4.6-2.4v7.2L13 11.2" /><path d="M5.6 8.4v-.8h.8M9.4 7.6h.8v.8M10.2 11.6v.8h-.8M6.4 12.4h-.8v-.8" /></svg>,
  movie4k: <svg viewBox="0 0 20 20" {...P}><rect x="2" y="5.6" width="11" height="8.8" rx="1.6" /><path d="M13 8.8l4.6-2.4v7.2L13 11.2" /><path d="M5.9 8.2L4.4 10.6h2.4M6.2 9.6v2.3M8.5 8.2v3.7M10.7 8.2L8.6 10.2l2.2 1.7" strokeWidth="1.15" /></svg>,
  movieSr: <svg viewBox="0 0 20 20" {...P}><rect x="2" y="5.6" width="11" height="8.8" rx="1.6" /><path d="M13 8.8l4.6-2.4v7.2L13 11.2" /><rect x="6" y="8.5" width="3" height="3" rx="0.5" strokeWidth="1.15" /><path d="M4.5 8.3q-.8 1.7 0 3.4M10.5 8.3q.8 1.7 0 3.4" strokeWidth="1.15" /></svg>,
  /* a tape measure's scale */
  units: <svg viewBox="0 0 20 20" {...P}><rect x="2" y="6.2" width="16" height="7.6" rx="1.4" /><path d="M5 6.2v3M8 6.2v2M11 6.2v3M14 6.2v2" /></svg>,
  shift: <svg viewBox="0 0 20 20" {...P}><rect x="2.6" y="3.8" width="11.4" height="8.6" rx="1.2" strokeDasharray="1.7 1.7" /><rect x="6" y="7.6" width="11.4" height="8.6" rx="1.2" /></svg>,
  movieExp: <svg viewBox="0 0 20 20" {...P}><rect x="2" y="5.6" width="11" height="8.8" rx="1.6" /><path d="M13 8.8l4.6-2.4v7.2L13 11.2" /><path d="M4.6 10h2.6M5.9 8.7v2.6M8.4 10h2.4" /></svg>,
  wb: <svg viewBox="0 0 20 20" {...P}><circle cx="10" cy="10" r="6.6" /><path d="M10 3.4a6.6 6.6 0 0 0 0 13.2z" fill="currentColor" stroke="none" opacity="0.35" /><path d="M10 3.4v13.2" /></svg>,
  preview: <svg viewBox="0 0 20 20" {...P}><path d="M1.8 10c2.2-3.6 5-5.4 8.2-5.4s6 1.8 8.2 5.4c-2.2 3.6-5 5.4-8.2 5.4S4 13.6 1.8 10z" /><circle cx="10" cy="10" r="2.6" /></svg>,
  mono: <svg viewBox="0 0 20 20" {...P}><circle cx="10" cy="10" r="7.2" /><path d="M10 2.8a7.2 7.2 0 0 1 0 14.4z" fill="currentColor" stroke="none" /></svg>,
  help: <svg viewBox="0 0 20 20" {...P}><circle cx="10" cy="10" r="7.2" /><path d="M7.9 8a2.2 2.2 0 1 1 3.3 1.9c-.8.5-1.2 1-1.2 1.8" /><circle cx="10" cy="13.9" r="0.6" fill="currentColor" /></svg>,
  external: <svg viewBox="0 0 20 20" {...P}><path d="M8 5H5.5A1.5 1.5 0 0 0 4 6.5v8A1.5 1.5 0 0 0 5.5 16h8a1.5 1.5 0 0 0 1.5-1.5V12M11 4h5v5M16 4l-7 7" /></svg>,
};

/** An on / off switch. */
export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className={`switch ${checked ? 'on' : ''}`} onClick={() => onChange(!checked)}><i /></button>;
}

/**
 * A choice of a few values in one row. The chosen one is marked by a pill that slides to it (placed over the
 * button it marks; without the pill, before the first layout, the button shows the same mark itself). `still`:
 * the pill jumps (the editing controls of the custom grid's page, where nothing moves).
 */
export function Segmented<T extends string>({ value, options, onChange, tour, className, still }: { value: T; options: { value: T; label: ReactNode; title?: string }[]; onChange: (v: T) => void; tour?: string; className?: string; still?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  const place = (): void => {
    const b = box.current; const p = pill.current;
    if (!b || !p) return;
    const on = b.querySelector<HTMLElement>(':scope > button.on');
    if (!on || !on.offsetWidth) { b.classList.remove('piled'); return; }
    p.style.width = `${on.offsetWidth}px`;
    p.style.height = `${on.offsetHeight}px`;
    p.style.transform = `translate(${on.offsetLeft}px, ${on.offsetTop}px)`;
    b.classList.add('piled');
  };
  useLayoutEffect(place);
  // without a movement when it is first placed and when the row changes its size (a language, a window); a text
  // option keeps its width when it is chosen (.seg-t reserves the bolder text's width), so choosing never resizes the row
  useLayoutEffect(() => {
    const b = box.current; const p = pill.current;
    if (!b || !p) return undefined;
    const fixed = (): void => { p.classList.add('still'); place(); if (!still) requestAnimationFrame(() => p.classList.remove('still')); };
    const frame = still ? 0 : requestAnimationFrame(() => p.classList.remove('still'));
    let first = true;
    const ro = new ResizeObserver(() => { if (first) { first = false; return; } fixed(); });
    ro.observe(b);
    return () => { cancelAnimationFrame(frame); ro.disconnect(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={className ? `seg ${className}` : 'seg'} role="tablist" data-tour={tour} ref={box}>
      <span className="seg-pill still" ref={pill} aria-hidden />
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={o.value === value} title={o.title} aria-label={o.title} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)}>{typeof o.label === 'string' ? <span className="seg-t" data-t={o.label}>{o.label}</span> : o.label}</button>
      ))}
    </div>
  );
}

export function Prop({ label, children, tour }: { label: string; children: ReactNode; tour?: string }) {
  return (
    <div className="prop" data-tour={tour}>
      <div className="prop-label">{label}</div>
      <div className="prop-value">{children}</div>
    </div>
  );
}

/**
 * The `accept` of a file input. iOS turns each file extension into a system file type and greys out every file
 * whose type it cannot match; it knows no type for .cube (nor reliably for .xmp and .bin), so those files could not
 * be chosen at all. There, a list with extensions accepts any file: the loaders tell the files apart themselves.
 */
export const pickerAccept = (accept?: string): string | undefined =>
  isIOS && accept && accept.split(',').some((x) => x.trim().startsWith('.')) ? undefined : accept;

export function FileButton({ accept, multiple, onFiles, children, className, title }: { accept?: string; multiple?: boolean; onFiles: (f: File[]) => void; children: ReactNode; className?: string; title?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <button className={className || 'btn'} title={title} onClick={() => ref.current?.click()}>{children}</button>
      <input ref={ref} type="file" accept={pickerAccept(accept)} multiple={multiple} hidden onChange={(e) => { const f = Array.from(e.target.files || []); e.target.value = ''; if (f.length) onFiles(f); }} />
    </>
  );
}

/** Wraps children in a drop target; `over` styling while dragging files across it. */
/**
 * An area that takes dropped files. `highlight` says, from the MIME types of what is being dragged, whether the area
 * lights up (`false`: never, for the page-wide firmware drop, which would otherwise colour the whole window for any file).
 * A drop anywhere, or a drag that ends or leaves the window, always clears the highlight: an inner zone that takes the
 * drop stops it there, so this zone never sees its own drop or leave.
 */
export function DropZone({ onFiles, className, children, accept, tour, highlight }: { onFiles: (f: File[]) => void; className?: string; children: ReactNode; accept?: (f: File) => boolean; tour?: string; highlight?: false | ((types: readonly string[]) => boolean) }) {
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  useEffect(() => {
    if (!over) return;
    const clear = (): void => { depth.current = 0; setOver(false); };
    // the pointer left the window (a drag inside it leaves one element for the next all the time)
    const leave = (e: DragEvent): void => { if (e.clientX <= 0 || e.clientY <= 0 || e.clientX >= window.innerWidth || e.clientY >= window.innerHeight) clear(); };
    window.addEventListener('drop', clear, true);
    window.addEventListener('dragend', clear, true);
    window.addEventListener('dragleave', leave, true);
    return () => { window.removeEventListener('drop', clear, true); window.removeEventListener('dragend', clear, true); window.removeEventListener('dragleave', leave, true); };
  }, [over]);
  const lights = (e: ReactDragEvent): boolean => {
    if (!e.dataTransfer.types.includes('Files') || highlight === false) return false;
    return !highlight || highlight(Array.from(e.dataTransfer.items ?? []).map((i) => i.type));
  };
  return (
    <div
      className={`${className || ''} ${over ? 'drop-over' : ''}`} data-tour={tour}
      onDragEnter={(e) => { if (lights(e)) { depth.current++; setOver(true); } }}
      onDragLeave={() => { if (depth.current === 0) return; depth.current = Math.max(0, depth.current - 1); if (depth.current === 0) setOver(false); }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }}
      onDrop={(e) => {
        depth.current = 0; setOver(false);
        if (!e.dataTransfer.files.length) return;
        e.preventDefault(); e.stopPropagation();
        const files = Array.from(e.dataTransfer.files).filter((f) => !accept || accept(f));
        if (files.length) onFiles(files);
      }}
    >
      {children}
    </div>
  );
}

export function IconCanvas({ pixels, scale = 2 }: { pixels: Uint8Array; scale?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { if (ref.current) rgbaToCanvas(ref.current, pixels, ICON_W, ICON_H); }, [pixels]);
  return <span className="icon-frame" style={{ width: ICON_W * scale + 8, height: ICON_H * scale + 8 }}><canvas ref={ref} className="pixel" style={{ width: ICON_W * scale, height: ICON_H * scale }} /></span>;
}

/** A ratio's menu icon (60x40 RGBA), or an empty tile of the same size. */
export function RatioIcon({ pixels, width = RATIO_ICON_W }: { pixels?: Uint8Array; width?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { if (ref.current && pixels) rgbaToCanvas(ref.current, pixels, RATIO_ICON_W, RATIO_ICON_H); }, [pixels]);
  const height = Math.round((width * RATIO_ICON_H) / RATIO_ICON_W);
  return <span className="icon-frame ratio-icon" style={{ width, height }}>{pixels && <canvas ref={ref} style={{ width, height }} />}</span>;
}

export function RgbCanvas({ rgb, w, h, className }: { rgb: Uint8Array; w: number; h: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { if (ref.current) rgbToCanvas(ref.current, rgb, w, h); }, [rgb, w, h]);
  return <canvas ref={ref} className={className} />;
}

export function Menu({ items, children }: { items: { label: string; run: () => void; disabled?: boolean }[]; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent): void => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open]);
  if (isMobile) {
    return (
      <div className="menu-wrap" ref={ref}>
        <button className="btn ghost icon-only" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-expanded={open}>{children}</button>
        {open && <ChoiceSheet label="" onClose={() => setOpen(false)} items={items} />}
      </div>
    );
  }
  return (
    <div className="menu-wrap" ref={ref}>
      <button className="btn ghost icon-only" onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open}>{children}</button>
      {open && (
        <div className="menu" role="menu">
          {items.map((it) => (
            <button key={it.label} role="menuitem" disabled={it.disabled} onClick={() => { setOpen(false); it.run(); }}>{it.label}</button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Closes a pop-up on a press outside of `ref` and on Escape. */
export function useDismiss(open: boolean, ref: React.RefObject<HTMLElement>, close: () => void): void {
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent): void => { if (!ref.current?.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    window.addEventListener('mousedown', down, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('blur', close);
    return () => { window.removeEventListener('mousedown', down, true); window.removeEventListener('keydown', key, true); window.removeEventListener('blur', close); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Where a pop-up of about `want` pixels fits next to `el`: above or below, and how tall it may be (in layout pixels). */
export function popPlace(el: HTMLElement, want: number): { up: boolean; max: number } {
  const r = el.getBoundingClientRect();
  const k = uiScale() || 1;
  const below = (window.innerHeight - r.bottom) / k - 12;
  const above = r.top / k - 12;
  const up = below < want && above > below;
  return { up, max: Math.max(96, Math.min(want, up ? above : below)) };
}

/** Scrolls `box` (only) so that `el`, one of its rows, is in view. */
function scrollWithin(box: HTMLElement | null, el: Element | null | undefined): void {
  if (!box || !(el instanceof HTMLElement)) return;
  if (el.offsetTop < box.scrollTop) box.scrollTop = el.offsetTop;
  else if (el.offsetTop + el.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = el.offsetTop + el.offsetHeight - box.clientHeight;
}

/**
 * Android: a sheet over everything (outside the page, so nothing in the page clips or moves it), from the bottom
 * or, with side "right", a panel from the right. The page behind is blurred. It slides away on close, can be pulled
 * away (down, or to the right), and closes with the back button. `children` gets the closing function, so a choice
 * can slide the sheet away before it acts.
 */
export function MobileSheet({ label, onClose, children, className, side = 'bottom' }: { label: string; onClose: () => void; children: (close: () => void) => ReactNode; className?: string; side?: 'bottom' | 'right' }) {
  const [closing, setClosing] = useState(false);
  const [pull, setPull] = useState(0);
  const [pulling, setPulling] = useState(false);
  const drag = useRef<{ id: number; x0: number; y0: number; t0: number; on: boolean | null } | null>(null);
  const done = useRef(false);
  const right = side === 'right';
  const close = (): void => { if (done.current) return; done.current = true; setClosing(true); window.setTimeout(onClose, right ? 260 : 220); };
  useBack(true, close);
  const down = (e: React.PointerEvent<HTMLElement>): void => {
    if (drag.current) return;
    drag.current = { id: e.pointerId, x0: e.clientX, y0: e.clientY, t0: e.timeStamp, on: right ? null : true };
    if (!right) { e.currentTarget.setPointerCapture(e.pointerId); setPulling(true); }
  };
  const move = (e: React.PointerEvent<HTMLElement>): void => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x0;
    const dy = e.clientY - d.y0;
    if (d.on === null) {
      // the panel: a sideways pull to the right takes it; anything else is left to scrolling
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      d.on = dx > 0 && Math.abs(dx) > Math.abs(dy) * 1.2;
      if (!d.on) { drag.current = null; return; }
      e.currentTarget.setPointerCapture(e.pointerId);
      setPulling(true);
    }
    setPull(Math.max(0, right ? dx : dy));
  };
  const up = (e: React.PointerEvent<HTMLElement>): void => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (!d.on) return;
    setPulling(false);
    const dist = Math.max(0, right ? e.clientX - d.x0 : e.clientY - d.y0);
    if (dist > 90 || (dist / Math.max(1, e.timeStamp - d.t0) > 0.5 && dist > 24)) close(); else setPull(0);
  };
  const pullStyle = pull && !closing ? { transform: right ? `translateX(${pull}px)` : `translateY(${pull}px)` } : undefined;
  return createPortal(
    <div className={`overlay m-sheet-wrap ${right ? 'm-drawer-wrap' : ''} ${closing ? 'closing' : ''}`} onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      {right ? (
        <div className={`m-drawer ${className || ''} ${pulling ? 'pulling' : ''}`} role="dialog" aria-modal="true" aria-label={label} style={pullStyle}
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          <div className="m-drawer-head"><b>{label}</b><button type="button" className="btn ghost icon-only" aria-label={t('pushClose')} onClick={close}>{Ico.x}</button></div>
          {children(close)}
        </div>
      ) : (
        <div className={`m-sheet ${className || ''} ${pulling ? 'pulling' : ''}`} role="dialog" aria-modal="true" aria-label={label} style={pullStyle}>
          <div className="m-sheet-grip" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}><i /></div>
          {children(close)}
        </div>
      )}
    </div>,
    document.querySelector('.app') ?? document.body,
  );
}

/** Android: a few commands in a sheet (in place of a drop-down menu). */
export function ChoiceSheet({ label, onClose, items }: { label: string; onClose: () => void; items: { label: string; run: () => void; disabled?: boolean; icon?: ReactNode }[] }) {
  return (
    <MobileSheet label={label} onClose={onClose} className="m-choices">
      {(shut) => (
        <>
          {label && <div className="m-sheet-title">{label}</div>}
          <div className="m-choice-list" role="menu">
            {items.map((it) => (
              <button key={it.label} type="button" role="menuitem" className="m-choice" disabled={it.disabled} onClick={() => { shut(); window.setTimeout(it.run, 120); }}>
                {it.icon && <span className="m-choice-ico">{it.icon}</span>}<span className="ellipsis">{it.label}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </MobileSheet>
  );
}

export interface SelectOption<T extends string> { value: T; label: string }
/**
 * A chooser in the style of the rest of the interface (the system's own list does not follow it).
 * `variant` "row" is a property row of the sidebar with `lead` as its label; "box" is a bordered field.
 * `actions` are extra commands under the options.
 */
export function Select<T extends string>({ value, options, onChange, label, variant, lead, placeholder, actions, tour }: {
  value: T | undefined; options: SelectOption<T>[]; onChange: (v: T) => void; label: string; variant: 'row' | 'box';
  lead?: ReactNode; placeholder?: string; actions?: { label: string; run: () => void }[]; tour?: string;
}) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState({ up: false, max: 320 });
  const [active, setActive] = useState(-1);
  const wrap = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const extra = actions || [];
  const count = options.length + extra.length;
  const current = options.find((o) => o.value === value);
  const close = (): void => { if (list.current?.contains(document.activeElement)) button.current?.focus(); setOpen(false); };
  useDismiss(open && !isMobile, wrap, close);
  const show = (): void => {
    setPlace(popPlace(wrap.current!, Math.min(320, count * 28 + (extra.length ? 9 : 0) + 8)));
    setActive(options.findIndex((o) => o.value === value));
    setOpen(true);
  };
  useEffect(() => {
    if (!open) return;
    list.current?.focus();
    scrollWithin(list.current, list.current?.querySelector('[aria-selected="true"]'));
  }, [open]);
  const run = (i: number): void => {
    close();
    if (i < options.length) { if (options[i].value !== value) onChange(options[i].value); } else extra[i - options.length]?.run();
  };
  const move = (to: number): void => {
    if (count === 0) return;
    const i = Math.max(0, Math.min(count - 1, to));
    setActive(i);
    scrollWithin(list.current, list.current?.children[i + (i >= options.length && extra.length ? 1 : 0)]);
  };
  const onKey = (e: React.KeyboardEvent): void => {
    if (e.key === 'ArrowDown') move(active + 1);
    else if (e.key === 'ArrowUp') move(active < 0 ? count - 1 : active - 1);
    else if (e.key === 'Home') move(0);
    else if (e.key === 'End') move(count - 1);
    else if (e.key === 'Enter' || e.key === ' ') { if (active >= 0) run(active); }
    else if (e.key === 'Tab') close();
    else return;
    e.preventDefault();
  };
  if (isMobile) {
    // a phone: the choices in a sheet from the bottom
    return (
      <div className={`sel ${variant} ${open ? 'open' : ''}`} ref={wrap} data-tour={tour}>
        <button type="button" className="sel-btn" aria-haspopup="dialog" aria-expanded={open} aria-label={label} onClick={() => setOpen(true)}>
          {lead}
          <span className={`sel-value ${current ? '' : 'muted'}`}><span className="ellipsis">{current ? current.label : placeholder || ''}</span>{Ico.updown}</span>
        </button>
        {open && (
          <MobileSheet label={label} onClose={() => setOpen(false)} className="m-choices">
            {(shut) => (
              <>
                <div className="m-sheet-title">{label}</div>
                <div className="m-choice-list" role="listbox" aria-label={label}>
                  {options.map((o) => (
                    <button key={o.value} type="button" role="option" aria-selected={o.value === value} className={`m-choice ${o.value === value ? 'on' : ''}`}
                      onClick={() => { shut(); if (o.value !== value) window.setTimeout(() => onChange(o.value), 120); }}>
                      <span className="ellipsis">{o.label}</span>{o.value === value && Ico.check}
                    </button>
                  ))}
                  {extra.length > 0 && <div className="pop-sep" role="separator" />}
                  {extra.map((a) => (
                    <button key={a.label} type="button" className="m-choice action" onClick={() => { shut(); window.setTimeout(a.run, 120); }}><span className="ellipsis">{a.label}</span></button>
                  ))}
                </div>
              </>
            )}
          </MobileSheet>
        )}
      </div>
    );
  }
  return (
    <div className={`sel ${variant} ${open ? 'open' : ''}`} ref={wrap} data-tour={tour}>
      <button
        type="button" className="sel-btn" ref={button} aria-haspopup="listbox" aria-expanded={open} aria-label={label}
        onClick={() => (open ? close() : show())} onKeyDown={(e) => { if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); show(); } }}
      >
        {lead}
        <span className={`sel-value ${current ? '' : 'muted'}`}><span className="ellipsis">{current ? current.label : placeholder || ''}</span>{Ico.updown}</span>
      </button>
      {open && (
        <div className={`pop ${place.up ? 'up' : 'down'}`} role="listbox" aria-label={label} tabIndex={-1} ref={list} style={{ maxHeight: place.max }} onKeyDown={onKey}>
          {options.map((o, i) => (
            <button key={o.value} type="button" role="option" aria-selected={o.value === value} tabIndex={-1} className={`pop-item ${i === active ? 'active' : ''}`} onMouseMove={() => { if (active !== i) setActive(i); }} onClick={() => run(i)}>
              <span className="ellipsis">{o.label}</span>{o.value === value && Ico.check}
            </button>
          ))}
          {extra.length > 0 && <div className="pop-sep" role="separator" />}
          {extra.map((a, i) => (
            <button key={a.label} type="button" tabIndex={-1} className={`pop-item ${options.length + i === active ? 'active' : ''}`} onMouseMove={() => { if (active !== options.length + i) setActive(options.length + i); }} onClick={() => run(options.length + i)}>
              <span className="ellipsis">{a.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** A small "i" that shows a note while the pointer is on it (or it has the keyboard focus). */
export function Hint({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="hint" tabIndex={0} role="note" aria-label={label}>
      {Ico.info}
      <span className="hint-pop" role="tooltip">{children}</span>
    </span>
  );
}

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="toasts">
      {toasts.map((x) => (
        <div key={x.id} className={`toast ${x.kind}`} role="status">
          <span className="toast-text">{x.text}</span>
          {x.action && <button className="toast-action" onClick={() => { x.action!.run(); dismissToast(x.id); }}>{x.action.label}</button>}
          <button className="toast-x" aria-label="close" onClick={() => dismissToast(x.id)}>{Ico.x}</button>
        </div>
      ))}
    </div>
  );
}

/**
 * The phone app: a line too long for its row slides sideways under the finger, keeps going a little when let go
 * and, past either end, gives way like rubber and springs back. Vertical drags still scroll the dialog.
 */
export function SwipeLine({ text }: { text: string }) {
  const box = useRef<HTMLLIElement>(null);
  const inner = useRef<HTMLSpanElement>(null);
  const m = useRef({ x: 0, v: 0, min: 0, raf: 0, drag: false, id: -1, sx: 0, sy: 0, x0: 0, lt: 0, lx: 0, axis: '' as '' | 'x' | 'y' });
  const [more, setMore] = useState({ l: false, r: false });

  const draw = (): void => {
    const s = m.current;
    if (inner.current) inner.current.style.transform = `translate3d(${s.x}px,0,0)`;
    const l = s.x < -1, r = s.x > s.min + 1;
    setMore((o) => (o.l === l && o.r === r ? o : { l, r }));
  };
  const measure = (): void => {
    const b = box.current, i = inner.current;
    if (!b || !i) return;
    const pad = 20;
    m.current.min = Math.min(0, b.clientWidth - pad - i.scrollWidth);
    m.current.x = Math.max(m.current.min, Math.min(0, m.current.x));
    draw();
  };
  useLayoutEffect(() => {
    measure();
    const ro = new ResizeObserver(measure);
    if (box.current) ro.observe(box.current);
    return () => { ro.disconnect(); cancelAnimationFrame(m.current.raf); };
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps

  // past an end the row gives way less and less (rubber), as iOS lists do
  const rubber = (over: number): number => { const d = 120; return (over * d) / (d + Math.abs(over)) * 0.9; };
  const settle = (): void => {
    const s = m.current;
    let last = performance.now();
    const step = (now: number): void => {
      const dt = Math.min(32, now - last) / 16.67;
      last = now;
      const lo = s.min, hi = 0;
      if (s.x > hi || s.x < lo) {
        // a spring back to the end, a little underdamped: it overshoots a hair and settles (the bounce)
        const target = s.x > hi ? hi : lo;
        const k = 0.085, c = 0.42;
        s.v += (k * (target - s.x) - c * s.v) * dt;
        const before = s.x - target;
        s.x += s.v * dt;
        // back at the end: it rests there (it does not drift on into the row)
        if (Math.sign(s.x - target) !== Math.sign(before)) { s.x = target; s.v = 0; draw(); return; }
      } else {
        s.v *= Math.pow(0.95, dt);
        s.x += s.v * dt;
        if (s.x > hi || s.x < lo) s.v *= 0.6; // crossing an end with speed: it runs past, then springs back
      }
      draw();
      const inside = s.x <= hi + 0.3 && s.x >= lo - 0.3;
      if (Math.abs(s.v) < 0.03 && inside) { s.x = Math.max(lo, Math.min(hi, s.x)); s.v = 0; draw(); return; }
      s.raf = requestAnimationFrame(step);
    };
    cancelAnimationFrame(s.raf);
    s.raf = requestAnimationFrame(step);
  };

  return (
    <li
      ref={box}
      className={`swipe-line ${more.l ? 'more-l' : ''} ${more.r ? 'more-r' : ''}`}
      onPointerDown={(e) => {
        const s = m.current;
        if (s.min === 0) return; // it fits
        cancelAnimationFrame(s.raf);
        s.drag = true; s.id = e.pointerId; s.sx = e.clientX; s.sy = e.clientY; s.x0 = s.x; s.v = 0; s.axis = '';
        s.lt = performance.now(); s.lx = e.clientX;
      }}
      onPointerMove={(e) => {
        const s = m.current;
        if (!s.drag || e.pointerId !== s.id) return;
        const dx = e.clientX - s.sx, dy = e.clientY - s.sy;
        if (!s.axis) {
          if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
          s.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
          if (s.axis === 'x') (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        }
        if (s.axis !== 'x') return;
        let x = s.x0 + dx;
        if (x > 0) x = rubber(x); else if (x < s.min) x = s.min + rubber(x - s.min);
        const now = performance.now();
        const dt = Math.max(1, now - s.lt) / 16.67;
        s.v = 0.6 * s.v + 0.4 * ((e.clientX - s.lx) / dt);
        s.lt = now; s.lx = e.clientX;
        s.x = x;
        draw();
      }}
      onPointerUp={(e) => { const s = m.current; if (!s.drag || e.pointerId !== s.id) return; s.drag = false; if (s.axis === 'x') settle(); }}
      onPointerCancel={() => { const s = m.current; s.drag = false; settle(); }}
    >
      <span ref={inner} className="swipe-line-text">{text}</span>
    </li>
  );
}

export function ConfirmDialog() {
  const c = useStore((s) => s.confirm);
  useEffect(() => {
    if (!c) return;
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') answerConfirm(false); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [c]);
  if (!c) return null;
  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) answerConfirm(false); }}>
      <div className="dialog confirm" role="alertdialog" aria-modal="true">
        <h3>{c.title}</h3>
        {c.lines.length > 0 && <ul className={`dialog-lines ${c.warn ? '' : 'last'}`}>{c.lines.map((l) => (isMobile ? <SwipeLine key={l} text={l} /> : <li key={l}>{l}</li>))}</ul>}
        {c.warn && <p className="dialog-warn">{c.warn}</p>}
        {c.reset && (
          <div className="dialog-reset" role="note">
            <b>{t('resetNoteTitle')}</b>
            <span>{t('resetNoteBody')}</span>
            <span className="dialog-reset-path">{t('resetNotePath')}</span>
          </div>
        )}
        <div className="dialog-actions">
          {/* writing the official firmware: Cancel has the focus, the red button must be clicked */}
          <button className="btn" autoFocus={!!c.reset} onClick={() => answerConfirm(false)}>{t('cancel')}</button>
          <button className={c.reset ? 'btn danger-solid' : 'btn primary'} autoFocus={!c.reset} onClick={() => answerConfirm(true)}>{c.ok}</button>
        </div>
      </div>
    </div>
  );
}

export function Busy() {
  const busy = useStore((s) => s.busy);
  if (!busy) return null;
  return <div className="overlay busy"><div className="busy-pill"><span className="spinner" />{busy}</div></div>;
}
