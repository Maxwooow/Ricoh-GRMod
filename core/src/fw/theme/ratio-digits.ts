// SPDX-License-Identifier: GPL-2.0-only
/** Host-side coverage for the Modern theme's 60 x 40 ratio label. No system fonts
 * or canvas required (the firmware builder also runs in a web worker). Stroke
 * centres are in a 12 x 16 cell. Separate paths make dots and crossbars. */
const strokes: Record<string, number[][]> = {
  '0': [[6,1, 4,1.4, 2.6,3, 1.9,5.4, 1.9,10.6, 2.6,13, 4,14.6, 6,15, 8,14.6, 9.4,13, 10.1,10.6, 10.1,5.4, 9.4,3, 8,1.4, 6,1]],
  '1': [[1.5,4.2, 5.5,1, 5.5,15]],
  '2': [[2,4.4, 2.7,2.6, 4,1.4, 6,1, 8,1.4, 9.4,2.6, 10,4.3, 9.7,6, 8.6,7.8, 1.8,15, 10.3,15]],
  '3': [[2,4, 2.8,2.4, 4,1.4, 6,1, 8.1,1.4, 9.5,2.8, 9.8,4.6, 9.2,6.2, 7.4,7.5, 5.3,7.7],
        [6.2,7.7, 8.4,8.2, 9.9,9.4, 10.4,11.5, 9.8,13.1, 8.2,14.5, 6,15, 3.9,14.6, 2.4,13.5, 1.7,12]],
  '4': [[8.3,15, 8.3,1, 7.6,1, 1.2,10.8, 10.8,10.8]],
  '5': [[9.5,1, 2.9,1, 2.3,8, 3.8,6.9, 5.9,6.4, 8.1,6.9, 9.6,8.3, 10.2,10.5, 9.7,12.8, 8.1,14.4, 6,15, 3.8,14.6, 2.4,13.4, 1.8,12.1]],
  '6': [[9.6,3.9, 8.5,2, 6.4,1, 4,1.6, 2.7,3.2, 1.9,6, 1.9,10.3, 2.5,12.8, 4,14.5, 6,15, 8,14.6, 9.6,13, 10.2,10.8, 9.7,8.5, 8.1,6.9, 6,6.4, 3.8,7, 2,9.2]],
  '7': [[1.7,1, 10.3,1, 4.1,15]],
  '8': [[6,7.6, 3.9,6.9, 2.5,5.5, 2.3,3.6, 3.4,1.9, 6,1, 8.6,1.9, 9.7,3.6, 9.5,5.5, 8.1,6.9, 6,7.6, 3.4,8.3, 1.9,10.1, 1.9,12.6, 3.4,14.3, 6,15, 8.6,14.3, 10.1,12.6, 10.1,10.1, 8.6,8.3, 6,7.6]],
  ':': [[3,6, 3,6], [3,14, 3,14]],
  '.': [[2.5,14, 2.5,14]],
};
strokes['9'] = strokes['6'].map((path) => path.map((v, i) => (i % 2 ? 16 : 12) - v));

const advance = (ch: string) => ch === '1' ? 8 : ch === ':' ? 6 : ch === '.' ? 5 : 12;

/** The caller uses ratioLabel(), which preserves e.g. 65:24 and shortens long fractions. */
export function ratioInk(label: string): Uint8Array {
  const width = [...label].reduce((w, c) => w + advance(c), 0);
  const scale = Math.min(1, 58 / width);
  const ink = new Uint8Array(60 * 40);
  let left = (60 - scale * width) / 2;
  for (const ch of label) {
    const radius = (ch === ':' || ch === '.' ? 1.55 : 1.08) * scale;
    for (const path of strokes[ch]) {
      for (let i = 2; i < path.length; i += 2) {
        const x0 = left + path[i-2] * scale, y0 = 20 + (path[i-1] - 8) * scale;
        const dx = (path[i] - path[i-2]) * scale, dy = (path[i+1] - path[i-1]) * scale;
        for (let y = 11; y < 29; y++) for (let x = Math.floor(left); x < Math.min(60, left + 13); x++) {
          const u = x + 0.5 - x0, v = y + 0.5 - y0;
          const t = Math.max(0, Math.min(1, (u * dx + v * dy) / (dx * dx + dy * dy || 1)));
          const coverage = radius + 0.5 - Math.hypot(u - t * dx, v - t * dy);
          const at = y * 60 + x;
          ink[at] = Math.max(ink[at], Math.round(255 * Math.min(1, coverage)));
        }
      }
    }
    left += advance(ch) * scale;
  }
  return ink;
}
