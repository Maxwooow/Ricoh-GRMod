// SPDX-License-Identifier: GPL-2.0-only
/**
 * The names of icons, by the camera's language.
 *
 * 46 of the theme's icons have a Simplified Chinese caption drawn into some of their images. For the badges (the Image Control
 * looks, Halo) install.ts registers both images: the abbreviation under the icon's name, the Chinese one under CAPTIONED + name.
 * An icon table then is
 *
 *     [rows of the captioned icons] [every row, caption-free] [0]
 *
 * and a lookup, which takes the first row that fits, starts at the first part when the camera is set to Simplified Chinese and
 * at the second in every other language. The language is asked at each draw, with the calls StringView::Draw makes for its text,
 * so the icons follow Language/言語 as the texts do; nothing is stored and there is no option.
 *
 * Cross Processing's badge, "Random" in the theme, is drawn again in both (neutral-icons.ts, crossImage).
 *
 * The other icons (focus, AF.C, flash, metering, white balance, drive, Touch AF, Outdoor View Setting) are the pictogram alone in every language, and in the ADJ, Fn and
 * Image Control wheels and on the white balance and drive pages the item's own name (the camera's string, its font) is drawn
 * beside it (installCaptions, wheel.ts).
 */
import {Patch,expectWord,u32le,NATIVE_TEXT_ROOTS,TEXT_CATALOG} from '../build';
import {branchWord} from '../arm';
import {installTexts} from '../datestamp-menu';
import {LANGS,NAME_TABLE_RTOS_OFFSETS} from '../../names';
import {adr,adrHex} from '../../target';
export const CAPTIONED='zh-CN:';
/** The canvas the theme's icons are drawn on. The captioned images were cut off below their ink (32 to 35 rows), and an image is
 * centred in its row by its height, so they came out 1.5 to 4 px low: install.ts gives them their rows back. */
export const ICON_CANVAS_H=40;
/** The program's text row of Simplified Chinese (viewmenu.ts, CHINESE_FLASH). */
const ZH_CN_ROW=19;
/** The assets as Simplified Chinese has them, and the icons that differ. */
export function captionedAssets<T>(assets:Record<string,T>):{assets:Record<string,T>;icons:Set<number>}{
 const own=Object.entries(assets).filter(([n])=>n.startsWith(CAPTIONED)).map(([n,a])=>[n.slice(CAPTIONED.length),a] as const);
 return{assets:{...assets,...Object.fromEntries(own)},icons:new Set(own.map(([n])=>Number(/^icon-(\d+)-/.exec(n)![1])))};
}
type Emit=(name:string,text:string)=>number;
/**
 * camera_text_row: r0 = the text row of the camera's language (0..20). An ordinary function.
 * rows_for_language: r2 = the captioned rows, r3 = every row -> r2 = where to start. Keeps r0, r1, ip, lr.
 */
export function installRowsForLanguage(patch:Patch,emit:Emit):{textRow:number;rowsForLanguage:number}{
 const SETTINGS=adr(0x532406a4),LANGUAGE=adr(0x5324216c),ROW=adr(0x53595ac8),STRING_DRAW=adr(0x53596774);
 // StringView::Draw: +0x44 its language (a view without one of its own: the camera's), +0x48 the text row of that language.
 const viewLanguage=(()=>{const w=patch.word(STRING_DRAW+0x44);return(STRING_DRAW+0x4c+(((w&0xffffff)^0x800000)-0x800000)*4)>>>0;})();
 expectWord(patch,STRING_DRAW+0x48,branchWord(STRING_DRAW+0x48,ROW,14,true));
 [branchWord(viewLanguage+0x48,SETTINGS,14,true),branchWord(viewLanguage+0x4c,LANGUAGE,14,true),0xe5903000,0xe5933008,0xe12fff33].forEach((w,i)=>expectWord(patch,viewLanguage+0x48+4*i,w));
 // The row number is the program's; its text table must be the one of zh-CN.
 const roots=new DataView(patch.readMapped(NATIVE_TEXT_ROOTS,LANGS.length*4).buffer),base=Math.min(...LANGS.map((_,l)=>roots.getUint32(l*4,true))),tables=Math.min(...NAME_TABLE_RTOS_OFFSETS);
 if(roots.getUint32(ZH_CN_ROW*4,true)-base!==NAME_TABLE_RTOS_OFFSETS[LANGS.indexOf('zh-CN')]-tables)throw new Error('theme: Simplified Chinese is not text row '+ZH_CN_ROW);
 const textRow=emit('camera_text_row',`push {r4,lr}
  bl #${adrHex(0x532406a4)}; bl #${adrHex(0x5324216c)}; ldr r3,[r0]; ldr r3,[r3,#8]; mov lr,pc; bx r3
  bl #${adrHex(0x53595ac8)}; pop {r4,pc}`);
 return{textRow,rowsForLanguage:emit('rows_for_language',`push {r0,r1,r2,r3,ip,lr}
  bl #${textRow}; cmp r0,#${ZH_CN_ROW}
  pop {r0,r1,r2,r3,ip,lr}; movne r2,r3; bx lr`)};
}
/**
 * The name of what an icon stands for: [icon, text number, its English]. The pairs are the camera's own: each settings function
 * has a method value -> icon and one value -> text (focus 1.21 0x533908f0 / 0x5338f200, AF.C 0x53390b14 / 0x5338f3f0, metering
 * 0x53390b78 / 0x5338f470, flash 0x53390bd8 / 0x5338f4b0, white balance 0x53390cc8 / 0x5338f570).
 */
export const CAPTION_TEXTS:readonly (readonly [number,number,string])[]=[
 [356,48,'Auto-area AF'],[38,49,'Auto-area AF (Center)'],[87,50,'Zone Select AF'],[362,51,'Select AF'],[360,52,'Pinpoint AF'],
 [364,53,'Tracking AF'],[357,54,'Continuous AF'],[355,57,'AF'],[359,55,'MF'],[363,56,'Snap'],[490,83,'Focus-priority'],
 [599,120,'Multi-segment'],[597,121,'Center-weighted'],[600,122,'Spot'],[598,123,'Highlight-weighted'],
 [337,134,'Flash On'],[339,135,'Flash On+Red-eye'],[206,136,'Slow-speed Sync'],[205,137,'Slow Sync+Red-eye'],
 [213,166,'Auto White Balance'],[214,167,'Auto WB (Warmth Pri.)'],[215,168,'Auto WB (White Pri.)'],[219,169,'Daylight'],[225,170,'Shade'],
 [216,171,'Cloudy'],[220,172,'Fl. - Daylight Color'],[222,173,'Fl. - Daylight White'],[223,174,'Fl. - Cool White'],[221,175,'Fl. - Warm White'],
 [226,176,'Tungsten'],[224,178,'Manual White Balance'],[217,179,'Color Temperature'],
 // Drive (the same two methods, 1.21 0x533910b0 / 0x5338f818), Touch AF and Outdoor View Setting (as in their setting lists)
 [164,190,'Single Frame Shooting'],[173,191,'Continuous Shooting'],[671,192,'Bracketing'],[673,193,'Multi-exposure'],[672,194,'Interval Shooting'],[674,195,'Interval Composite'],
 [472,593,'AF Point'],[473,594,'AF Point+Focus'],[474,595,'AF Point+Focus+Shoot'],[57,74,'Full Press Snap'],[471,2,'Off'],
 [402,3,'Auto'],[401,936,'+2'],[400,937,'+1'],[399,2,'Off'],[397,938,'-1'],[398,939,'-2'],
];
/** Outdoor View Setting's steps have no text in the camera, only the number in the icon: the same number in every language, in text numbers that
 * neither the camera nor an addition has. */
const STEP_TEXTS:readonly (readonly [number,string])[]=[[936,'+2'],[937,'+1'],[938,'-1'],[939,'-2']];
/** Icons that are a word: no text where the camera's name is that word ("MF MF"). */
const WORDS:Record<number,string>={359:'MF',363:'Snap'};
/** The two flash modes that Flash TTL renames (viewmenu.ts, TTL_FLASH_TEXTS): their number is checked, their words are the option's. */
const RENAMED=new Set([135,137]);
/** Text size, and where it starts from the icon's left edge (the pictograms' canvas is 40 wide). Japanese is 20: its font has no
 * whole 優 (Auto WB, Warmth Priority) below that; every name of the other 20 languages is whole at 18. The neighbours' icons are drawn 2 px high on their canvas: so is their text. */
export const CAPTION_FONT=18,CAPTION_FONT_JA=20,CAPTION_X=44,CAPTION_LIFT=2;
/** The wheel's widest list with a text caption. The longest name, 赤目軽減スローシンクロ (220 px), needs 316. */
export const CAPTION_LIST_WIDTH=320;
const JA_ROW=0;
export interface Captions {width:number;draw:number;table:number;count:number}
/**
 * caption_width: r0 = icon number -> r0 = the width of its name in the camera's language, 0 when it has none.
 * caption_draw: r0 = the icon view, r1 = the surface, r2 = steps from the selected row: the name beside the icon, in the ink
 * the wheel gives its text rows. The text is a StringView on the stack, as Handheld Night's (handnight.ts).
 */
export function installCaptions(patch:Patch,emit:Emit,textRow:number,textHelper:number):Captions{
 const read=(row:number,id:number)=>{
  const at=patch.word(patch.word(TEXT_CATALOG+row*4)+id*4);if(!at)return'';
  const d=new DataView(patch.readMapped(at,8).buffer),n=(d.getUint32(0,true)&255)-1;
  return new TextDecoder('utf-16le').decode(patch.readMapped(d.getUint32(4,true),2*n));
 };
 installTexts(patch,STEP_TEXTS.map(([id,text])=>({id,names:LANGS.map(()=>text)})));
 const rows=CAPTION_TEXTS.flatMap(([icon,id,english])=>{
  if(!RENAMED.has(id)&&read(1,id)!==english)throw new Error(`theme: text ${id} is not "${english}"`);
  let mask=0;for(let l=0;l<LANGS.length;l++)if(read(l,id)!==''&&read(l,id)!==WORDS[icon])mask|=1<<l;
  return[icon,id,mask>>>0];
 });
 const table=patch.append(u32le([...rows,0,0,0]),4);
 // r0 = icon -> r0 = its text or 0, r3 = the size
 const id=emit('caption_text',`push {r4,r5,r6,lr}; mov r4,r0; bl #${textRow}; mov r5,r0; mov r1,r0; movw r2,#${table&65535}; movt r2,#${table>>>16}
  loop: ldr r3,[r2]; cmp r3,#0; beq none; cmp r3,r4; beq found; add r2,r2,#12; b loop
  found: ldr r3,[r2,#8]; bit: cmp r1,#0; beq test; mov r3,r3,lsr #1; sub r1,r1,#1; b bit
  test: tst r3,#1; beq none; ldr r0,[r2,#4]; cmp r5,#${JA_ROW}; moveq r3,#${CAPTION_FONT_JA}; movne r3,#${CAPTION_FONT}; pop {r4,r5,r6,pc}
  none: mov r0,#0; pop {r4,r5,r6,pc}`);
 // r0 = 0x110 bytes, r1 = text, r2 = ink, r3 = size -> r0 = its width
 const view=emit('caption_view',`push {r4,r5,r6,r7,ip,lr}; sub sp,sp,#8; mov r4,r0; mov r5,r1; mov r6,r2; mov r7,r3
  mov r0,#${ICON_CANVAS_H}; str r0,[sp]; mov r0,r4; mov r1,#0; mov r2,#0; mov r3,#400; bl #${adrHex(0x53596018)}
  strh r5,[r4,#0xea]; mov r0,r4; mov r1,r7; mov r2,r6; mov r3,#0; bl #${textHelper}
  add sp,sp,#8; pop {r4,r5,r6,r7,ip,pc}`);
 const width=emit('caption_width',`push {r4,lr}; bl #${id}; cmp r0,#0; beq end; mov r1,r0; sub sp,sp,#0x110; mov r0,sp; mov r2,#232; bl #${view}; add sp,sp,#0x110; end: pop {r4,pc}`);
 const draw=emit('caption_draw',`push {r4,r5,r6,lr}; mov r4,r0; mov r5,r1; mov r6,r2; ldrb r0,[r4,#0x9e]; cmp r0,#0; beq end
  ldrh r0,[r4,#0xea]; bl #${id}; cmp r0,#0; beq end; mov r1,r0; sub sp,sp,#0x110; mov r0,sp; cmp r6,#0; moveq r2,#241; addne r2,r6,#231; bl #${view}
  ldr r0,[r4,#0x38]; subs r0,r0,#${CAPTION_X}; ble free; str r0,[sp,#0x38]
  ldr r0,[r4,#0x30]; add r0,r0,#${CAPTION_X}; str r0,[sp,#0x30]; ldr r0,[r4,#0x34]; cmp r6,#0; subne r0,r0,#${CAPTION_LIFT}; str r0,[sp,#0x34]; ldr r0,[r4,#0x3c]; str r0,[sp,#0x3c]
  ldr r0,[r4,#0x64]; str r0,[sp,#0x64]; ldr r0,[r4,#0x68]; str r0,[sp,#0x68]; ldr r0,[r4,#0x6c]; str r0,[sp,#0x6c]; ldr r0,[r4,#0x70]; str r0,[sp,#0x70]
  mov r0,sp; mov r1,r5; bl #${adrHex(0x53596774)}
  free: add sp,sp,#0x110; end: pop {r4,r5,r6,pc}`);
 return{width,draw,table,count:rows.length/3};
}
