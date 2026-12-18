// SPDX-License-Identifier: GPL-2.0-only
/**
 * iOS Style theme drawing primitives, installed once in an iOS Style build, before the panels (apple-panels.ts) and the
 * iOS Style live view; both call them. The pixel rules are the ones the images were made for: images are straight RGBA; `blend` mixes them onto the surface (whose own alpha counts: the panels are
 * translucent), `write` copies the pixels whose alpha is not 0, `fill` writes one RGBA into a rectangle, `panel` is a whole
 * panel (each corner an L of two images written, the rectangles filled), `vdraw` / `vmeasure` vertical text from an atlas.
 *
 * The interfaces (fixed; a change is agreed first):
 *  apple_blend   r0 = canvas context, r1 / r2 = the image's top-left on the surface, r3 = image number,
 *                [sp] = clip rectangle* {x, y, w, h} or 0, [sp+4] = opacity 0..256, [sp+8] = fade* or 0
 *                (fade: one halfword 0..256 per image row, from the image's top). The source alpha used is
 *                sa = (alpha * opacity * fade + 32768) >> 16 (fade 256 when there is none); then
 *                oa = sa + da (1 - sa), colour = (source sa + destination da (1 - sa)) / oa, both rounded to 8 bits, and
 *                0 when oa is 0.
 *  apple_write   the same arguments ([sp+4] / [sp+8] unused): each pixel whose alpha is not 0 replaces the surface's, by the
 *                camera's own bitmap request (liveview.ts live_draw_asset's: the path the camera's screen shows).
 *  apple_fill    r0 = canvas context, r1 = rectangle* {x, y, w, h}, r2 = clip rectangle* or 0, r3 = the RGBA word
 *                (alpha << 24 | blue << 16 | green << 8 | red, as the images' pixels): written, not blended.
 *  apple_panel   r0 = canvas context, r1 / r2 = the panel's top-left, r3 = panel descriptor* (appleBlitPanel below:
 *                eight corner pieces, the corner size, the strip, width, height, the rectangles), [sp] = clip rectangle* or 0.
 * What they return (r0): 0 nothing drawn (something is wrong: the reason is in apple_blit_diag); 1 drawn by their own rule, or
 * nothing to draw (clipped away, opacity 0); 2 drawn by the camera's own bitmap request instead (the insurance: an image
 * whose record is not straight RGBA (type 1), or blend before the camera's image store can be loaded (its writer waits for
 * it): the same image at the same place and clip, copied as the camera copies, without opacity or fade). It is only made
 * where the camera's writer itself would draw (a format 5 canvas, a record, the canvas's size and pixels): elsewhere 0.
 * apple_fill has no image to fall back to (0 or 1). apple_panel: 0 when a part of it drew nothing, else 2 when a part was
 * insured, else 1 (no pre-composed panel images exist: its insurance is its corners').
 *  apple_blend_pixel  r0 = source word (its alpha already the one to use), r1 = destination word -> r0 = the result.
 *  apple_vtext_measure / apple_vtext_draw  below (vertical text).
 * Every function keeps r4..r11 and the stack (AAPCS). The surface is the 32-bit canvas (format byte 5) a view's draw gets
 * in r1 (the camera's bitmap writer, 1.21 0x53240640 / 0x5323FE6C, takes the same object): its pixels from 0x53924404
 * (its +8), its row length in pixels at +0x18 (the camera's writer's stride; it may be wider than the screen), its height at
 * +0x1A; what is drawn is kept to the screen's part, {0, 0, min(+0x18, 720), min(+0x1A, 480)}. An image's pixels: its record
 * (0x5323f7a0), +8 words from the image store's base (the object 0x5323da14 gives for 0x5323d7f0's; its +0, which the
 * camera's writer loads on its first image, 0x53863d8c; apple_blend does the same when it is still 0).
 * apple_blit_diag (APPLE_BLIT_DIAG below) counts the calls of fill / write / blend and keeps the last ones and the last
 * failures, with the context's and the image record's first bytes, for the camera's AT BIN. It is RAM before the camera's
 * heap (placeAppleBlitDiag: the appended image is not written to at run time, as the other additions' state); until it is
 * placed the word apple_blit_diag_ptr is 0 and nothing is recorded. It is placed in every iOS Style build, not only with the
 * touch probe: its faulted word (+0x10) is what makes the side panels fall back to the camera's own views when a drawing call
 * has failed (apple-panels.ts).
 */
import type {Patch} from '../build';
import {u32le} from '../build';
import {assembleWords,encodeImmediate,wordsToBytes,movWord} from '../arm';
import type {SkinAsset} from './runtime';
import {adr,adrHex} from '../../target';
import {APPLE2_PANELS,APPLE2_VFONTS,APPLE2_GEOMETRY} from './apple-data2';
import {APPLE3_VFONTS} from './apple-data3';

const fail=(why:string):never=>{throw new Error('appleBlit: '+why);};
const int=(v:unknown,lo:number,hi:number):boolean=>typeof v==='number'&&Number.isInteger(v)&&v>=lo&&v<=hi;
const addr=(r:string,n:number)=>`movw ${r},#${n&65535}; movt ${r},#${n>>>16}`;
/** An RGBA quadruple as the surface's word. */
export const appleRgbaWord=(c:readonly number[])=>((c[3]<<24)|(c[2]<<16)|(c[1]<<8)|c[0])>>>0;

/** apple_fill / apple_write / apple_blend in apple_blit_diag (function number) and why one drew nothing (reason; 0 = drawn,
 * or for apple_write the camera's bitmap request made; 11 / 12: drawn by the camera's request instead, returned 2: the
 * record is not type 1 / blend's image store could not be loaded yet). */
export const APPLE_BLIT_FUNCTION={fill:1,write:2,blend:3} as const;
export const APPLE_BLIT_REASON={drawn:0,noContext:1,notFormat5:2,noRecord:3,noImageSize:4,nothingToDraw:5,noSurfaceSize:6,
 noStore:7,noPixels:8,noSurfacePixels:9,noRectangle:10,insuredType:11,insuredStore:12} as const;
/** apple_blit_diag (RAM, placeAppleBlitDiag; apple_blit_diag_ptr holds its address, 0 until placed), little-endian, read on
 *  the camera (aptouch's AT BIN):
 *  +0x00 magic 'ABD1' (0x31444241), +0x04 version 2, +0x08 calls, +0x0C failures (calls whose reason is not 0 drawn or 5
 *  nothing to draw: 11 / 12, insured, are counted here too),
 *  +0x10 faulted: 1 once a call returned 0 (a reason other than 0, 5, 11, 12) since power-on. The side panels read it
 *  (apple-panels.ts: white balance and Image Control keep the theme's views then, as on HDMI),
 *  +0x20 counts u32[3][16]: [function - 1][reason],
 *  +0xE0 the last 8 calls, +0x460 the last 8 failures: rings of 112-byte entries, call (failure) number n at entry (n - 1) & 7
 *  (8 each: the RAM before the camera's heap has about 3 KB left in a full build).
 *  An entry: +0x00 function (byte), reason (byte), image number (halfword; 0 for fill); +0x04 the call's number (calls);
 *  +0x08 context; +0x0C the surface's pixels (0x53924404; 0 when not reached); +0x10 the image record (0x5323F7A0; 0 when
 *  not reached); +0x14 the image store (the object at 0x5323D7F0's +0x10), +0x18 its +0 (the pixels' base), +0x1C its +4;
 *  +0x20 x | y << 16 asked (fill: its rectangle's); +0x24 the caller's lr; +0x28 the drawn rectangle x | y << 16, +0x2C w | h << 16
 *  (0 when nothing was drawn); +0x30 the surface address of the drawn rectangle's first pixel, +0x34 the word there after the
 *  call; +0x38 the record's first 16 bytes; +0x48 the context's first 40 bytes (0 when the context is 0). */
export const APPLE_BLIT_DIAG={magic:0x31444241,version:2,length:0x7e0,calls:8,failures:12,faulted:0x10,counts:0x20,functions:3,reasons:16,
 all:0xe0,failed:0x460,ringEntries:8,entry:0x70,
 code:0,seq:4,ctx:8,pixels:0xc,record:0x10,store:0x14,base:0x18,store4:0x1c,xy:0x20,lr:0x24,clipXY:0x28,clipWH:0x2c,
 dest:0x30,destWord:0x34,recordHead:0x38,ctxHead:0x48,ctxHeadLength:40} as const;

export interface AppleBlitReport{
 symbols:Record<string,number>;
 regions:{name:string;address:number;length:number;purpose:string}[];
 /** apple_vtext_draw styles: font name -> style number. */
 vstyles:Record<string,number>;
 /** A panel descriptor for apple_panel (made once per kind and width; kind 'b' white balance / exposure, 'ac' style / grid). */
 panel:(kind:string,width:number)=>number;
}
/** The last install's report (the live view and the panels read their entry points here). */
export let APPLE_BLIT_LAST:AppleBlitReport|null=null;

const INSTALLED=new WeakSet<Patch>();
export function installAppleBlit(patch:Patch,assets:Record<string,SkinAsset>):AppleBlitReport{
 // once per image: the live view and the panels share one set (install.ts calls this before both)
 if(INSTALLED.has(patch))fail('installed twice in one image');INSTALLED.add(patch);
 const symbols:Record<string,number>={},regions:AppleBlitReport['regions']=[];
 const emit=(name:string,code:string)=>{const src=code.replace(/\/\/[^\n]*/g,'');const p=patch.append(a=>assembleWords(src,a),16);const n=assembleWords(src,p).length*4;symbols['apple_'+name]=p;regions.push({name:'apple_'+name,address:p,length:n,purpose:'iOS Style theme drawing primitive (apple-blit.ts)'});return p;};
 const isect=adrHex(0x539118dc),divide=adrHex(0x53154a70);
 const RECORD=adrHex(0x5323f7a0),STORE0=adrHex(0x5323d7f0),STORE1=adrHex(0x5323da14),WRITER=adrHex(0x53240038),PIXELS=adrHex(0x53924404);
 const MANAGER=adrHex(0x53857420),AVAILABLE=adrHex(0x53863ebc),LOAD=adrHex(0x53863d8c);

 // ---- diagnostics: apple_blit_diag (layout in APPLE_BLIT_DIAG below), one note per fill / write / blend call
 // the word holding its address (RAM before the heap, placeAppleBlitDiag); 0: not placed, nothing recorded
 const diagPtr=patch.append(u32le([0]),4);
 symbols.apple_blit_diag_ptr=diagPtr;
 regions.push({name:'apple_blit_diag_ptr',address:diagPtr,length:4,purpose:'iOS Style theme drawing primitives: the address of apple_blit_diag (RAM; 0 until placeAppleBlitDiag)'});
 const D=APPLE_BLIT_DIAG,R=APPLE_BLIT_REASON,F=APPLE_BLIT_FUNCTION;
 if(D.counts+D.functions*D.reasons*4!==D.all||D.all+D.ringEntries*D.entry!==D.failed||D.failed+D.ringEntries*D.entry!==D.length||D.ctxHead+D.ctxHeadLength>D.entry||D.ringEntries&(D.ringEntries-1))fail('apple_blit_diag layout');
 // r0 = src (0: zeros), r1 = dst, r2 = bytes; byte by byte (any alignment)
 const copy=emit('diag_copy',`cmp r2,#0; bxeq lr
  loop: cmp r0,#0; ldrbne r3,[r0],#1; moveq r3,#0; strb r3,[r1],#1; subs r2,r2,#1; bne loop; bx lr`);
 // r0 = entry, r4 = the call's note {code, ctx, record, pixels, xy, dest, lr, clip xy, clip wh}, r6 = sequence number
 const entry=emit('diag_entry',`push {r7,lr}; mov r7,r0
  ldr r1,[r4]; str r1,[r7,#${D.code}]; str r6,[r7,#${D.seq}]
  ldr r1,[r4,#4]; str r1,[r7,#${D.ctx}]; ldr r1,[r4,#12]; str r1,[r7,#${D.pixels}]; ldr r1,[r4,#8]; str r1,[r7,#${D.record}]
  bl #${STORE0}; cmp r0,#0; ldrne r0,[r0,#0x10]; str r0,[r7,#${D.store}]; cmp r0,#0; ldrne r1,[r0]; moveq r1,#0; str r1,[r7,#${D.base}]
  ldrne r1,[r0,#4]; str r1,[r7,#${D.store4}]
  ldr r1,[r4,#16]; str r1,[r7,#${D.xy}]; ldr r1,[r4,#24]; str r1,[r7,#${D.lr}]
  ldr r1,[r4,#28]; str r1,[r7,#${D.clipXY}]; ldr r1,[r4,#32]; str r1,[r7,#${D.clipWH}]
  ldr r0,[r4,#8]; add r1,r7,#${D.recordHead}; mov r2,#16; bl #${copy}
  ldr r0,[r4,#4]; add r1,r7,#${D.ctxHead}; mov r2,#${D.ctxHeadLength}; bl #${copy}
  ldr r0,[r4,#20]; str r0,[r7,#${D.dest}]; cmp r0,#0; ldrne r0,[r0]; str r0,[r7,#${D.destWord}]
  pop {r7,pc}`);
 // r0 = the call's note; AAPCS
 const note=emit('diag_note',`push {r4,r5,r6,lr}; mov r4,r0; ${addr('r5',diagPtr)}; ldr r5,[r5]; cmp r5,#0; beq end
  ${addr('r0',D.magic)}; str r0,[r5]; mov r0,#${D.version}; str r0,[r5,#4]
  ldr r6,[r5,#${D.calls}]; add r6,r6,#1; str r6,[r5,#${D.calls}]
  ldr r1,[r4]; and r2,r1,#255; mov r3,r1,lsr #8; and r3,r3,#255
  sub r2,r2,#1; cmp r2,#${D.functions}; bhs ring; cmp r3,#${D.reasons}; bhs ring
  add r0,r5,#${D.counts}; add r0,r0,r2,lsl #${Math.log2(D.reasons*4)}; add r0,r0,r3,lsl #2; ldr r1,[r0]; add r1,r1,#1; str r1,[r0]
  ring: sub r0,r6,#1; and r0,r0,#${D.ringEntries-1}; mov r1,#${D.entry}; mul r0,r0,r1; add r0,r0,r5; add r0,r0,#${D.all}; bl #${entry}
  ldr r1,[r4]; mov r1,r1,lsr #8; ands r1,r1,#255; beq end; cmp r1,#${R.nothingToDraw}; beq end
  cmp r1,#${R.insuredType}; cmpne r1,#${R.insuredStore}; movne r0,#1; strne r0,[r5,#${D.faulted}]
  ldr r0,[r5,#${D.failures}]; add r0,r0,#1; str r0,[r5,#${D.failures}]
  sub r0,r0,#1; and r0,r0,#${D.ringEntries-1}; mov r1,#${D.entry}; mul r0,r0,r1; add r0,r0,r5; add r0,r0,#${D.failed}; bl #${entry}
  end: pop {r4,r5,r6,pc}`);

 // the clipped rectangle: [sp] = {x, y, w, h} wanted, clip* in r2 (0: none) -> [sp+16] = what is drawn: wanted & clip & the
 // screen's part of the surface ({0, 0, min(+0x18, 720), min(+0x1A, 480)}; +0x18 is also the row length, which may be wider
 // than the screen). r4 = context, r8 = the reason to give: `none` (nothing to draw), `fault` (6: the surface has no size).
 // The drawn rectangle goes to the note at [sp+n] (xy, wh).
 const clipTo=(n:number)=>`
  cmp r2,#0; beq c_surf
  add r0,sp,#16; mov r1,sp; bl #${isect}; cmp r0,#0; beq none
  ldr r0,[sp,#16]; str r0,[sp]; ldr r0,[sp,#20]; str r0,[sp,#4]; ldr r0,[sp,#24]; str r0,[sp,#8]; ldr r0,[sp,#28]; str r0,[sp,#12]
  c_surf: mov r8,#${R.noSurfaceSize}; ldrh r2,[r4,#0x18]; ldrh r3,[r4,#0x1a]; cmp r2,#0; beq fault; cmp r3,#0; beq fault
  movw r0,#720; cmp r2,r0; movhi r2,r0; movw r0,#480; cmp r3,r0; movhi r3,r0
  mov r0,#0; str r0,[sp,#32]; str r0,[sp,#36]; str r2,[sp,#40]; str r3,[sp,#44]
  add r0,sp,#16; mov r1,sp; add r2,sp,#32; bl #${isect}; cmp r0,#0; beq none
  ldr r0,[sp,#24]; cmp r0,#0; ble none; ldr r0,[sp,#28]; cmp r0,#0; ble none
  ldr r0,[sp,#16]; mov r0,r0,lsl #16; mov r0,r0,lsr #16; ldr r1,[sp,#20]; orr r0,r0,r1,lsl #16; str r0,[sp,#${n}]
  ldr r0,[sp,#24]; ldr r1,[sp,#28]; orr r0,r0,r1,lsl #16; str r0,[sp,#${n+4}]`;
 // the end of fill / write / blend: r8 = reason (done: 0, none: 5), r9 = the result; the note at [sp+n]
 const finish=(n:number,frame:number,regs:string)=>`
  done: mov r8,#0; mov r9,#1; b noted
  none: mov r8,#${R.nothingToDraw}; mov r9,#1; b noted
  insured: mov r9,#2; b noted
  fault: mov r9,#0
  noted: ldr r0,[sp,#${n}]; orr r0,r0,r8,lsl #8; str r0,[sp,#${n}]; add r0,sp,#${n}; bl #${note}; mov r0,r9
  end: add sp,sp,#${frame}; pop {${regs}}`;
 // a note's first words: code (function | id << 16), context, record 0, pixels 0, x | y << 16, dest 0, the caller's lr, clip 0, 0
 const start=(n:number,fn:string,id:string,x:string,y:string,lr:number)=>`
  mov r0,${fn}; ${id?`orr r0,r0,${id},lsl #16;`:''} str r0,[sp,#${n}]; str r4,[sp,#${n+4}]; mov r0,#0; str r0,[sp,#${n+8}]; str r0,[sp,#${n+12}]
  mov r0,${x},lsl #16; mov r0,r0,lsr #16; orr r0,r0,${y},lsl #16; str r0,[sp,#${n+16}]
  mov r0,#0; str r0,[sp,#${n+20}]; ldr r0,[sp,#${lr}]; str r0,[sp,#${n+24}]; mov r0,#0; str r0,[sp,#${n+28}]; str r0,[sp,#${n+32}]`;

 // apple_image_base: r0 = the image store's pixels ([store + 0]), loaded first as the camera's bitmap writer does when it
 // is still 0 (1.21 0x53240890: the manager's +0x10, 0x53864B68 (.., 2) says whether it can, 0x53864A38 (.., 2, 1) loads
 // it, the store keeps it); 0 with r1 = the reason (APPLE_BLIT_REASON noStore / noPixels). r0 .. r3, ip clobbered.
 // apple-panels.ts's style tiles read their pixels through it too.
 const imageBase=emit('image_base',`push {r4,lr}
  bl #${STORE0}; bl #${STORE1}; cmp r0,#0; moveq r1,#${R.noStore}; beq end
  mov r4,r0; ldr r0,[r4]; cmp r0,#0; bne end
  bl #${MANAGER}; ldr r0,[r0,#0x10]; mov r1,#2; bl #${AVAILABLE}; cmp r0,#0; beq none
  bl #${MANAGER}; ldr r0,[r0,#0x10]; mov r1,#2; mov r2,#1; bl #${LOAD}; str r0,[r4]; cmp r0,#0; bne end
  none: mov r0,#0; mov r1,#${R.noPixels}
  end: pop {r4,pc}`);
 const pixel=emit('blend_pixel',`push {r4,r5,r6,r7,r8,r9,ip,lr}; mov r4,r0; mov r5,r1
  movs r2,r0,lsr #24; bne nz
  movs r3,r1,lsr #24; moveq r0,#0; movne r0,r1; b end
  nz: cmp r2,#255; beq end
  movs r3,r1,lsr #24; beq end
  rsb ip,r2,#255; mul r7,r3,ip; rsb r6,r2,r2,lsl #8; add r8,r6,r7
  add r0,r8,#127; mov r1,#255; bl #${divide}; mov r9,r0,lsl #24
  ${[0,8,16].map(s=>`mov r0,r4${s?`,lsr #${s}`:''}; and r0,r0,#255; mul r0,r0,r6; mov r1,r5${s?`,lsr #${s}`:''}; and r1,r1,#255; mul r1,r1,r7; add r0,r0,r1; add r0,r0,r8,lsr #1; mov r1,r8; bl #${divide}; orr r9,r9,r0${s?`,lsl #${s}`:''}`).join('\n  ')}
  mov r0,r9
  end: pop {r4,r5,r6,r7,r8,r9,ip,pc}`);

 // apple_write / apple_blend: one body; [sp+60] = 1 write, 0 blend; [sp+64] = the opacity (blend); the note at [sp+68..104);
 // [sp+104] = the insurance's reason (0: none; 11 / 12: the camera's request instead, returns 2);
 // caller's arguments at sp+144 (clip*, opacity, fade*), its lr at sp+140.
 //  write: the camera's own bitmap request (the 44 bytes and three calls of liveview.ts live_draw_asset; its writer skips
 //         the pixels whose alpha is 0, as apple_write does): destination = the image at (x, y), clip = the drawn rectangle.
 //  blend: straight alpha onto the surface's pixels; the image store's pixels loaded first when the camera has not yet
 //         (its writer's own steps: 1.21 0x53240890..0x532408BC).
 const writeEntry=patch.next(16);
 const N=68,FRAME=108,INS=104;
 const blitCode=(at:number)=>`
  write: push {r4,r5,r6,r7,r8,r9,r10,r11,lr}; sub sp,sp,#${FRAME}; mov r4,#1; str r4,[sp,#60]; b body
  blend: push {r4,r5,r6,r7,r8,r9,r10,r11,lr}; sub sp,sp,#${FRAME}; mov r4,#0; str r4,[sp,#60]
  ldr r4,[sp,#${FRAME+40}]; cmp r4,#0; ble quiet; cmp r4,#256; movgt r4,#256; str r4,[sp,#64]
  body: mov r4,r0; mov r5,r1; mov r6,r2; mov r7,r3; mov r0,#0; str r0,[sp,#${INS}]
  ldr r0,[sp,#60]; cmp r0,#0; moveq r8,#${F.blend}; movne r8,#${F.write}
  ${start(N,'r8','r7','r5','r6',FRAME+32)}
  mov r8,#${R.noContext}; cmp r4,#0; beq fault
  mov r8,#${R.notFormat5}; ldrb r0,[r4,#2]; cmp r0,#5; bne fault
  mov r8,#${R.noRecord}; mov r0,r7; bl #${RECORD}; cmp r0,#0; beq fault; str r0,[sp,#52]; str r0,[sp,#${N+8}]
  ldrh r1,[r0]; cmp r1,#1; movne r1,#${R.insuredType}; strne r1,[sp,#${INS}]
  mov r8,#${R.noImageSize}; ldrh r2,[r0,#2]; cmp r2,#0; beq fault; ldrh r3,[r0,#4]; cmp r3,#0; beq fault
  str r5,[sp]; str r6,[sp,#4]; str r2,[sp,#8]; str r3,[sp,#12]; str r2,[sp,#56]
  ldr r2,[sp,#${FRAME+36}]
  ${clipTo(N+28)}
  ldr r0,[sp,#60]; cmp r0,#0; bne request; ldr r0,[sp,#${INS}]; cmp r0,#0; bne request
  bl #${imageBase}; mov r8,r1; cmp r0,#0; bne based
  cmp r8,#${R.noPixels}; bne fault; mov r0,#${R.insuredStore}; str r0,[sp,#${INS}]; b request
  based: ldr r3,[sp,#52]; ldr r1,[r3,#8]; add r7,r0,r1,lsl #2
  ldr r11,[sp,#56]
  ldr r1,[sp,#20]; sub r1,r1,r6; str r1,[sp,#48]
  ldr r2,[sp,#16]; sub r2,r2,r5
  mul r3,r1,r11; add r3,r3,r2; add r7,r7,r3,lsl #2
  mov r8,#${R.noSurfacePixels}; mov r0,r4; bl #${PIXELS}; cmp r0,#0; beq fault; str r0,[sp,#${N+12}]
  ldrh r8,[r4,#0x18]
  ldr r1,[sp,#20]; ldr r2,[sp,#16]; mul r3,r1,r8; add r3,r3,r2; add r5,r0,r3,lsl #2; str r5,[sp,#${N+20}]
  ldr r10,[sp,#24]; ldr r9,[sp,#28]
  sub r0,r11,r10; mov r0,r0,lsl #2; str r0,[sp,#56]
  sub r8,r8,r10; mov r8,r8,lsl #2
  brow: ldr r11,[sp,#64]; ldr r0,[sp,#${FRAME+44}]; cmp r0,#0; moveq r1,#256; beq bk
  ldr r1,[sp,#48]; add r0,r0,r1,lsl #1; ldrh r1,[r0]
  bk: mul r0,r11,r1; mov r11,r0
  mov r6,r10
  bpx: ldr r0,[r7]; mov r1,r0,lsr #24; mul r2,r1,r11; add r2,r2,#32768; movs r1,r2,lsr #16; bne bdo
  ldr r1,[r5]; tst r1,#0xff000000; moveq r1,#0; streq r1,[r5]; b bskip
  bdo: bic r0,r0,#0xff000000; orr r0,r0,r1,lsl #24; ldr r1,[r5]; bl #${pixel}; str r0,[r5]
  bskip: add r7,r7,#4; add r5,r5,#4; subs r6,r6,#1; bne bpx
  ldr r0,[sp,#56]; add r7,r7,r0; add r5,r5,r8
  ldr r0,[sp,#48]; add r0,r0,#1; str r0,[sp,#48]
  subs r9,r9,#1; bne brow
  b done
  request: ldr r0,[sp,#16]; ldr r1,[sp,#20]; ldr r2,[sp,#24]; ldr r3,[sp,#28]
  str r0,[sp,#20]; str r1,[sp,#24]; str r2,[sp,#28]; str r3,[sp,#32]
  str r4,[sp]; str r5,[sp,#4]; str r6,[sp,#8]; ldr r0,[sp,#56]; str r0,[sp,#12]; ldr r0,[sp,#52]; ldrh r0,[r0,#4]; str r0,[sp,#16]
  str r7,[sp,#36]; mov r0,#0; str r0,[sp,#40]
  bl #${STORE0}; bl #${STORE1}; mov r1,sp; bl #${WRITER}
  mov r0,r4; bl #${PIXELS}; str r0,[sp,#${N+12}]; cmp r0,#0; beq done
  ldrh r1,[r4,#0x18]; ldr r2,[sp,#24]; ldr r3,[sp,#20]; mul r2,r2,r1; add r2,r2,r3; add r0,r0,r2,lsl #2; str r0,[sp,#${N+20}]
  ldr r8,[sp,#${INS}]; cmp r8,#0; bne insured
  b done
  quiet: mov r0,#1; b end
  ${finish(N,FRAME,'r4,r5,r6,r7,r8,r9,r10,r11,pc')}`;
 const write=patch.append(a=>assembleWords(blitCode(a),a),16);
 if(write!==writeEntry)fail('write entry moved');
 const blitLen=assembleWords(blitCode(write),write).length*4;
 const blend=write+20;   // after the five words of `write`
 if(assembleWords(blitCode(write),write)[5]!==assembleWords('push {r4,r5,r6,r7,r8,r9,r10,r11,lr}',0)[0])fail('blend entry is not where it is expected');
 symbols.apple_write=write;symbols.apple_blend=blend;
 regions.push({name:'apple_write_blend',address:write,length:blitLen,purpose:'iOS Style theme write (the camera\'s bitmap request) and straight-alpha blend with opacity and per-row fade (apple-blit.ts)'});

 // apple_fill: the note at [sp+48..84); the caller's lr at sp+116
 const FN=48,FFRAME=84;
 const fill=emit('fill',`push {r4,r5,r6,r7,r8,r9,r10,r11,lr}; sub sp,sp,#${FFRAME}
  mov r4,r0; mov r6,r1; mov r5,r2; mov r7,r3
  mov r0,#0; mov r1,#0; cmp r6,#0; ldrne r0,[r6]; ldrne r1,[r6,#4]; mov r10,r0; mov r11,r1
  ${start(FN,'#'+F.fill,'','r10','r11',FFRAME+32)}
  mov r8,#${R.noContext}; cmp r4,#0; beq fault
  mov r8,#${R.notFormat5}; ldrb r0,[r4,#2]; cmp r0,#5; bne fault
  mov r8,#${R.noRectangle}; cmp r6,#0; beq fault
  ldr r0,[r6]; str r0,[sp]; ldr r0,[r6,#4]; str r0,[sp,#4]; ldr r0,[r6,#8]; str r0,[sp,#8]; ldr r0,[r6,#12]; str r0,[sp,#12]
  mov r2,r5
  ${clipTo(FN+28)}
  mov r8,#${R.noSurfacePixels}; mov r0,r4; bl #${PIXELS}; cmp r0,#0; beq fault; str r0,[sp,#${FN+12}]
  ldrh r8,[r4,#0x18]; ldr r1,[sp,#20]; ldr r2,[sp,#16]; mul r3,r1,r8; add r3,r3,r2; add r5,r0,r3,lsl #2; str r5,[sp,#${FN+20}]
  ldr r10,[sp,#24]; ldr r9,[sp,#28]; sub r8,r8,r10; mov r8,r8,lsl #2
  frow: mov r6,r10
  fpx: str r7,[r5],#4; subs r6,r6,#1; bne fpx
  add r5,r5,r8; subs r9,r9,#1; bne frow
  b done
  ${finish(FN,FFRAME,'r4,r5,r6,r7,r8,r9,r10,r11,pc')}`);

 // descriptor: tl, tlv, tr, trv, bl, blv, br, brv image numbers, corner c, strip k, width, height, n; n x {x, y, w, h, rgba}
 // relative to the panel. Each corner is an L written as two images: a c x k strip along the top / bottom edge and a k x (c - k)
 // one down the side next to it (Apple's continuous corner starts 1.53 r from the corner; inside the L it is the fill).
 // -> r0 = 0 when a part drew nothing, else 2 when a corner was insured, else 1 ([sp+12] keeps it)
 const part=(k:number)=>`cmp r0,#0; streq r0,[sp,#12]; beq p${k}; cmp r0,#2; bne p${k}; ldr r1,[sp,#12]; cmp r1,#0; strne r0,[sp,#12]
  p${k}:`;
 const panel=emit('panel',`push {r4,r5,r6,r7,r8,r9,r10,lr}; sub sp,sp,#32
  mov r4,r0; mov r5,r1; mov r6,r2; mov r7,r3
  mov r0,#0; str r0,[sp,#12]; cmp r7,#0; beq end; mov r0,#1; str r0,[sp,#12]
  ldr r0,[sp,#64]; str r0,[sp]
  ldr r8,[r7,#32]; ldr r9,[r7,#40]; ldr r10,[r7,#44]
  mov r0,r4; mov r1,r5; mov r2,r6; ldr r3,[r7]; bl #${write}; ${part(0)}
  mov r0,r4; mov r1,r5; ldr r3,[r7,#36]; add r2,r6,r3; ldr r3,[r7,#4]; bl #${write}; ${part(1)}
  mov r0,r4; add r1,r5,r9; sub r1,r1,r8; mov r2,r6; ldr r3,[r7,#8]; bl #${write}; ${part(2)}
  mov r0,r4; ldr r3,[r7,#36]; add r1,r5,r9; sub r1,r1,r3; add r2,r6,r3; ldr r3,[r7,#12]; bl #${write}; ${part(3)}
  mov r0,r4; mov r1,r5; ldr r3,[r7,#36]; add r2,r6,r10; sub r2,r2,r3; ldr r3,[r7,#16]; bl #${write}; ${part(4)}
  mov r0,r4; mov r1,r5; add r2,r6,r10; sub r2,r2,r8; ldr r3,[r7,#20]; bl #${write}; ${part(5)}
  mov r0,r4; add r1,r5,r9; sub r1,r1,r8; ldr r3,[r7,#36]; add r2,r6,r10; sub r2,r2,r3; ldr r3,[r7,#24]; bl #${write}; ${part(6)}
  mov r0,r4; ldr r3,[r7,#36]; add r1,r5,r9; sub r1,r1,r3; add r2,r6,r10; sub r2,r2,r8; ldr r3,[r7,#28]; bl #${write}; ${part(7)}
  ldr r9,[r7,#48]; add r8,r7,#52
  rl: subs r9,r9,#1; bmi end
  ldr r0,[r8]; add r0,r0,r5; str r0,[sp,#16]; ldr r0,[r8,#4]; add r0,r0,r6; str r0,[sp,#20]
  ldr r0,[r8,#8]; str r0,[sp,#24]; ldr r0,[r8,#12]; str r0,[sp,#28]
  mov r0,r4; add r1,sp,#16; ldr r2,[sp,#64]; ldr r3,[r8,#16]; bl #${fill}; ${part(8)}
  add r8,r8,#20; b rl
  end: ldr r0,[sp,#12]; add sp,sp,#32; pop {r4,r5,r6,r7,r8,r9,r10,pc}`);
 const descriptors=new Map<string,number>();
 const panelDescriptor=(kind:string,width:number):number=>{
  const key=`${kind}:${width}`;const have=descriptors.get(key);if(have)return have;
  const P=APPLE2_PANELS[kind];if(!P)fail('no panel '+kind);
  const h=APPLE2_GEOMETRY.panelH,c=P.corner,s=P.strip;
  if(!int(width,2*c,720)||!int(s,1,c-1)||h<2*c)fail(`panel ${kind}: width ${width}, corner ${c}, strip ${s}`);
  const id=(k:string)=>{const a=assets[`apple-panel-${kind}-${k}`];if(!a)fail(`panel ${kind}: apple-panel-${kind}-${k} not registered`);
   const [w_,h_]=k.endsWith('v')?[s,c-s]:[c,s];if(a.width!==w_||a.height!==h_)fail(`panel ${kind}: corner piece ${k} is ${a.width}x${a.height}, not ${w_}x${h_}`);return a.id;};
  const x=([side,d]:[string,number])=>side==='l'?d:side==='r'?width-d:fail('panel side '+side);
  const rects=P.rects.map(r=>{const x0=x(r.x0),x1=x(r.x1);if(!(0<=x0&&x0<x1&&x1<=width))fail(`panel ${kind} ${width}: rectangle x ${x0}..${x1}`);return [x0,r.y0,x1-x0,r.y1-r.y0,appleRgbaWord(r.rgba)];});
  const words=[id('tl'),id('tlv'),id('tr'),id('trv'),id('bl'),id('blv'),id('br'),id('brv'),c,s,width,h,rects.length,...rects.flat()];
  const p=patch.append(words.map(v=>v>>>0),4);descriptors.set(key,p);symbols[`apple_panel_${kind}_${width}`]=p;
  regions.push({name:`apple_panel_${kind}_${width}`,address:p,length:words.length*4,purpose:'iOS Style panel descriptor (corners, fill rectangles)'});
  return p;
 };

 // apple-data2's three, then apple-data3's (the Styles strip's Chinese names: style 3)
 const VF:Record<string,Omit<AppleVFont,'atlas'>>={...APPLE2_VFONTS};
 for(const [n,f] of Object.entries(APPLE3_VFONTS)){if(VF[n])fail(`vertical font ${n} twice`);VF[n]=f;}
 const vnames=Object.keys(VF);
 const vfonts=vnames.map(n=>{const a=assets[n];if(!a)fail(`vertical font ${n} not registered`);const f=VF[n];if(a.width!==f.width||a.height!==f.height)fail(`vertical font ${n}: atlas ${a.width}x${a.height}`);return {atlas:a.id,width:f.width,base:f.base,height:f.height,glyphs:f.glyphs};});
 const vt=installAppleVerticalText(patch,vfonts,blend);
 Object.assign(symbols,vt.symbols);regions.push(...vt.regions);
 const report:AppleBlitReport={symbols,regions,vstyles:Object.fromEntries(vnames.map((n,i)=>[n,i])),panel:panelDescriptor};
 APPLE_BLIT_LAST=report;
 return report;
}

/** Places apple_blit_diag: APPLE_BLIT_DIAG.length bytes (rounded up to 64) of RAM before the camera's heap, as the other
 * additions keep their state (the heap starts later, the start-up zero fill clears it), and writes its address into
 * apple_blit_diag_ptr. Once per image, after installAppleBlit, by the addition that moves the heap last (apple-touch.ts,
 * just before its own words: Handheld Night wants the heap where it was). -> the address (also the report's
 * symbols.apple_blit_diag). */
export function placeAppleBlitDiag(patch:Patch):number{
 const r=APPLE_BLIT_LAST??fail('placeAppleBlitDiag before installAppleBlit');
 const ptr=r.symbols.apple_blit_diag_ptr??fail('no apple_blit_diag_ptr');
 if(r.symbols.apple_blit_diag!==undefined||patch.word(ptr)!==0)fail('apple_blit_diag placed twice');
 const heapStart=adr(0x53ad3684),zeroFillEnd=adr(0x53000460);
 const hw=patch.word(heapStart);
 if(patch.word(heapStart+4)!==movWord(3,0x5583,true)||(hw>>>12&15)!==3)fail('the heap start is not a movw / movt r3');
 if((hw&0x0fb00000)!==0x03000000)fail('heap start: not a movw');
 const heap=((((hw>>>4)&0xf000)|(hw&0xfff))|(0x5583<<16))>>>0;
 if(heap<adr(0x55839080)||heap&0x3f)fail('the heap does not start where it was expected');
 // the start-up zero fill: as the camera has it (0x55839014), as another addition left it (0x55839040, or the heap)
 const fill=patch.word(zeroFillEnd);
 if(fill!==heap&&fill!==adr(0x55839014)&&fill!==adr(0x55839040))fail('the start-up zero fill does not end where it was expected');
 const after=heap+((APPLE_BLIT_DIAG.length+63)&~63);
 if(after>0x5583ff00)fail(`no room before the heap (it starts at 0x${heap.toString(16)})`);   // keeps the last 0x100 bytes below 0x55840000 free
 patch.setWord(heapStart,movWord(3,after&0xffff),'iOS Style blit: the heap starts later, apple_blit_diag before it');
 patch.setWord(zeroFillEnd,after,'iOS Style blit: the start-up zero fill also clears apple_blit_diag');
 patch.setWord(ptr,heap,'iOS Style blit: the address of apple_blit_diag (RAM before the heap)');
 r.symbols.apple_blit_diag=heap;
 r.regions.push({name:'apple_blit_diag',address:heap,length:APPLE_BLIT_DIAG.length,purpose:'iOS Style theme drawing primitives: call counters and the last calls / failures (RAM before the heap; apple-blit.ts APPLE_BLIT_DIAG)'});
 return heap;
}


/*
 * Vertical text (the white balance and Image Control panels, the iOS Style live view's panels). Their titles, values and names read from bottom to
 * top, the letters turned a quarter turn anticlockwise (the iPhone's landscape panels). The font format is the assets'
 * ("up"): one atlas image per font, a strip `width` wide; glyph i is rows
 * [y, y + h) of it; the baseline is a vertical line at column `base` of the strip. A string is drawn from its bottom end
 * up: pen py starts at centre + (sum of advances) / 2 (floor); each glyph's rows go to (X - base, py + oy), then py -= adv
 * (h = 0: advance only). The pixels are straight alpha and are blended onto the surface at run time by apple_blend above,
 * reached through a pointer in this block's data, with an opacity. The block is position independent (data, then code;
 * no BL out of the block, no MOVW / MOVT), as apple-text.ts's horizontal one.
 *
 * vmeasure r0 = UTF-16 string*, r1 = style, r2 = flags (bit 0: a..z drawn as A..Z)
 *          -> r0 = the sum of the advances of the first 32 units (a unit the style has no glyph for adds nothing),
 *             or -1 when the string pointer is 0 or the style is unknown. Only r0..r3, ip, lr and the flags change.
 * vdraw    r0 = canvas context, r1 = UTF-16 string*, r2 = X (the baseline column), r3 = the centre y,
 *          [sp] = style, [sp+4] = flags, [sp+8] = clip rectangle* {x, y, w, h} (not 0), [sp+12] = opacity (0..256)
 *          -> r0 = 1 drawn, 0 nothing (vmeasure -1, or context 0). For each glyph with ink: blend(context, X - base,
 *             py + oy - y, atlas, [clip & the glyph's rows], opacity, no fade). AAPCS; integers only; no state.
 * The blend function: r0 = context, r1 / r2 = where the image's top-left goes, r3 = image number, [sp] = clip*,
 * [sp+4] = opacity, [sp+8] = fade table* or 0.
 */
export interface AppleVGlyph{cp:number;y:number;h:number;adv:number;oy:number}
export interface AppleVFont{atlas:number;width:number;base:number;height:number;glyphs:readonly AppleVGlyph[]}
export const APPLE_VTEXT_MAX_UNITS=32;
export interface AppleVTextReport{measure:number;draw:number;data:number;length:number;symbols:Record<string,number>;regions:{name:string;address:number;length:number;purpose:string}[]}

/** The vertical block (data, then code at codeOffset: vmeasure at +0, vdraw at +4). Styles are numbered in the order given. */
export function appleVerticalTextBlob(fonts:readonly AppleVFont[],blend:number):{bytes:Uint8Array;codeOffset:number}{
 if(!fonts.length)fail('vertical: no fonts');
 if(!int(blend,1,0xffffffff)||blend%4)fail('vertical: bad blend function');
 const tables=fonts.map((f,s)=>{
  if(!int(f.atlas,1,0xffff)||!int(f.width,1,720)||!int(f.height,1,2048)||!int(f.base,0,f.width))fail(`vertical font ${s}: atlas out of range`);
  if(!f.glyphs.length)fail(`vertical font ${s}: no glyphs`);
  const sorted=[...f.glyphs].sort((p,q)=>p.cp-q.cp);
  for(const [i,g] of sorted.entries()){
   if(!int(g.cp,1,0xffff)||(g.cp>=0xd800&&g.cp<=0xdfff))fail(`vertical font ${s}: code unit ${g.cp} out of range`);
   if(i&&sorted[i-1].cp===g.cp)fail(`vertical font ${s}: code unit ${g.cp} twice`);
   if(!int(g.adv,0,0xffff)||!int(g.oy,-0x8000,0x7fff))fail(`vertical font ${s}: glyph ${g.cp}: advance or offset out of range`);
   if(!int(g.h,0,255)||!int(g.y,0,0xffff)||g.y+g.h>f.height)fail(`vertical font ${s}: glyph ${g.cp}: rows outside the atlas`);
  }
  return {f,sorted};
 });
 // data: N, the blend function, 0, 0; N records {atlas, width | base << 16, count, glyphs offset}; then per font its glyphs
 // sorted by code unit, 16 bytes each {cp | adv << 16, y | h << 16, oy (signed), 0}.
 const n=tables.length,words:number[]=[n,blend,0,0];
 let at=16+16*n;
 for(const t of tables){words.push(t.f.atlas,t.f.width|t.f.base<<16,t.sorted.length,at);at+=16*t.sorted.length;}
 for(const t of tables)for(const g of t.sorted)words.push((g.cp|g.adv<<16)>>>0,(g.y|g.h<<16)>>>0,g.oy>>>0,0);
 let codeOffset=words.length*4;while((codeOffset+16)%64)codeOffset+=4;
 if(encodeImmediate(codeOffset+16)===null)fail('vertical glyph tables too large');
 while(words.length*4<codeOffset)words.push(0);
 const code=assembleWords(`
  b vmeasure; b vdraw
  data_base: sub r0,pc,#${codeOffset+16}; bx lr

  // r0 = code unit, r1 = font record, r2 = data -> r0 = glyph record or 0 (binary search)
  glyph: push {r4,r5}
  ldr ip,[r1,#8]; ldr r1,[r1,#12]; add r1,r2,r1; mov r3,#0
  g_loop: cmp r3,ip; bhs g_none
  add r2,r3,ip; mov r2,r2,lsr #1
  add r4,r1,r2,lsl #4; ldrh r5,[r4]
  cmp r5,r0; beq g_found
  addlo r3,r2,#1
  movhi ip,r2
  b g_loop
  g_found: mov r0,r4; pop {r4,r5}; bx lr
  g_none: mov r0,#0; pop {r4,r5}; bx lr

  vmeasure: push {r4,r5,r6,r7,r8,r9,r10,lr}
  mov r4,r0; mov r5,r1; mov r6,r2
  bl data_base; mov r8,r0
  cmp r4,#0; beq m_fail
  ldr r0,[r8]; cmp r5,r0; bhs m_fail
  add r7,r8,#16; add r7,r7,r5,lsl #4
  mov r5,#0; mov r9,#${APPLE_VTEXT_MAX_UNITS}
  m_loop: ldrh r0,[r4],#2; cmp r0,#0; beq m_done
  subs r9,r9,#1; bmi m_done
  tst r6,#1; beq m_look
  sub r1,r0,#0x61; cmp r1,#25; subls r0,r0,#32
  m_look: mov r1,r7; mov r2,r8; bl glyph
  cmp r0,#0; ldrhne r1,[r0,#2]; addne r5,r5,r1
  b m_loop
  m_done: mov r0,r5; pop {r4,r5,r6,r7,r8,r9,r10,pc}
  m_fail: mvn r0,#0; pop {r4,r5,r6,r7,r8,r9,r10,pc}

  // frame: blend arguments at sp (clip*, opacity, fade), the glyph clip at +16..+28, units left at +32, X - base at +36;
  // the caller's arguments at sp+80 (style, flags, clip*, opacity)
  vdraw: push {r4,r5,r6,r7,r8,r9,r10,r11,lr}; sub sp,sp,#44
  mov r10,r0; mov r4,r1; mov r5,r2; mov r11,r3
  cmp r10,#0; beq d_fail
  mov r0,r4; ldr r1,[sp,#80]; ldr r2,[sp,#84]; bl vmeasure
  cmp r0,#0; blt d_fail
  add r11,r11,r0,lsr #1
  bl data_base; mov r7,r0
  ldr r0,[sp,#80]; add r6,r7,#16; add r6,r6,r0,lsl #4
  ldr r0,[r6,#4]; mov r0,r0,lsr #16; sub r0,r5,r0; str r0,[sp,#36]
  mov r0,#${APPLE_VTEXT_MAX_UNITS}; str r0,[sp,#32]
  d_loop: ldrh r0,[r4],#2; cmp r0,#0; beq d_ok
  ldr r1,[sp,#32]; subs r1,r1,#1; bmi d_ok; str r1,[sp,#32]
  ldr r1,[sp,#84]; tst r1,#1; beq d_look
  sub r1,r0,#0x61; cmp r1,#25; subls r0,r0,#32
  d_look: mov r1,r6; mov r2,r7; bl glyph; cmp r0,#0; beq d_loop
  mov r8,r0
  ldr r9,[r8,#4]; mov r9,r9,lsr #16; cmp r9,#0; beq d_next
  // the glyph's rows on the screen: top = py + oy, height h; clip = caller's clip & [X - base, top, width, h]
  ldr r0,[r8,#8]; add r3,r11,r0
  ldr ip,[sp,#88]
  ldr r0,[ip]; ldr r1,[sp,#36]; cmp r0,r1; movlt r0,r1; str r0,[sp,#16]
  ldr r0,[ip,#4]; cmp r0,r3; movlt r0,r3; str r0,[sp,#20]
  ldr r0,[ip]; ldr r2,[ip,#8]; add r0,r0,r2
  ldr r2,[r6,#4]; mov r2,r2,lsl #16; mov r2,r2,lsr #16; add r1,r1,r2; cmp r0,r1; movgt r0,r1
  ldr r1,[sp,#16]; subs r0,r0,r1; ble d_next; str r0,[sp,#24]
  ldr r0,[ip,#4]; ldr r2,[ip,#12]; add r0,r0,r2
  add r1,r3,r9; cmp r0,r1; movgt r0,r1
  ldr r1,[sp,#20]; subs r0,r0,r1; ble d_next; str r0,[sp,#28]
  add r0,sp,#16; str r0,[sp]; ldr r0,[sp,#92]; str r0,[sp,#4]; mov r0,#0; str r0,[sp,#8]
  ldr r0,[r8,#4]; mov r0,r0,lsl #16; mov r0,r0,lsr #16; sub r2,r3,r0
  mov r0,r10; ldr r1,[sp,#36]; ldr r3,[r6]
  ldr ip,[r7,#4]; mov lr,pc; bx ip
  d_next: ldrh r0,[r8,#2]; sub r11,r11,r0; b d_loop
  d_ok: mov r0,#1; b d_end
  d_fail: mov r0,#0
  d_end: add sp,sp,#44; pop {r4,r5,r6,r7,r8,r9,r10,r11,pc}
 `.replace(/\/\/[^\n]*/g,''),0);
 const bytes=new Uint8Array(codeOffset+code.length*4);
 bytes.set(wordsToBytes(words),0);bytes.set(wordsToBytes(code),codeOffset);
 return {bytes,codeOffset};
}

/** Appends the vertical block. `fonts`: each font's atlas (its registered image number) and glyph table; `blend`: see above. */
export function installAppleVerticalText(patch:Patch,fonts:readonly AppleVFont[],blend:number):AppleVTextReport{
 const blob=appleVerticalTextBlob(fonts,blend);
 const data=patch.append(blob.bytes,64);
 const measure=data+blob.codeOffset,draw=measure+4;
 return {measure,draw,data,length:blob.bytes.length,
  symbols:{apple_vtext_data:data,apple_vtext_measure:measure,apple_vtext_draw:draw},
  regions:[{name:'apple_vtext',address:data,length:blob.bytes.length,purpose:'vertical glyph tables and the panels\' vertical text measure / draw (position independent; blending through a pointer)'}]};
}
