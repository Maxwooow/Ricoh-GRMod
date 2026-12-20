// SPDX-License-Identifier: GPL-2.0-only
/**
 * White balance per look on GR III / IIIx (round 10, with films): each look remembers the still white
 * balance it was last used with and gets it back when it is chosen again. The code is films.c built
 * with -DWB_PER_LOOK (films-wb-native.ts, written by tools/gr3x/gen_films.py --wb); its hooks are in
 * films-r10.ts. GR III 2.10 / 2.20 / 2.21 and GR IIIx 1.60 / 1.70 / 1.71: the module is compiled per release
 * (tools/gr3x170, tools/gr3x171), the hooks go through the address table.
 */
export function gr3xWbPerLookOffered(): boolean {
  return true;
}
