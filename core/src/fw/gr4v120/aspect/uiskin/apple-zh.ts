// SPDX-License-Identifier: GPL-2.0-only
/**
 * The added looks' Simplified Chinese names, as iOS Style draws them (the Styles strip, apple-panels.ts; the Customize page's
 * title in aptouch.c, unused while the panel's CUSTOMIZE opens the camera's page) with apple-font-v-zh (apple-data3.ts).
 *
 * Read from the camera's text table as slots.ts wrote it (installExtraSlots runs before the theme): an added look whose text in
 * the Simplified Chinese row (ZH_ROW) is not the English row's has a Chinese name. Fails when the font lacks a character of
 * one, so a name is never drawn with holes. slots.ts writes the same name in every row, so none has one until a look is given
 * a Chinese name of its own.
 *
 * No such font ships: a build that gives an added look a Chinese name supplies apple-font-v-zh (an APPLE3_VFONTS entry with
 * its atlas among APPLE3_IMAGES) holding that name's characters. Without one, a Chinese name fails the build here.
 */
import {Patch,TEXT_CATALOG} from '../build';
import {extraTextId,MAX_EXTRA_SLOTS} from '../slots';
import {APPLE_VTEXT_MAX_UNITS} from './apple-blit';
import {APPLE3_VFONTS} from './apple-data3';

export const APPLE_ZH_FONT='apple-font-v-zh';
/** The camera's Simplified Chinese row of the text table (row 1 is English). */
const ZH_ROW=19;

export interface AppleZhName{k:number;text:number;address:number;name:string}

export function appleZhNames(p:Patch):AppleZhName[]{
 const font=APPLE3_VFONTS[APPLE_ZH_FONT];
 const has=new Set(font?font.glyphs.map(g=>g.cp):[]);
 const row=(l:number)=>p.word(TEXT_CATALOG+l*4);
 const out:AppleZhName[]=[];
 for(let k=0;k<MAX_EXTRA_SLOTS;k++){
  const id=extraTextId(k),en=p.word(row(1)+id*4),zh=p.word(row(ZH_ROW)+id*4);
  if(!zh||zh===en)continue;
  const units=p.read(zh,1)[0],at=p.word(zh+4),raw=p.read(at,units*2);
  let name='';
  for(let i=0;i<units;i++){
   const c=raw[2*i]|raw[2*i+1]<<8;if(!c)break;
   if(!has.has(c))throw new Error(`apple zh: added look ${k}: ${font?APPLE_ZH_FONT+' has':'no '+APPLE_ZH_FONT+' ships, so'} no ${JSON.stringify(String.fromCharCode(c))}`);
   name+=String.fromCharCode(c);
  }
  if(!name||name.length>APPLE_VTEXT_MAX_UNITS)throw new Error(`apple zh: added look ${k}: a Chinese name of ${name.length} units`);
  out.push({k,text:id,address:at,name});
 }
 return out;
}
