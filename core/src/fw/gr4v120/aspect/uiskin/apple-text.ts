// SPDX-License-Identifier: GPL-2.0-only
/**
 * iOS Style theme: the camera's own live-view text (AsciiView, UTF-16 string at +0xF0) drawn in Inter
 * bitmap glyphs instead of the camera's font.
 *
 * Every style is one registered catalog image, a single-row strip of glyph cells (straight alpha,
 * cell width = advance, cells never overlap), and a table code unit -> {x in the strip, width,
 * advance} (APPLE_FONTS, apple-data.ts). installAppleText appends the tables and two
 * functions as one position-independent block: data first, then code; the code reaches the data
 * PC-relative and the camera's functions through pointers in the data (no absolute address and no
 * BL in the code), so the block's bytes do not depend on where it lands.
 *
 * measure  r0 = AsciiView*, r1 = style, r2 = code units to skip
 *          -> r0 = width in pixels (sum of the advances of the units after the skip; 0 when the
 *             string ends within the skip), or -1 when this text cannot be drawn here: view or
 *             string pointer 0, style unknown, skip > 32, more than 32 units after the skip, or a
 *             unit the style's table does not have. Only r0..r3, ip, lr and the flags change.
 * draw     r0 = canvas context (the surface a view's draw gets in r1: the camera's bitmap request
 *               takes it as is; its byte +2 must be 5 and +0x18 / +0x1A are its width / height)
 *          r1 = AsciiView*, r2 = x, r3 = y of the cell top (the strip's top row; the baseline is
 *          `top` rows below it, see the atlas / report), [sp] = style, [sp+4] = units to skip,
 *          [sp+8] = alignment 0 left / 1 centre / 2 right (x is the text's left edge / centre /
 *          right edge; centre: left = x - floor(width / 2)), [sp+12] = clip rectangle* {x, y, w, h}
 *          in surface pixels (0 = the surface only; it is always intersected with the surface).
 *          -> r0 = 1: drawn (every unit has a glyph; cells wholly outside the clip are not requested),
 *             r0 = 0: nothing requested; the caller draws the camera's own text instead. 0 when
 *             measure gives -1, the alignment is above 2, or the context is 0 or not format 5.
 *          One camera bitmap request per drawn glyph (the same 44-byte request and three calls as
 *          liveview.ts live_draw_asset): destination = the whole strip placed so the glyph's cell is
 *          at the pen position, request clip = cell & clip & surface; the camera copies from source
 *          (clip.x - dest.x, clip.y - dest.y), and skips source pixels whose alpha is 0 (it does not
 *          blend).
 * Both: AAPCS (r4..r11 kept, stack 8-byte aligned at every call out), integers only, the string is
 * read and never written, no state between calls.
 *
 * In an AsciiView's draw (slot +0x4C; r0 = view, r1 = surface): when the view draws (+0x9E visible,
 * +0xED and +0xF0 set), call draw with r0 = surface, r1 = view, x / y from the view's absolute frame
 * (+0x30 x, +0x34 y, +0x38 width, +0x3C height) and the view's absolute clip (+0x64) as the clip;
 * r0 = 1 -> finish through the views' base draw (0x535ab380: flags and the old rectangle, no text),
 * r0 = 0 -> the camera's AsciiView draw (0x53590c40) as before.
 */
import type {Patch} from '../build';
import {assembleWords,encodeImmediate,wordsToBytes} from '../arm';
import type {SkinAsset} from './runtime';
import {adr} from '../../target';

export const APPLE_TEXT_STYLE_NAMES=['v16w','v16y','s13g','s11g','r14w'] as const;
export type AppleTextStyle=typeof APPLE_TEXT_STYLE_NAMES[number];
/** Style name -> the style number measure and draw take. */
export const appleTextStyles:Readonly<Record<AppleTextStyle,number>>=Object.freeze({v16w:0,v16y:1,s13g:2,s11g:3,r14w:4});
/** draw's [sp+8]. */
/** At most this many code units are drawn (after the skip); the skip is at most this too. */
export const APPLE_TEXT_MAX_UNITS=32;
/** The registered catalog image of a style's strip. */
export const appleFontAsset=(style:AppleTextStyle):string=>`apple-font-${style}`;

export interface AppleFontGlyph{cp:number;x:number;w:number;adv:number}
export interface AppleFontAtlas{height:number;top:number;glyphs:readonly AppleFontGlyph[]}
export interface AppleTextStyleInfo{style:number;id:number;width:number;height:number;top:number;glyphs:number}
export interface AppleTextBlob{bytes:Uint8Array;codeOffset:number;styles:Record<AppleTextStyle,AppleTextStyleInfo>}
export interface AppleTextReport{measure:number;draw:number;data:number;length:number;styles:Record<AppleTextStyle,AppleTextStyleInfo>;symbols:Record<string,number>;regions:{name:string;address:number;length:number;purpose:string}[]}

const fail=(why:string):never=>{throw new Error('appleText: '+why);};
const int=(v:unknown,lo:number,hi:number):boolean=>typeof v==='number'&&Number.isInteger(v)&&v>=lo&&v<=hi;

/** The style tables as checked records, in style-number order. */
function styleTables(assets:Record<string,SkinAsset>,fonts:Readonly<Record<AppleTextStyle,AppleFontAtlas>>){
 return APPLE_TEXT_STYLE_NAMES.map(name=>{
  const a=assets[appleFontAsset(name)],f=fonts[name];
  if(!a)fail(`no registered image ${appleFontAsset(name)}`);
  if(!f)fail(`no glyph table for ${name}`);
  if(!int(a.id,1,0xffff)||!int(a.width,1,0xffff)||!int(a.height,1,255))fail(`${name}: image id / size out of range`);
  if(f.height!==a.height)fail(`${name}: table height ${f.height} is not the image's ${a.height}`);
  if(!int(f.top,0,f.height))fail(`${name}: top out of range`);
  if(!f.glyphs.length)fail(`${name}: no glyphs`);
  const glyphs=[...f.glyphs].sort((p,q)=>p.cp-q.cp);
  for(const [i,g] of glyphs.entries()){
   if(!int(g.cp,1,0xffff)||(g.cp>=0xd800&&g.cp<=0xdfff))fail(`${name}: code unit ${g.cp} out of range`);
   if(i&&glyphs[i-1].cp===g.cp)fail(`${name}: code unit ${g.cp} twice`);
   if(!int(g.x,0,0xffff)||!int(g.w,1,255)||g.adv!==g.w)fail(`${name}: glyph ${g.cp}: cell width must equal the advance (1..255)`);
   if(g.x+g.w>a.width)fail(`${name}: glyph ${g.cp} outside the ${a.width}px strip`);
  }
  const byX=[...glyphs].sort((p,q)=>p.x-q.x);
  for(let i=1;i<byX.length;i++)if(byX[i-1].x+byX[i-1].w>byX[i].x)fail(`${name}: cells ${byX[i-1].cp} and ${byX[i].cp} overlap`);
  return {name,asset:a,atlas:f,glyphs};
 });
}

/** The block (data, then code at codeOffset: measure at +0, draw at +4). Its bytes do not depend on its address. */
export function appleTextBlob(assets:Record<string,SkinAsset>,fonts:Readonly<Record<AppleTextStyle,AppleFontAtlas>>):AppleTextBlob{
 const tables=styleTables(assets,fonts),n=tables.length;
 // data: N, the camera's three bitmap-request functions, N records {id, width | height << 16, count,
 // glyphs offset}, then per style its glyphs sorted by code unit, 8 bytes each {cp | x << 16, w | adv << 8}.
 const words:number[]=[n,adr(0x5323d7f0),adr(0x5323da14),adr(0x53240038)];
 let at=16+16*n;
 for(const t of tables){words.push(t.asset.id,t.asset.width|t.asset.height<<16,t.glyphs.length,at);at+=8*t.glyphs.length;}
 for(const t of tables)for(const g of t.glyphs)words.push(g.cp|g.x<<16,g.w|g.adv<<8);
 // Code at D with (D + 16) a multiple of 64: `sub r0,pc,#(D+16)` at D+8 then always encodes.
 let codeOffset=words.length*4;while((codeOffset+16)%64)codeOffset+=4;
 if(encodeImmediate(codeOffset+16)===null)fail('glyph tables too large');
 while(words.length*4<codeOffset)words.push(0);
 const code=assembleWords(`
  b measure; b draw
  data_base: sub r0,pc,#${codeOffset+16}; bx lr

  // r0 = code unit, r1 = style record, r2 = data -> r0 = glyph record or 0 (binary search)
  glyph: push {r4,r5}
  ldr ip,[r1,#8]; ldr r1,[r1,#12]; add r1,r2,r1; mov r3,#0
  g_loop: cmp r3,ip; bhs g_none
  add r2,r3,ip; mov r2,r2,lsr #1
  add r4,r1,r2,lsl #3; ldrh r5,[r4]
  cmp r5,r0; beq g_found
  addlo r3,r2,#1
  movhi ip,r2
  b g_loop
  g_found: mov r0,r4; pop {r4,r5}; bx lr
  g_none: mov r0,#0; pop {r4,r5}; bx lr

  measure: push {r4,r5,r6,r7,r8,lr}
  mov r4,r0; mov r5,r1; mov r6,r2
  bl data_base; mov r8,r0
  cmp r4,#0; beq m_fail
  ldr r4,[r4,#0xf0]; cmp r4,#0; beq m_fail
  ldr r0,[r8]; cmp r5,r0; bhs m_fail
  cmp r6,#${APPLE_TEXT_MAX_UNITS}; bhi m_fail
  add r7,r8,#16; add r7,r7,r5,lsl #4
  m_skip: cmp r6,#0; beq m_scan
  ldrh r0,[r4],#2; cmp r0,#0; beq m_zero
  sub r6,r6,#1; b m_skip
  m_scan: mov r5,#0; mov r6,#${APPLE_TEXT_MAX_UNITS}
  m_loop: ldrh r0,[r4],#2; cmp r0,#0; beq m_done
  subs r6,r6,#1; bmi m_fail
  mov r1,r7; mov r2,r8; bl glyph
  cmp r0,#0; beq m_fail
  ldrb r1,[r0,#5]; add r5,r5,r1; b m_loop
  m_done: mov r0,r5; pop {r4,r5,r6,r7,r8,pc}
  m_zero: mov r0,#0; pop {r4,r5,r6,r7,r8,pc}
  m_fail: mvn r0,#0; pop {r4,r5,r6,r7,r8,pc}

  // frame: 44-byte request at sp, +44 clipped top, +48 clipped height, +52 advance, +56 units left; arguments at sp+104
  draw: push {r4,r5,r6,r7,r8,r9,r10,r11,ip,lr}; sub sp,sp,#64
  mov r10,r0; mov r4,r1; mov r5,r2; mov r11,r3
  cmp r10,#0; beq d_fail
  ldrb r0,[r10,#2]; cmp r0,#5; bne d_fail
  ldr r0,[sp,#112]; cmp r0,#2; bhi d_fail
  mov r0,r4; ldr r1,[sp,#104]; ldr r2,[sp,#108]; bl measure
  cmp r0,#0; blt d_fail
  ldr r1,[sp,#112]; cmp r1,#1; subeq r5,r5,r0,asr #1; cmp r1,#2; subeq r5,r5,r0
  bl data_base; mov r7,r0
  ldr r0,[sp,#104]; add r6,r7,#16; add r6,r6,r0,lsl #4
  // clip = surface & [sp+12]: r8..r9 columns, r2..r3 rows (end exclusive)
  ldrh r9,[r10,#0x18]; ldrh r3,[r10,#0x1a]; mov r8,#0; mov r2,#0
  ldr ip,[sp,#116]; cmp ip,#0; beq d_rows
  ldr r0,[ip]; cmp r0,r8; movgt r8,r0
  ldr r1,[ip,#8]; add r1,r0,r1; cmp r1,r9; movlt r9,r1
  ldr r0,[ip,#4]; cmp r0,r2; movgt r2,r0
  ldr r1,[ip,#12]; add r1,r0,r1; cmp r1,r3; movlt r3,r1
  d_rows: ldr r0,[r6,#4]; mov r0,r0,lsr #16; add r0,r11,r0; cmp r0,r3; movlt r3,r0
  cmp r11,r2; movgt r2,r11
  sub r3,r3,r2; str r2,[sp,#44]; str r3,[sp,#48]
  cmp r3,#0; ble d_ok
  cmp r9,r8; ble d_ok
  ldr r4,[r4,#0xf0]; ldr r0,[sp,#108]
  d_skip: cmp r0,#0; beq d_units
  ldrh r1,[r4],#2; cmp r1,#0; beq d_ok
  sub r0,r0,#1; b d_skip
  d_units: mov r0,#${APPLE_TEXT_MAX_UNITS}; str r0,[sp,#56]
  d_walk: ldrh r0,[r4],#2; cmp r0,#0; beq d_ok
  ldr r1,[sp,#56]; subs r1,r1,#1; bmi d_ok; str r1,[sp,#56]
  mov r1,r6; mov r2,r7; bl glyph; cmp r0,#0; beq d_ok
  ldrh r2,[r0,#2]; ldrb r1,[r0,#4]; ldrb r3,[r0,#5]; str r3,[sp,#52]
  add r1,r5,r1; cmp r1,r9; movgt r1,r9
  mov r3,r5; cmp r3,r8; movlt r3,r8
  subs r1,r1,r3; ble d_next
  str r10,[sp]; sub r0,r5,r2; str r0,[sp,#4]; str r11,[sp,#8]
  ldr r0,[r6,#4]; mov r2,r0,lsl #16; mov r2,r2,lsr #16; str r2,[sp,#12]; mov r0,r0,lsr #16; str r0,[sp,#16]
  str r3,[sp,#20]; ldr r0,[sp,#44]; str r0,[sp,#24]; str r1,[sp,#28]; ldr r0,[sp,#48]; str r0,[sp,#32]
  ldr r0,[r6]; str r0,[sp,#36]; mov r0,#0; str r0,[sp,#40]
  ldr ip,[r7,#4]; mov lr,pc; bx ip
  ldr ip,[r7,#8]; mov lr,pc; bx ip
  mov r1,sp; ldr ip,[r7,#12]; mov lr,pc; bx ip
  d_next: ldr r0,[sp,#52]; add r5,r5,r0; b d_walk
  d_ok: mov r0,#1; b d_end
  d_fail: mov r0,#0
  d_end: add sp,sp,#64; pop {r4,r5,r6,r7,r8,r9,r10,r11,ip,pc}
 `.replace(/\/\/[^\n]*/g,''),0);
 const styles=Object.fromEntries(tables.map((t,i)=>[t.name,{style:i,id:t.asset.id,width:t.asset.width,height:t.asset.height,top:t.atlas.top,glyphs:t.glyphs.length}])) as Record<AppleTextStyle,AppleTextStyleInfo>;
 const bytes=new Uint8Array(codeOffset+code.length*4);
 bytes.set(wordsToBytes(words),0);bytes.set(wordsToBytes(code),codeOffset);
 return {bytes,codeOffset,styles};
}

/**
 * Appends the block. `assets`: the registered strips by name (appleFontAsset(style) -> id and size);
 * `fonts`: each style's atlas table. Returns measure / draw and each style's number and metrics.
 */
export function installAppleText(patch:Patch,assets:Record<string,SkinAsset>,fonts:Readonly<Record<AppleTextStyle,AppleFontAtlas>>):AppleTextReport{
 const blob=appleTextBlob(assets,fonts);
 const data=patch.append(blob.bytes,64);
 const measure=data+blob.codeOffset,draw=measure+4;
 return {measure,draw,data,length:blob.bytes.length,styles:blob.styles,
  symbols:{apple_text_data:data,apple_text_measure:measure,apple_text_draw:draw},
  regions:[{name:'apple_text',address:data,length:blob.bytes.length,purpose:'Inter glyph tables and the live-view text measure / draw (position independent)'}]};
}
