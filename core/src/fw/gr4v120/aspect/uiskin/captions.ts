// SPDX-License-Identifier: GPL-2.0-only
/**
 * Icons with a caption drawn into them, by the camera's language.
 *
 * 46 of the theme's icons have a Simplified Chinese caption in some states (the Image Control badges in the menu and the wheel;
 * the selected row of Focus, flash, white balance and metering). install.ts registers both: the caption-free image under the
 * icon's name, the captioned one under CAPTIONED + name. An icon table then is
 *
 *     [rows of the captioned icons] [every row, caption-free] [0]
 *
 * and a lookup, which takes the first row that fits, starts at the first part when the camera is set to Simplified Chinese and
 * at the second in every other language. The language is asked at each draw, with the calls StringView::Draw makes for its text,
 * so the icons follow Language/言語 as the texts do; nothing is stored and there is no option.
 */
import {Patch,expectWord,NATIVE_TEXT_ROOTS} from '../build';
import {branchWord} from '../arm';
import {LANGS,NAME_TABLE_RTOS_OFFSETS} from '../../names';
import {adr,adrHex} from '../../target';
export const CAPTIONED='zh-CN:';
/** The program's text row of Simplified Chinese (viewmenu.ts, CHINESE_FLASH). */
const ZH_CN_ROW=19;
/** The assets as Simplified Chinese has them, and the icons that differ. */
export function captionedAssets<T>(assets:Record<string,T>):{assets:Record<string,T>;icons:Set<number>}{
 const own=Object.entries(assets).filter(([n])=>n.startsWith(CAPTIONED)).map(([n,a])=>[n.slice(CAPTIONED.length),a] as const);
 return{assets:{...assets,...Object.fromEntries(own)},icons:new Set(own.map(([n])=>Number(/^icon-(\d+)-/.exec(n)![1])))};
}
/**
 * rows_for_language: r2 = the captioned rows, r3 = every row -> r2 = where to start. Keeps r0, r1, ip, lr.
 */
export function installRowsForLanguage(patch:Patch,emit:(name:string,text:string)=>number):number{
 const SETTINGS=adr(0x532406a4),LANGUAGE=adr(0x5324216c),ROW=adr(0x53595ac8),STRING_DRAW=adr(0x53596774);
 // StringView::Draw: +0x44 its language (a view without one of its own: the camera's), +0x48 the text row of that language.
 const viewLanguage=(()=>{const w=patch.word(STRING_DRAW+0x44);return(STRING_DRAW+0x4c+(((w&0xffffff)^0x800000)-0x800000)*4)>>>0;})();
 expectWord(patch,STRING_DRAW+0x48,branchWord(STRING_DRAW+0x48,ROW,14,true));
 [branchWord(viewLanguage+0x48,SETTINGS,14,true),branchWord(viewLanguage+0x4c,LANGUAGE,14,true),0xe5903000,0xe5933008,0xe12fff33].forEach((w,i)=>expectWord(patch,viewLanguage+0x48+4*i,w));
 // The row number is the program's; its text table must be the one of zh-CN.
 const roots=new DataView(patch.readMapped(NATIVE_TEXT_ROOTS,LANGS.length*4).buffer),base=Math.min(...LANGS.map((_,l)=>roots.getUint32(l*4,true))),tables=Math.min(...NAME_TABLE_RTOS_OFFSETS);
 if(roots.getUint32(ZH_CN_ROW*4,true)-base!==NAME_TABLE_RTOS_OFFSETS[LANGS.indexOf('zh-CN')]-tables)throw new Error('theme: Simplified Chinese is not text row '+ZH_CN_ROW);
 return emit('rows_for_language',`push {r0,r1,r2,r3,ip,lr}
  bl #${adrHex(0x532406a4)}; bl #${adrHex(0x5324216c)}; ldr r3,[r0]; ldr r3,[r3,#8]; mov lr,pc; bx r3
  bl #${adrHex(0x53595ac8)}; cmp r0,#${ZH_CN_ROW}
  pop {r0,r1,r2,r3,ip,lr}; movne r2,r3; bx lr`);
}
