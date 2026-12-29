// SPDX-License-Identifier: GPL-2.0-only
/**
 * GR IV 1.20 / 1.21 live view in the iOS Style theme: the LCD layouts (controller +0x2D4 = 0 / 1) only;
 * the external layouts (2 / 3) stay what the theme's own live view does there.
 *
 * Nothing new is hooked in the camera's code. The theme's live view already owns, for LiveViewController only, the per-frame
 * layout call (privateframe.ts beforeCanvasFrame) and the root's draw (live_root_draw, the private frame's three-argument paint);
 * this file supplies other functions for those two places (liveview.ts picks them when the iOS Style live view is built) and
 * instance vtables (clones of the camera's IconView / AsciiView vtables with their draw slot +0x4C replaced) that the layout
 * call writes into the camera's own views, as bottom.ts does for the mode icon and the exposure groups.
 *  - Every status item stays the camera's own view with the camera's own visibility and content. The layout only moves them
 *    (SetRect, only when the rectangle changes) and picks the vtable they draw with: an image of the iOS Style set drawn instead
 *    of the camera's while the view draws (+0xEA swapped and put back, as bottom_mode_draw does), the text in Inter
 *    (apple-text.ts; the camera's own text drawing when a string cannot be drawn so), or nothing (the camera's defaults that
 *    the iOS Style screen does not show: single drive 164, multi metering 597, shake reduction on 469; the REC dot 116, which
 *    becomes the red time pill; the dial arcs of the exposure groups). The macro icon 412 is the left column's yellow flower
 *    (apple-l-macro; there is no macro button on the right).
 *  - The bottom row (mode icon 27, 28, 29, the exposure groups 30 / 31 / 32,
 *    and group 33 when it is not the left column's exposure compensation) draws nothing; the left column starts with two
 *    readings that are no camera view of their own, the aperture and the shutter speed (shown when the camera shows its own
 *    bottom-row texts 52 / 50): the layout reserves their slots and writes every slot of the column into the RAM table of
 *    the iOS Style touch module (uiskin/apple-touch.ts, tools/appletouch/aptouch.c), which draws those two and takes the column's
 *    taps; while recording the whole column draws nothing; while the module's quick grid is open the column ends at y 410
 *    (its + button sits below). The link words apple_touch_link {context, module, RAM} are filled in by apple-touch.ts
 *    (installed last); while they are 0 nothing of the module is called.
 *  - While a panel or the quick grid is open (the module's answer to 7 is not 0) the top status (STATUS: the
 *    counter, the battery, the card, the connections) draws nothing, as the iPhone's landscape camera shows no status bar
 *    with them; the next frame after they close draws it again (the layout picks the vtables every frame).
 *  - While recording the top status draws nothing either, but the time in its red pill (as the iPhone's).
 *  - The movie page's left column: sound, the shake reduction (view 5), resolution over
 *    frame rate ("4K / 30") and nothing else (LEFT_MOVIE; the iPhone's video page shows its video items only):
 *    the photo page's other items (white balance, focus, exposure compensation, ...) draw nothing there. Sound and
 *    resolution / frame rate are no camera view (102 / 103): the module says whether it draws them (which 13: only values it
 *    knows), the layout reserves their slots and the module draws them (the images 476, 70 / 395, 420 .. 422).
 *  - The focus frames: the views of item 44 (the FrameViews 62 .. 86 and the tracking target's
 *    IconView 87) get instance vtables whose draw asks the module (which 11 / 12) to draw them in the iPhone's style (a 1 px
 *    square with ticks, or a rounded square; in-focus green as the theme's yellow) from the camera's own rectangle, style and
 *    colour; what it does not draw is the camera's own drawing. Nothing of the camera's frame logic changes.
 *  - The right side (more, focal length 28 / 35 / 50, photo / video; the exposure mode button the module draws), the level
 *    line and the recording pill are images of the iOS Style set drawn by the root's draw through live_draw_asset (the camera's
 *    bitmap request, clipped); the module says which of them show (a panel or the grid open) and draws its own over the views.
 * State, all read from the camera when drawn (see the report for the evidence):
 *  - movie: 0x531BE238 (settings byte 0x32 == 1);
 *  - recording: 0x533A9B88, the camera's choice of view 40's REC icon (0x74 while recording, else 0), read once a frame by
 *    the layout; the root's draw takes it from view 16's vtable that the layout set (rec / recOff), so the two agree;
 *  - focal length: the crop factor float at settings + 0x4A0 (getter 0x532A03E8) compared word for word with the camera's
 *    own table 0x53DE5450 {1.0, 1.2524272, 1.7671233}, as the crop item's is-current test 0x531BC7C0 compares them (integers
 *    only here: equal floats of that table are equal words); 28 in movie mode, where the crop does not apply;
 *  - macro: view 4 visible with icon 412 (its update 0x53188E24 sets 412 for the macro setting, 417 / 418 for the limiter): the
 *    left column's flower;
 *  - level: live_level_eligible_all (liveview.ts: landscape, upright, upside down) and the module (aptouch.c which 14
 *    draws it, the iPhone's rules from the roll +0x10C; nothing without the module).
 */
import {UI_SKIN_DESIGN as D,designAsset} from './design';
import {checkedUiVtable} from './vtable';
import {Patch,expectWord,u32le} from '../build';
import {assembleVisualWords as assembleWords} from './visual-arm';
import type {SkinAsset} from './runtime';
import type {UiSkinTopReport} from './top';
import type {UiSkinBottomReport} from './bottom';
import {adr,adrHex} from '../../target';
import {APPLE_IMAGES,APPLE_FONTS} from './apple-data';
import {APPLE3_PLACE} from './apple-data3';
import {installAppleText,appleTextStyles,type AppleTextReport} from './apple-text';

/** The one switch for the text: true draws the camera's live-view texts in Inter (apple-text.ts), false keeps the camera's font. */
export const APPLE_LIVE_TEXT=true;

export interface AppleLiveContext {
 top:UiSkinTopReport;bottom:UiSkinBottomReport;
 /** liveview.ts: live_level_eligible, live_draw_asset, the level's and the root's instance vtables, the level B descriptors. */
 eligible:number;drawAsset:number;levelVtable:number;
 /** liveview.ts, iOS Style builds only: live_level_eligible with the orientations 90 / -90 / 180 too (on the LCD layouts),
  *  and the word holding the address (RAM, apple-touch.ts; 0 until set) of the word this file's root draw sets: 1 on the LCD
  *  layouts, 0 on the external ones */
 eligibleAll:number;levelLcdPtr:number;levelB:{arc:number;arcLevel:number;dot:number;dotLevel:number};
 catalogCapacity:number;
}
export interface AppleLiveReport {
 prepare:number;rootDraw:number;symbols:Record<string,number>;regions:{name:string;address:number;length:number;purpose:string}[];fallbacks:string[];
 text:AppleTextReport|null;
}

const ICON_VT=0x53ecec40,ASCII_VT=0x53ece200,GROUP_VT=0x53ece4e0,FRAME_VT=0x53eceab8;
const ICON_DRAW=0x5359a3fc,ASCII_DRAW=0x53590c40,GROUP_DRAW=0x5359332c,BASE_DRAW=0x535ab380,FRAME_DRAW=0x53599644;
/** The focus frames, item 44's views (afdist.ts): FrameViews 62 .. 86, the tracking target's IconView 87. */
const FRAME_FIRST=62,FRAME_END=87,TARGET=87;
const FONT_SIZE=0x53590458,FONT_MODE=0x5359043c,FG=0x53590414,ALIGN_H=0x53590590,ALIGN_V=0x535905a4,MEASURE=0x535907b0,SET_X=0x535abf2c,SET_Y=0x535abfa8,LAYOUTS=0x53dbf9bc;
const IS_MOVIE=0x531be238,SETTINGS=0x53240c38,CROP_GET=0x532a03e8,CROP_TABLE=0x53de5450,REC_ICON=0x533a9b88;
/** The left column, the top status, the bottom row (view numbers in the controller's list +0x15C). */
// the file format (view 15) is the column's, after the exposure compensation; the top status is the connections (GPS,
// Bluetooth, Wi-Fi), the card and the battery only; the counter (view 16) draws nothing on the live view (the quick grid's
// REMAINING cell shows its text), but the recording time in its pill.
// ISO (104, the module's item) takes the autofocus icon's (view 6) place; view 6 draws nothing (with the bottom row's)
const LEFT=[100,101,3,2,7,104,33,15,9,11,10,5,4],LEFT_MOVIE=[102,5,103],LEFT_DROPPED=LEFT.filter(k=>k<100&&k!==33&&!LEFT_MOVIE.includes(k)),NCOL=Math.max(LEFT.length,LEFT_MOVIE.length),STATUS=[12,13,14,17,34],ARCS=[49,51,53,56,58],GROUP_PARTS:Record<number,number[]>={30:[49,50],31:[51,52],32:[53,54,55],33:[56,57,58,59,60,61]};
const L={x:54,pitch:51,centerY:237,top:33,bottom:441,bottomGrid:410,wbExtra:12},S={right:704,centerY:22,gap:8},B={x:16,centerY:455,gap:14,innerGap:4,isoGap:3,auxGap:6};
if(L.centerY!==((L.top+L.bottom)>>1))throw new Error('apple-live: the column\'s centre is not half way between its top and end');
const METER_X=96;
/** The left column's readings (no camera view: the layout's numbers for them), the module's RAM table (aptouch.c COL:
 *  word 16 the count, then up to 14 entries number | slot top << 8 | slot end << 20), a two-line item's height (the value 16
 *  above its baseline cy - 3, the icon to 18 under it: apple-l-iris / -dial at dy 5, 13 high). */
export const APPLE_LIVE_READING={aperture:100,shutter:101,sound:102,resolution:103,iso:104} as const;
export const APPLE_LIVE_COLUMN={word:16,max:14} as const;
const TWO_LINE_H=34;
/** A crowded column's gap between items (slots as tall as their items + the gap), at most this */
const COL_GAP_MAX=17;
/**
 * Upper bounds on what the layout measures, as top.ts / bottom.ts bound theirs: an icon at most ICON_MAX_W x ICON_MAX_H (top.ts's
 * status roles), in the left column at most the column's width (2 x L.x); texts at most the column's width (left column, its WB
 * fine text as top.ts's wbTextMaxWidth), the status counter top.ts's counterTextMaxWidth, the bottom row's bottom.ts's textMaxWidth.
 * With them the bottom row's groups are never wider than the screen; every rect placed on the root is also fitted into it.
 */
const ICON_MAX_W=160,ICON_MAX_H=40;
/** Top-left corners, the level's pivot, the recording pill's centre (the images' sizes are the images' own). */
export const APPLE_RIGHT={more:[536,60],crop:[537,128],slider:[635,140],mode:[537,370],pillCenterY:22,pillPad:13,pillCenter:360,pillTextTop:4} as const;
/** After the iPhone camera app: the level line's row,
 *  the turn's x (the line goes through (pivot, row + 0.5)), the stubs' left ends, the middle part [seg), the whole yellow line
 *  [line), held upright (x, y) -> (y + t[0], x + t[1]); the focal length's circle on its row (in the column of more and the mode button, where the iPhone has
 *  its shutter: past the line's right end, so the line is whole; the cut stays for a circle on the line). aptouch.c draws it (struct level). */
export const APPLE_LEVEL={row:240,pivot:360,stub:[218,479],seg:[246,474],line:[218,502],t:[120,-120],circle:{cx:561,cy:240.5,r:21.5}} as const;
/** The focal lengths' images (48 x 136, 50 / 35 / 28 from the top, 44 apart): left top (x, y0 + step * index), index 0 / 1
 *  / 2 for 28 / 35 / 50, so the selected one's circle is always at (561, 240.5); none in movie mode. */
export const APPLE_FOCAL={x:537,y0:128,step:44} as const;
const RIGHT=APPLE_RIGHT;

export function installAppleLive(patch:Patch,assets:Record<string,SkinAsset>,ctx:AppleLiveContext):AppleLiveReport{
 const symbols:Record<string,number>={},regions:AppleLiveReport['regions']=[];
 const addr=(r:string,n:number)=>`movw ${r},#${n&65535}; movt ${r},#${n>>>16}`;
 // '@' lines are comments here (the assembler has none)
 const emit=(name:string,source:string):number=>{const src=source.split('\n').filter(l=>!l.trim().startsWith('@')).join('\n');const at=patch.append(a=>assembleWords(src,a),16);symbols[name]=at;regions.push({name,address:at,length:assembleWords(src,at).length*4,purpose:'iOS Style live view (LCD layouts only)'});return at;};
 const data=(name:string,words:number[],align=4):number=>{const at=patch.append(u32le(words),align);symbols[name]=at;regions.push({name,address:at,length:words.length*4,purpose:'iOS Style live view data'});return at;};
 const clone=(name:string,native:number,draw:number):number=>{const at=patch.append(checkedUiVtable(patch,adr(native)),16)+8;symbols[name]=at;regions.push({name,address:at-8,length:0x108,purpose:'Instance vtable; native RTTI and negative slots retained'});patch.setWord(at+0x4c,draw,'appleLive: '+name+' draw');return at;};
 const img=(n:string)=>{const a=assets[n];if(!a)throw new Error('appleLive: image not registered: '+n);return a;};
 const rec=(n:string)=>{const a=img(n);return data('asset_'+n,[a.id,a.width,a.height]);};
 const fallbacks:string[]=[];
 // The camera's functions this file calls or whose data it reads, as 1.20 has them (the 1.21 map relates them).
 for(const [vt,draw] of [[ICON_VT,ICON_DRAW],[ASCII_VT,ASCII_DRAW],[GROUP_VT,GROUP_DRAW],[FRAME_VT,FRAME_DRAW]])expectWord(patch,adr(vt)+0x4c,adr(draw));
 if(NCOL>APPLE_LIVE_COLUMN.max)throw new Error('appleLive: more column items than the module\'s table holds');
 for(const k of [...LEFT,...LEFT_MOVIE])if(k<APPLE_LIVE_READING.aperture&&!LEFT.includes(k)||k>=APPLE_LIVE_READING.aperture&&!(Object.values(APPLE_LIVE_READING) as number[]).includes(k))throw new Error('appleLive: column item '+k);
 expectWord(patch,adr(CROP_GET),0xe2800e4a);expectWord(patch,adr(CROP_GET)+4,0xed900a00);expectWord(patch,adr(CROP_GET)+8,0xe12fff1e); // add r0,r0,#0x4a0; vldr s0,[r0]; bx lr
 [0x3f800000,0x3fa04f89,0x3fe23119].forEach((w,i)=>expectWord(patch,adr(CROP_TABLE)+4*i,w)); // 1.0, 1.2524272, 1.7671233
 expectWord(patch,adr(REC_ICON)+0x18,0xe3500000);expectWord(patch,adr(REC_ICON)+0x1c,0x13a00074);expectWord(patch,adr(REC_ICON)+0x20,0x03a00000);
 expectWord(patch,adr(IS_MOVIE)+0x18,0xe2400001);expectWord(patch,adr(IS_MOVIE)+0x1c,0xe16f0f10); // sub r0,r0,#1; clz r0,r0 (== 1)
 expectWord(patch,adr(SETTINGS),0xe1a0c00d);expectWord(patch,adr(SETTINGS)+4,0xe92dd818);

 // ---- text (apple-text.ts), one switch ----
 const text=APPLE_LIVE_TEXT?installAppleText(patch,assets,APPLE_FONTS):null;
 if(text){Object.assign(symbols,text.symbols);regions.push(...text.regions);}
 else fallbacks.push('APPLE_LIVE_TEXT is off: the live view texts are the camera\'s font at the theme\'s sizes.');
 const st=appleTextStyles,H=(s:'v16w'|'s13g'|'s11g'|'r14w',dflt:number)=>text?text.styles[s].height:dflt;
 const H16=H('v16w',24),H13=H('s13g',20),H11=H('s11g',14),H14=H('r14w',20);
 const top16=text?text.styles.v16w.top:18;
 // "EV" under the value (apple-label-ev, yellow -ev-on when not zero): its ink's top row 4 px under the value's baseline.
 const label=img('apple-label-ev');if(img('apple-label-ev-on').width!==label.width||img('apple-label-ev-on').height!==label.height)throw new Error('appleLive: EV labels differ in size');
 const LABEL_DY=top16+4-1,EV_H=text?LABEL_DY+label.height:H16,EV_W=label.width;
 const WB_DY=-2;

 // ---- images ----
 const map:number[]=[];
 for(const a of APPLE_IMAGES)if(a.nativeId){const r=img(a.n);map.push(a.nativeId,r.id);}
 // the macro icon 412 is the column's flower
 if(APPLE_IMAGES.some(a=>a.nativeId===412))throw new Error('appleLive: 412 has an Apple image already');
 const flower=img('apple-l-macro');if(flower.id>=ctx.catalogCapacity)throw new Error('appleLive: apple-l-macro is past the ink table');
 if(APPLE3_PLACE['apple-l-macro']?.draw!=='write')throw new Error('appleLive: apple-l-macro is not written');
 map.push(412,flower.id);
 map.push(0,0);
 const mapTable=data('apple_icon_map',map);
 const crop=[rec('apple-crop-28'),rec('apple-crop-35'),rec('apple-crop-50')];
 if(crop[1]!==crop[0]+12||crop[2]!==crop[1]+12)throw new Error('appleLive: crop records not consecutive');
 const more=rec('apple-more'),sliderPhoto=rec('apple-slider-photo'),sliderVideo=rec('apple-slider-video');
 const pill=rec('apple-rec-pill'),labelEv=rec('apple-label-ev'),labelEvOn=rec('apple-label-ev-on');
 if(APPLE_FOCAL.x!==RIGHT.crop[0]||APPLE_FOCAL.y0!==RIGHT.crop[1])throw new Error('appleLive: the focal lengths\' place');
 // the pill: one image, drawn as its left and right ends cut at the text's middle, so any width up to the image's
 const PILL_W=img('apple-rec-pill').width,PILL_H=img('apple-rec-pill').height,PILL_Y=RIGHT.pillCenterY-(PILL_H>>1);
 if(PILL_W<2*RIGHT.pillPad+2)throw new Error('appleLive: apple-rec-pill too narrow');
 // the iOS Style touch module (apple-touch.ts fills these in): its context, its entry, its RAM
 const link=data('apple_touch_link',[0,0,0]);
 const leftOrder=data('apple_left_order',[...LEFT,...Array(NCOL-LEFT.length).fill(0)]),leftMovie=data('apple_left_order_movie',[...LEFT_MOVIE,...Array(NCOL-LEFT_MOVIE.length).fill(0)]),statusOrder=data('apple_status_order',[...STATUS].reverse());
 for(const a of APPLE_IMAGES){const r=img(a.n);if(r.id>=ctx.catalogCapacity)throw new Error('appleLive: '+a.n+' is past the ink table ('+r.id+')');}

 // ---- helpers ----
 const blocked=ctx.bottom.symbols.bottom_notification_visible,iconInk=ctx.bottom.symbols.bottom_icon_ink,evNonzero=ctx.bottom.symbols.bottom_ev_nonzero;
 if(!blocked||!iconInk||!evNonzero)throw new Error('appleLive: bottom.ts symbols');
 // r0 = camera icon number -> r0 = the iOS Style image's number, or 0 when the set has none (the camera's is drawn then)
 const lookup=emit('apple_icon_lookup',`
  ${addr('r1',mapTable)}
  scan: ldr r2,[r1],#8; cmp r2,#0; beq none; cmp r2,r0; bne scan
  ldr r0,[r1,#-4]; bx lr
  none: mov r0,#0; bx lr
 `);
 // r0 = IconView -> r0 = ink left, r1 = ink width, r2 = source width, r3 = source height of what it draws (40 x 40 if unknown)
 const iconSize=emit('apple_icon_size',`
  push {r4,lr}; ldrh r4,[r0,#0xea]; mov r0,r4; bl #${lookup}; cmp r0,#0; moveq r0,r4
  bl #${iconInk}; cmp r2,#0; bne ok
  mov r0,#0; mov r1,#40; mov r2,#40; mov r3,#40
  ok: cmp r2,#${ICON_MAX_W}; movgt r2,#${ICON_MAX_W}; cmp r3,#${ICON_MAX_H}; movgt r3,#${ICON_MAX_H}
  cmp r1,r2; movgt r1,r2; cmp r1,#0; movlt r1,#0; sub r4,r2,r1; cmp r0,r4; movgt r0,r4; cmp r0,#0; movlt r0,#0
  pop {r4,pc}
 `);
 // r0 = view, r1 = x, r2 = y, r3 = width, ip = height: the view's SetRect (vtable +0x18) unless it is there already
 const setRect=emit('apple_set_rect',`
  cmp r0,#0; bxeq lr
  push {r4,r5,lr}; sub sp,sp,#20
  ldr r4,[r0,#0x20]; cmp r4,r1; bne set; ldr r4,[r0,#0x24]; cmp r4,r2; bne set
  ldr r4,[r0,#0x28]; cmp r4,r3; bne set; ldr r4,[r0,#0x2c]; cmp r4,ip; beq done
  set: str r1,[sp]; str r2,[sp,#4]; str r3,[sp,#8]; str ip,[sp,#12]; mov r1,sp
  ldr r3,[r0]; ldr r3,[r3,#0x18]; mov lr,pc; bx r3
  done: add sp,sp,#20; pop {r4,r5,pc}
 `);
 // The same, the rect first fitted into the view's parent (+4; its frame +0x20): no larger than it, moved inside it.
 const setRectFit=emit('apple_set_rect_fit',`
  cmp r0,#0; bxeq lr
  push {r4,r5,lr}
  ldr r4,[r0,#4]; cmp r4,#0; beq go
  ldr r5,[r4,#0x28]; cmp r5,#0; ble go
  cmp r3,r5; movgt r3,r5; cmp r3,#0; movlt r3,#0; sub lr,r5,r3; cmp r1,lr; movgt r1,lr; cmp r1,#0; movlt r1,#0
  ldr r5,[r4,#0x2c]; cmp r5,#0; ble go
  cmp ip,r5; movgt ip,r5; cmp ip,#0; movlt ip,#0; sub lr,r5,ip; cmp r2,lr; movgt r2,lr; cmp r2,#0; movlt r2,#0
  go: pop {r4,r5,lr}; b #${setRect}
 `);
 // r0 = group: every shown child of it fitted into it (after the group's own rect is final)
 const fitChildren=emit('apple_fit_children',`
  push {r4,r5,r6,lr}; ldr r4,[r0,#0xc]; ldr r5,[r0,#0x10]
  next: cmp r4,r5; bhs done; ldr r6,[r4],#4; cmp r6,#0; beq next; ldrb r0,[r6,#0x9e]; cmp r0,#0; beq next
  mov r0,r6; ldr r1,[r6,#0x20]; ldr r2,[r6,#0x24]; ldr r3,[r6,#0x28]; ldr ip,[r6,#0x2c]; bl #${setRectFit}; b next
  done: pop {r4,r5,r6,pc}
 `);
 // r0 = AsciiView, r1 = style, r2 = units to skip, r3 = the camera's font size for it -> r0 = width. Sets the camera's font,
 // left and middle (what top.ts / bottom.ts leave on these views too), so that the camera's own drawing (when Inter cannot draw
 // the string) fills the box measured for it.
 const measure=emit('apple_measure_text',`
  push {r4,r5,r6,r7,lr}; sub sp,sp,#12; mov r4,r0; mov r5,r1; mov r6,r2; mov r7,r3
  mov r0,r4; mov r1,r7; mov r2,r7; bl #${adrHex(FONT_SIZE)}
  mov r0,r4; mov r1,#0; bl #${adrHex(ALIGN_H)}
  mov r0,r4; mov r1,#1; bl #${adrHex(ALIGN_V)}
  ${text?`mov r0,r4; mov r1,r5; mov r2,r6; bl #${text.measure}; cmp r0,#0; bge done`:''}
  mov r0,sp; mov r1,r4; bl #${adrHex(MEASURE)}; ldr r0,[sp]; cmp r0,#0; movlt r0,#0
  done: add sp,sp,#12; pop {r4,r5,r6,r7,pc}
 `);
 // r0 = AsciiView -> r0 = 2 when its string starts with "EV", else 0
 const evSkip=emit('apple_ev_skip',`
  ldr r1,[r0,#0xf0]; mov r0,#0; cmp r1,#0; bxeq lr
  ldrh r2,[r1]; cmp r2,#69; bxne lr; ldrh r2,[r1,#2]; cmp r2,#86; moveq r0,#2; bx lr
 `);

 // ---- draws (vtable slot +0x4C: r0 = view, r1 = surface) ----
 const iconDraw=emit('apple_icon_draw',`
  push {r4,r5,r6,lr}; mov r4,r0; mov r5,r1
  ldrh r6,[r4,#0xea]; mov r0,r6; bl #${lookup}; cmp r0,#0; beq native
  strh r0,[r4,#0xea]; mov r0,r4; mov r1,r5; bl #${adrHex(ICON_DRAW)}; strh r6,[r4,#0xea]; pop {r4,r5,r6,pc}
  native: mov r0,r4; mov r1,r5; pop {r4,r5,r6,lr}; b #${adrHex(ICON_DRAW)}
 `);
 // the bottom row's icons give way to a notification, as bottom.ts's groups do
 const yieldDraw=emit('apple_yield_icon_draw',`
  push {r4,r5,r6,lr}; mov r4,r0; mov r5,r1; ldr r0,[r0,#4]; bl #${blocked}; cmp r0,#0; mov r0,r4; mov r1,r5
  pop {r4,r5,r6,lr}; bne #${adrHex(BASE_DRAW)}; b #${iconDraw}
 `);
 const emptyDraw=emit('apple_empty_draw',`b #${adrHex(BASE_DRAW)}`);
 // a focus frame's / the target's draw: the module draws it (1: then the base draw, the view's children) or the
 // camera's own draw (0, or no module)
 const moduleDraw=(name:string,which:number,native:number)=>emit(name,`
  push {r4,r5,r6,lr}; mov r4,r0; mov r5,r1
  ${addr('r0',link)}; ldr ip,[r0,#4]; cmp ip,#0; beq native
  ldr r0,[r0]; mov r1,#${which}; mov r2,r4; mov r3,r5; mov lr,pc; bx ip; cmp r0,#0; beq native
  mov r0,r4; mov r1,r5; pop {r4,r5,r6,lr}; b #${adrHex(BASE_DRAW)}
  native: mov r0,r4; mov r1,r5; pop {r4,r5,r6,lr}; b #${adrHex(native)}
 `);
 const frameDraw=moduleDraw('apple_frame_draw',11,FRAME_DRAW),targetDraw=moduleDraw('apple_target_draw',12,ICON_DRAW);
 // A text view's draw: Inter in `style` (EV-aware: "EV+0.3" is drawn "+0.3", yellow when not zero, with "EV" under it), centred
 // in the view's absolute frame; the camera's own drawing (foreground `fg` for the time of the call, 0 = its own) otherwise.
 const textDraw=(name:string,style:number,fg:number,ev:boolean)=>emit(name,`
  push {r4,r5,r6,r7,r8,lr}; sub sp,sp,#16; mov r4,r0; mov r5,r1
  ${text?`
  ldrb r0,[r4,#0x9e]; cmp r0,#0; beq native; ldrb r0,[r4,#0xed]; cmp r0,#0; beq native; ldr r0,[r4,#0xf0]; cmp r0,#0; beq native
  mov r7,#0; mov r8,#${style}
  ${ev?`mov r0,r4; bl #${evSkip}; mov r7,r0; cmp r7,#0; beq styled; mov r0,r4; bl #${evNonzero}; cmp r0,#0; movne r8,#${st.v16y}`:''}
  styled: str r8,[sp]; str r7,[sp,#4]; mov r0,#1; str r0,[sp,#8]; add r0,r4,#0x64; str r0,[sp,#12]
  ldr r2,[r4,#0x30]; ldr r0,[r4,#0x38]; add r2,r2,r0,asr #1; ldr r3,[r4,#0x34]
  mov r0,r5; mov r1,r4; bl #${text.draw}; cmp r0,#0; beq native
  ${ev?`cmp r7,#0; beq finish
  add r0,r4,#0x64; str r0,[sp]
  ldr r1,[r4,#0x30]; ldr r0,[r4,#0x38]; add r1,r1,r0,asr #1; sub r1,r1,#${EV_W>>1}; ldr r2,[r4,#0x34]; add r2,r2,#${LABEL_DY}
  cmp r8,#${st.v16w}; ${addr('r3',labelEv)}; ${addr('ip',labelEvOn)}; movne r3,ip
  mov r0,r5; bl #${ctx.drawAsset}`:''}
  finish: mov r0,r4; mov r1,r5; bl #${adrHex(BASE_DRAW)}; b out`:''}
  native:
  ${ev?`mov r0,r4; bl #${evNonzero}; cmp r0,#0; ldrb r6,[r4,#0xea]; movne r0,#248; strbne r0,[r4,#0xea]`:fg?`ldrb r6,[r4,#0xea]; mov r0,#${fg}; strb r0,[r4,#0xea]`:''}
  mov r0,r4; mov r1,r5; bl #${adrHex(ASCII_DRAW)}
  ${ev||fg?`strb r6,[r4,#0xea]`:''}
  out: add sp,sp,#16; pop {r4,r5,r6,r7,r8,pc}
 `);
 const valueDraw=textDraw('apple_value_text_draw',st.v16w,0,true);
 const countDraw=textDraw('apple_count_text_draw',st.s13g,240,false);
 const smallDraw=textDraw('apple_small_text_draw',st.s11g,240,false);
 const recDraw=textDraw('apple_rec_text_draw',st.r14w,0,false);
 const VT={
  icon:clone('apple_icon_vtable',ICON_VT,iconDraw),yield:clone('apple_yield_vtable',ICON_VT,yieldDraw),emptyIcon:clone('apple_empty_icon_vtable',ICON_VT,emptyDraw),
  value:clone('apple_value_vtable',ASCII_VT,valueDraw),count:clone('apple_count_vtable',ASCII_VT,countDraw),small:clone('apple_small_vtable',ASCII_VT,smallDraw),
  rec:clone('apple_rec_vtable',ASCII_VT,recDraw),emptyText:clone('apple_empty_text_vtable',ASCII_VT,emptyDraw),
  // view 16 while recording without the pill (hidden, or no time to show): draws nothing. With `rec` it is the frame's record of
  // the recording state for the root's draw (prepare reads the recorder once per frame).
  recOff:clone('apple_rec_off_vtable',ASCII_VT,emptyDraw),
  // the focus frames (FrameView) and the tracking target (IconView 87)
  frame:clone('apple_frame_vtable',FRAME_VT,frameDraw),target:clone('apple_target_vtable',ICON_VT,targetDraw),
 };
 const iconVts=[VT.icon,VT.yield,VT.emptyIcon],textVts=[VT.value,VT.count,VT.small,VT.rec,VT.emptyText,VT.recOff];
 const groupVt=ctx.bottom.symbols.bottom_group_vtable,histVt=ctx.bottom.symbols.bottom_histogram_vtable,notifyVt=ctx.bottom.symbols.bottom_notification_vtable;
 if(!groupVt||!histVt||!notifyVt)throw new Error('appleLive: bottom.ts vtables');
 const V=(k:number)=>0x15c+4*k;
 const setVt=(reg:string,vt:number)=>`${addr('r1',vt)}; str r1,[${reg}]`;

 // The camera's IconView / AsciiView vtable for each of this file's, for the external layouts.
 const restore=data('apple_vtable_restore',[...iconVts.flatMap(v=>[v,adr(ICON_VT)]),...textVts.flatMap(v=>[v,adr(ASCII_VT)]),VT.frame,adr(FRAME_VT),VT.target,adr(ICON_VT),0,0]);
 // r0 = controller -> r0 = 1 when exposure group 33 shows the exposure compensation (57): then it is an item of the left column
 // (the remaining time 59 and the ruler 60 / 61 are never drawn; the bottom row draws nothing).
 const visible=(k:number,yes:string)=>`ldr r1,[r0,#${V(k)}]; cmp r1,#0; ldrbne r1,[r1,#0x9e]; cmpne r1,#0; ${yes}`;
 const evOnly=emit('apple_ev_only',`
  ${visible(33,'beq no')}; ${visible(57,'beq no')}
  mov r0,#1; bx lr
  no: mov r0,#0; bx lr
 `);

 // ---- the layout (r0 = controller), before every frame ----
 // Records of the left column on the stack (sp + 0, 32 bytes each, up to 12): view, number, ink left, ink width, source width,
 // source height, WB fine text width (0 none). Then the count, the extra height, recording, EV in the column, the module's
 // answer (bit 0: the grid is open, bit 1: a panel), its RAM (0: none), the column's lowest y.
 const F={count:32*NCOL,extra:32*NCOL+4,rec:32*NCOL+8,evcol:32*NCOL+12,flags:32*NCOL+16,ram:32*NCOL+20,bottom:32*NCOL+24,order:32*NCOL+28,frame:32*NCOL+36};
 if((F.frame+36)%8)throw new Error('appleLive: prepare frame not 8-aligned');
 const COL=4*APPLE_LIVE_COLUMN.word;
 const prepare=emit('apple_prepare',`
  push {r4,r5,r6,r7,r8,r9,r10,r11,lr}; sub sp,sp,#${F.frame}; mov r4,r0
  ldrb r0,[r4,#0x2d4]; cmp r0,#1; bhi external
  ldr r0,[r4,#${V(37)}]; cmp r0,#0; beq nohist; ${setVt('r0',histVt)}; nohist:
  ldr r0,[r4,#${V(47)}]; cmp r0,#0; beq nonotify; ${setVt('r0',notifyVt)}; nonotify:
  @ every camera IconView among the screen's items draws the iOS Style image of its icon when the set has one
  mov r6,#2
  subst: add r0,r4,r6,lsl #2; ldr r0,[r0,#0x15c]; cmp r0,#0; beq substnext; ldr r1,[r0]; ${addr('r2',adr(ICON_VT))}; cmp r1,r2; bne substnext
  ${setVt('r0',VT.icon)}
  substnext: add r6,r6,#1; cmp r6,#62; blo subst
  @ the focus frames 62 .. 86 (the camera's FrameView vtable) and the tracking target 87 (the camera's IconView's)
  mov r6,#${FRAME_FIRST}
  frames: add r0,r4,r6,lsl #2; ldr r0,[r0,#0x15c]; cmp r0,#0; beq framenext; ldr r1,[r0]; ${addr('r2',adr(FRAME_VT))}; cmp r1,r2; bne framenext
  ${setVt('r0',VT.frame)}
  framenext: add r6,r6,#1; cmp r6,#${FRAME_END}; blo frames
  ldr r0,[r4,#${V(TARGET)}]; cmp r0,#0; beq notarget; ldr r1,[r0]; ${addr('r2',adr(ICON_VT))}; cmp r1,r2; bne notarget; ${setVt('r0',VT.target)}; notarget:
  bl #${adrHex(REC_ICON)}; str r0,[sp,#${F.rec}]
  @ the column's order: the movie page's (LEFT_MOVIE) in movie mode
  bl #${adrHex(IS_MOVIE)}; cmp r0,#0; ${addr('r0',leftOrder)}; ${addr('r1',leftMovie)}; movne r0,r1; str r0,[sp,#${F.order}]
  mov r0,r4; bl #${evOnly}; str r0,[sp,#${F.evcol}]
  mov r0,#0; str r0,[sp,#${F.count}]; str r0,[sp,#${F.extra}]
  @ the iOS Style touch module (apple-touch.ts): its RAM, and its answer (7: bit 0 the grid is open, bit 1 a panel)
  ${addr('r0',link)}; ldr r1,[r0,#8]; str r1,[sp,#${F.ram}]; mov r1,#0; str r1,[sp,#${F.flags}]
  ldr ip,[r0,#4]; cmp ip,#0; beq nolink; ldr r0,[r0]; mov r1,#7; mov r2,r4; mov r3,#0; mov lr,pc; bx ip; str r0,[sp,#${F.flags}]
  nolink: ldr r0,[sp,#${F.flags}]; tst r0,#1; movw r0,#${L.bottom}; movwne r0,#${L.bottomGrid}; str r0,[sp,#${F.bottom}]
  ldr r0,[sp,#${F.ram}]; cmp r0,#0; movne r1,#0; strne r1,[r0,#${COL}]
  ldr r0,[r4,#${V(40)}]; cmp r0,#0; beq norec; ${setVt('r0',VT.emptyIcon)}; norec:
  @ views 8 and 16 keep what top.ts sets on them on these layouts (the LCD font, its colours): the external layouts then start
  @ from the same state as the theme's
  ${[[8,D.viewfinder.top.colorIndex],[16,D.viewfinder.top.counterColorIndex]].map(([k,c])=>`ldr r0,[r4,#${V(k)}]; cmp r0,#0; beq lcd${k}; mov r1,#0; bl #${adrHex(FONT_MODE)}
  ldr r0,[r4,#${V(k)}]; mov r1,#${c}; bl #${adrHex(FG)}
  ldr r0,[r4,#${V(k)}]; ${setVt('r0',VT.emptyText)}; lcd${k}:`).join('\n')}
  @ --- recording: the left column draws nothing (its readings are not drawn: the module's table stays empty) ---
  ldr r0,[sp,#${F.rec}]; cmp r0,#0; beq lcollectstart
  mov r6,#0
  lrec: ${addr('r0',leftOrder)}; ldr r5,[r0,r6,lsl #2]; cmp r5,#${APPLE_LIVE_READING.aperture}; bhs lrecnext
  add r0,r4,r5,lsl #2; ldr r8,[r0,#0x15c]; cmp r8,#0; beq lrecnext
  cmp r5,#33; beq lrecnext; ${setVt('r8',VT.emptyIcon)}
  lrecnext: add r6,r6,#1; cmp r6,#${LEFT.length}; blo lrec
  b status
  @ --- the left column: collect ---
  @ the movie page's column is its own: the photo page's other items draw nothing (group 33: not the column's)
  lcollectstart: ldr r0,[sp,#${F.order}]; ${addr('r1',leftMovie)}; cmp r0,r1; bne lcollect0
  ${LEFT_DROPPED.map(k=>`ldr r0,[r4,#${V(k)}]; cmp r0,#0; beq ldrop${k}; ${setVt('r0',VT.emptyIcon)}; ldrop${k}:`).join('\n')}
  mov r0,#0; str r0,[sp,#${F.evcol}]
  lcollect0: mov r6,#0; mov r7,sp
  lcollect: ldr r0,[sp,#${F.order}]; ldr r5,[r0,r6,lsl #2]; cmp r5,#0; beq lnext
  cmp r5,#${APPLE_LIVE_READING.aperture}; blo lview
  cmp r5,#${APPLE_LIVE_READING.sound}; blo lreading
  @ the movie items (sound, resolution / frame rate): when the module draws them (which 13), a slot as a reading's
  ${addr('r0',link)}; ldr ip,[r0,#4]; cmp ip,#0; beq lnext; ldr r0,[r0]; mov r1,#13; mov r2,r5; mov r3,#0; mov lr,pc; bx ip; cmp r0,#0; beq lnext
  mov r8,#0; str r8,[r7,#8]; mov r0,#${2*L.x}; str r0,[r7,#12]; str r0,[r7,#16]; mov r0,#${TWO_LINE_H}; str r0,[r7,#20]; b lstore
  lreading:
  @ the aperture / shutter reading: when the camera shows its group 31 / 30 and its text 52 / 50 with a string (the module
  @ draws it at the slot, two lines: the value, its icon under it)
  cmp r5,#${APPLE_LIVE_READING.aperture}; ldreq r8,[r4,#${V(31)}]; ldrne r8,[r4,#${V(30)}]; cmp r8,#0; beq lnext; ldrb r0,[r8,#0x9e]; cmp r0,#0; beq lnext
  cmp r5,#${APPLE_LIVE_READING.aperture}; ldreq r8,[r4,#${V(52)}]; ldrne r8,[r4,#${V(50)}]; cmp r8,#0; beq lnext; ldrb r0,[r8,#0x9e]; cmp r0,#0; beq lnext
  ldr r0,[r8,#0xf0]; cmp r0,#0; beq lnext; ldrh r0,[r0]; cmp r0,#0; beq lnext
  mov r0,#0; str r0,[r7,#8]; mov r0,#${2*L.x}; str r0,[r7,#12]; str r0,[r7,#16]; mov r0,#${TWO_LINE_H}; str r0,[r7,#20]; b lstore
  lview: add r0,r4,r5,lsl #2; ldr r8,[r0,#0x15c]; cmp r8,#0; beq lnext
  ldrb r0,[r8,#0x9e]; cmp r0,#0; beq lnext
  cmp r5,#33; bne licon
  ldr r0,[sp,#${F.evcol}]; cmp r0,#0; beq lnext
  ldr r9,[r4,#${V(57)}]
  mov r0,r9; bl #${evSkip}; mov r2,r0; mov r0,r9; mov r1,#${st.v16w}; mov r3,#16; bl #${measure}; mov r10,r0
  cmp r10,#${EV_W}; movlt r10,#${EV_W}; cmp r10,#${2*L.x}; movgt r10,#${2*L.x}
  mov r0,#0; str r0,[r7,#8]; str r10,[r7,#12]; str r10,[r7,#16]; mov r0,#${EV_H}; str r0,[r7,#20]; b lstore
  licon: ldrh r0,[r8,#0xea]
  cmp r5,#2; bne ldef10; cmp r0,#164; beq lhide
  ldef10: cmp r5,#10; bne ldef5; movw r1,#597; cmp r0,r1; beq lhide
  ldef5: cmp r5,#5; bne lshown; movw r1,#469; cmp r0,r1; beq lhide
  lshown: ${setVt('r8',VT.icon)}
  mov r0,r8; bl #${iconSize}; cmp r2,#${2*L.x}; movgt r2,#${2*L.x}; cmp r1,r2; movgt r1,r2; sub ip,r2,r1; cmp r0,ip; movgt r0,ip
  str r0,[r7,#8]; str r1,[r7,#12]; str r2,[r7,#16]; str r3,[r7,#20]
  lstore: str r8,[r7]; str r5,[r7,#4]; mov r0,#0; str r0,[r7,#24]
  cmp r5,#7; bne lcount
  ldr r9,[r4,#${V(8)}]; cmp r9,#0; beq lcount; ldrb r0,[r9,#0x9e]; cmp r0,#0; beq lcount
  ldr r0,[r9,#0xf0]; cmp r0,#0; beq lcount; ldrh r0,[r0]; cmp r0,#0; beq lcount
  mov r0,r9; mov r1,#${st.s11g}; mov r2,#0; mov r3,#10; bl #${measure}; cmp r0,#0; ble lcount; cmp r0,#${Math.min(D.viewfinder.top.wbTextMaxWidth,2*L.x)}; movgt r0,#${Math.min(D.viewfinder.top.wbTextMaxWidth,2*L.x)}
  str r0,[r7,#24]; ldr r0,[sp,#${F.extra}]; add r0,r0,#${L.wbExtra}; str r0,[sp,#${F.extra}]; ${setVt('r9',VT.small)}
  lcount: ldr r0,[sp,#${F.count}]; add r0,r0,#1; str r0,[sp,#${F.count}]; add r7,r7,#32; b lnext
  lhide: ${setVt('r8',VT.emptyIcon)}
  lnext: add r6,r6,#1; cmp r6,#${NCOL}; blo lcollect
  @ --- the left column: pitch 51; when that would leave y ${L.top}..${L.bottom}, each slot as tall as its item
  @ and one gap (${COL_GAP_MAX} at most, as large as fits: r10 = gap | 0x10000); without room for that, one pitch less and less ---
  ldr r6,[sp,#${F.count}]; cmp r6,#0; beq status
  ldr r9,[sp,#${F.extra}]; mov r10,#${L.pitch}; ldr r1,[sp,#${F.bottom}]; sub r1,r1,#${L.top}
  mul r0,r6,r10; add r0,r0,r9; cmp r0,r1; ble pitched
  mov r2,r9; mov r3,r6; mov r7,sp
  lsum: ldr ip,[r7,#20]; add r2,r2,ip; add r7,r7,#32; subs r3,r3,#1; bne lsum
  mov r10,#${COL_GAP_MAX}
  lgap: mul r0,r6,r10; add r0,r0,r2; cmp r0,r1; ble lgapped; subs r10,r10,#1; bpl lgap
  mov r10,#${L.pitch}
  pitch: mul r0,r6,r10; add r0,r0,r9; cmp r0,r1; ble pitched; cmp r10,#1; ble pitched; sub r10,r10,#1; b pitch
  lgapped: orr r10,r10,#0x10000
  @ centred between the top and the column's end (y ${L.centerY} normally; higher with the grid open, its + below)
  pitched: ldr r11,[sp,#${F.bottom}]; add r11,r11,#${L.top}; mov r11,r11,asr #1; sub r11,r11,r0,asr #1
  mov r7,sp
  lplace: ldr r8,[r7]; ldr r5,[r7,#4]; ldr r9,[r7,#20]; add r9,r9,r10; tst r10,#0x10000; subne r9,r9,#0x10000; moveq r9,r10; add r9,r11,r9,asr #1
  @ the module's table: number | slot top << 8 | slot end << 20 (the WB item's slot with its fine text's extra height)
  ldr r0,[sp,#${F.ram}]; cmp r0,#0; beq ltable
  ldr r1,[r0,#${COL}]; cmp r1,#${APPLE_LIVE_COLUMN.max}; bhs ltable; add r2,r0,r1,lsl #2; add r1,r1,#1; str r1,[r0,#${COL}]
  ldr r3,[r7,#20]; add r3,r3,r10; tst r10,#0x10000; subne r3,r3,#0x10000; moveq r3,r10; add r3,r11,r3; ldr ip,[r7,#24]; cmp ip,#0; addne r3,r3,#${L.wbExtra}; orr r3,r5,r3,lsl #20; orr r3,r3,r11,lsl #8; str r3,[r2,#${COL+4}]
  ltable: cmp r5,#${APPLE_LIVE_READING.aperture}; bhs lplaced
  cmp r5,#33; bne lplaceicon
  ldr r3,[r7,#16]; mov r1,#${L.x}; sub r1,r1,r3,asr #1; ldr ip,[r7,#20]; sub r2,r9,ip,asr #1
  cmp r2,#${L.top}; movlt r2,#${L.top}; ldr r0,[sp,#${F.bottom}]; sub r0,r0,ip; cmp r2,r0; movgt r2,r0
  mov r0,r8; bl #${setRectFit}; ${addr('r1',adr(GROUP_VT))}; str r1,[r8]
  ldr r0,[r4,#${V(57)}]; ${setVt('r0',VT.value)}; mov r1,#0; mov r2,#0; ldr r3,[r7,#16]; ldr ip,[r7,#20]; bl #${setRect}
  ${[56,58,60,61].map(k=>`ldr r0,[r4,#${V(k)}]; cmp r0,#0; beq lpart${k}; ${setVt('r0',VT.emptyIcon)}; mov r1,#0; mov r2,#0; mov r3,#1; mov ip,#1; bl #${setRect}; lpart${k}:`).join('\n')}
  ldr r0,[r4,#${V(59)}]; cmp r0,#0; beq lpart59; ${setVt('r0',VT.emptyText)}; mov r1,#0; mov r2,#0; mov r3,#1; mov ip,#1; bl #${setRect}; lpart59:
  b lplaced
  lplaceicon: ldr r0,[r7,#8]; ldr r1,[r7,#12]; mov r2,#${L.x}; sub r2,r2,r0; sub r1,r2,r1,asr #1
  ldr ip,[r7,#20]; sub r2,r9,ip,asr #1; cmp r2,#${L.top}; movlt r2,#${L.top}; ldr r0,[sp,#${F.bottom}]; sub r0,r0,ip; cmp r2,r0; movgt r2,r0
  ldr r3,[r7,#16]; cmp r1,#0; movlt r1,#0; mov r0,r8; bl #${setRectFit}
  ldr r3,[r7,#24]; cmp r3,#0; beq lplaced
  ldr r0,[r4,#${V(8)}]; mov r1,#${L.x}; sub r1,r1,r3,asr #1; ldr ip,[r7,#20]; add r2,r9,ip,asr #1; sub r2,r2,#${-WB_DY}; mov ip,#${H11}; bl #${setRectFit}
  add r11,r11,#${L.wbExtra}
  lplaced: ldr r0,[r7,#20]; add r0,r0,r10; tst r10,#0x10000; subne r0,r0,#0x10000; moveq r0,r10; add r11,r11,r0; add r7,r7,#32; subs r6,r6,#1; bne lplace
  @ --- the top status, right to left from x = ${S.right} ---
  status: movw r9,#${S.right}; mov r6,#0
  sloop: ${addr('r0',statusOrder)}; ldr r5,[r0,r6,lsl #2]; add r0,r4,r5,lsl #2; ldr r8,[r0,#0x15c]; cmp r8,#0; beq snext
  @ a panel or the grid open (the module's answer): the whole group draws nothing (view 16 while recording is the pill's, below)
  ldr r0,[sp,#${F.flags}]; tst r0,#3; bne shide
  @ recording: the same, but view 16 (the time in the pill, below)
  ldr r0,[sp,#${F.rec}]; cmp r0,#0; beq sshown; cmp r5,#16; beq snext; ${setVt('r8',VT.emptyIcon)}; b snext
  shide: cmp r5,#16; beq stext; ${setVt('r8',VT.emptyIcon)}; b snext
  stext: ${setVt('r8',VT.emptyText)}; b snext
  sshown: ldrb r0,[r8,#0x9e]; cmp r0,#0; beq snext
  cmp r5,#16; bne sicon
  ldr r0,[sp,#${F.rec}]; cmp r0,#0; bne snext
  ${setVt('r8',VT.count)}; mov r0,r8; mov r1,#${st.s13g}; mov r2,#0; mov r3,#13; bl #${measure}; cmp r0,#0; ble snext
  cmp r0,#${D.viewfinder.top.counterTextMaxWidth}; movgt r0,#${D.viewfinder.top.counterTextMaxWidth}
  mov r3,r0; sub r1,r9,r3; mov r2,#${S.centerY-(H13>>1)}; mov ip,#${H13}; mov r0,r8; bl #${setRectFit}
  ldr r0,[r8,#0x28]; sub r9,r9,r0; sub r9,r9,#${S.gap}; b snext
  sicon: ${setVt('r8',VT.icon)}; mov r0,r8; bl #${iconSize}; cmp r1,#0; ble snext
  mov r10,r1; sub r1,r9,r1; sub r1,r1,r0; mov ip,r3; mov r3,r2; mov r2,#${S.centerY}; sub r2,r2,ip,asr #1; cmp r2,#0; movlt r2,#0; mov r0,r8; bl #${setRectFit}
  sub r9,r9,r10; sub r9,r9,#${S.gap}
  snext: add r6,r6,#1; cmp r6,#${STATUS.length}; blo sloop
  @ --- the recording time in the pill: only when view 16 is shown and has a time (measured wider than 0). View 16's vtable is
  @ the frame's record for the root's draw: rec = recording with the pill (sized from this frame), recOff = recording without
  @ it; either way the root's draw then leaves out more, photo / video and macro
  ldr r0,[sp,#${F.rec}]; cmp r0,#0; beq bottom
  ldr r8,[r4,#${V(16)}]; cmp r8,#0; beq bottom
  ${setVt('r8',VT.recOff)}
  @ the grid or the EV panel open while recording: no pill either (the panel is over its place)
  ldr r0,[sp,#${F.flags}]; tst r0,#3; bne bottom
  ldrb r0,[r8,#0x9e]; cmp r0,#0; beq bottom; ldrb r0,[r8,#0xed]; cmp r0,#0; beq bottom
  ldr r0,[r8,#0xf0]; cmp r0,#0; beq bottom; ldrh r0,[r0]; cmp r0,#0; beq bottom
  mov r0,r8; mov r1,#${st.r14w}; mov r2,#0; mov r3,#14; bl #${measure}; cmp r0,#0; ble bottom
  cmp r0,#${PILL_W-2*RIGHT.pillPad}; movgt r0,#${PILL_W-2*RIGHT.pillPad}
  ${setVt('r8',VT.rec)}
  @ the r14w strip's top ${RIGHT.pillTextTop} px under the pill's (the atlas's convention)
  mov r3,r0; mov r1,#${RIGHT.pillCenter}; sub r1,r1,r3,asr #1; mov r2,#${PILL_Y+RIGHT.pillTextTop}; mov ip,#${H14}; mov r0,r8; bl #${setRectFit}
  @ --- the bottom row: nothing of it is drawn. Its views stay the camera's (the module reads the mode icon 27 and the
  @ texts 50 / 52 / 55); their draws are the empty ones; group 33 when it is not the column's exposure compensation (or while
  @ recording) the same ---
  bottom:
  ${[6,21,27,28,29].map(k=>`ldr r0,[r4,#${V(k)}]; cmp r0,#0; beq b${k}; ${setVt('r0',VT.emptyIcon)}; b${k}:`).join('\n')}
  ldr r0,[sp,#${F.evcol}]; ldr r1,[sp,#${F.rec}]; cmp r1,#0; movne r0,#0; str r0,[sp,#${F.evcol}]
  ${[30,31,32,33].map(g=>`
  ${g===33?`ldr r0,[sp,#${F.evcol}]; cmp r0,#0; bne g${g}`:''}
  ldr r8,[r4,#${V(g)}]; cmp r8,#0; beq g${g}; ${addr('r1',adr(GROUP_VT))}; str r1,[r8]
  ${GROUP_PARTS[g].map(k=>`ldr r0,[r4,#${V(k)}]; cmp r0,#0; beq p${k}; ${setVt('r0',[50,52,55,57,59].includes(k)?VT.emptyText:VT.emptyIcon)}; p${k}:`).join('\n')}
  g${g}:`).join('\n')}
  @ --- the guide line 38 above the bottom row (as bottom.ts), the focus scale 26 right of the left column ---
  ldr r0,[r4,#${V(38)}]; cmp r0,#0; beq noguide; movw r1,#${D.viewfinder.bottom.guideY}; bl #${adrHex(SET_Y)}; noguide:
  ldr r0,[r4,#${V(26)}]; cmp r0,#0; beq done; ldr r1,[r0,#0x20]; cmp r1,#${METER_X}; beq done; mov r1,#${METER_X}; bl #${adrHex(SET_X)}
  b done
  @ --- external layouts: the camera's vtables back on every view this layout changed, then the theme's own layout ---
  external: cmp r0,#3; bhi done
  mov r6,#2
  xloop: add r0,r4,r6,lsl #2; ldr r0,[r0,#0x15c]; cmp r0,#0; beq xnext; ldr r1,[r0]; ${addr('r2',restore)}
  xscan: ldr r3,[r2],#8; cmp r3,#0; beq xnext; cmp r3,r1; bne xscan; ldr r3,[r2,#-4]; str r3,[r0]
  xnext: add r6,r6,#1; cmp r6,#${FRAME_END+1}; blo xloop
  ldr r0,[r4,#${V(26)}]; cmp r0,#0; beq xmeter; ldrb r1,[r4,#0x2d4]; add r2,r1,r1,lsl #1; mov r2,r2,lsl #7; ${addr('r3',adr(LAYOUTS)+26*8)}; ldr r1,[r3,r2]; bl #${adrHex(SET_X)}
  xmeter: mov r0,r4; bl #${ctx.top.prepare}; mov r0,r4; bl #${ctx.bottom.prepare}
  done: add sp,sp,#${F.frame}; pop {r4,r5,r6,r7,r8,r9,r10,r11,pc}
 `);

 // ---- what the root's draw reads ----
 // r0 = 0 / 1 / 2: the focal length 28 / 35 / 50 (28 in movie mode and for a value not in the camera's table)
 const cropIndex=emit('apple_crop_index',`
  push {r4,lr}; bl #${adrHex(IS_MOVIE)}; cmp r0,#0; movne r0,#0; popne {r4,pc}
  bl #${adrHex(SETTINGS)}; ldr r1,[r0,#0x4a0]; ${addr('r2',adr(CROP_TABLE))}
  ldr r3,[r2,#4]; cmp r1,r3; moveq r0,#1; popeq {r4,pc}
  ldr r3,[r2,#8]; cmp r1,r3; moveq r0,#2; movne r0,#0; pop {r4,pc}
 `);
 // r0 = controller -> r0 = 1 when view 4 shows the macro icon
 const macroOnFn=emit('apple_macro_on',`
  ldr r0,[r0,#${V(4)}]; cmp r0,#0; bxeq lr; ldrb r1,[r0,#0x9e]; cmp r1,#0; moveq r0,#0; bxeq lr
  ldrh r1,[r0,#0xea]; movw r2,#412; cmp r1,r2; moveq r0,#1; movne r0,#0; bx lr
 `);

 // ---- the root's draw (the private frame's paint: r0 = root, r1 = surface, r2 = controller) ----
 // handnight.ts ends it with its processing screen: the same first three words and the one return at the end as liveview.ts's.
 const A=ctx.levelB;
 const rootDraw=emit('live_root_draw',`
  push {r4,r5,r6,r7,r8,r9,r10,lr}; mov r4,r0; mov r5,r1
  mov r6,r2; ldrb r0,[r6,#0x2d4]; ${addr('r1',ctx.levelLcdPtr)}; ldr r1,[r1]; cmp r0,#1; movls r2,#1; movhi r2,#0; cmp r1,#0; strne r2,[r1]
  cmp r0,#1; bhi external
  sub sp,sp,#32; mov r7,#0
  @ recording (r7) as prepare read it for this frame: view 16's vtable rec (with the pill) or recOff (without)
  ldr r8,[r6,#${V(16)}]; cmp r8,#0; beq lnative; ldr r0,[r8]
  ${addr('r1',VT.recOff)}; cmp r0,r1; moveq r7,#1; ${addr('r1',VT.rec)}; cmp r0,r1; bne lnative; mov r7,#1
  ldrb r0,[r4,#0x9e]; cmp r0,#0; beq lnative; ldrb r0,[r8,#0x9e]; cmp r0,#0; beq lnative
  @ the red pill behind the time (drawn before the views): its left and right parts of the image (PILL_W wide, 140 x 35 as in the iPhone camera app), cut at the middle
  ldr r0,[r8,#0x38]; add r0,r0,#${2*RIGHT.pillPad}; movw r1,#${PILL_W}; cmp r0,r1; movgt r0,r1; mov r9,r0
  mov r10,#${RIGHT.pillCenter}; sub r10,r10,r9,asr #1
  add r0,sp,#8; str r10,[r0]; mov r1,#${PILL_Y}; str r1,[r0,#4]; mov r1,r9,asr #1; str r1,[r0,#8]; mov r1,#${PILL_H}; str r1,[r0,#12]; str r0,[sp]
  mov r0,r5; mov r1,r10; mov r2,#${PILL_Y}; ${addr('r3',pill)}; bl #${ctx.drawAsset}
  add r0,sp,#8; mov r1,r9,asr #1; add r2,r10,r1; str r2,[r0]; sub r1,r9,r1; str r1,[r0,#8]; str r0,[sp]
  mov r0,r5; add r1,r10,r9; movw r2,#${PILL_W}; sub r1,r1,r2; mov r2,#${PILL_Y}; ${addr('r3',pill)}; bl #${ctx.drawAsset}
  @ the level and the right side next, under every view: the views (the camera's warnings and notices, its focus scale, its guide,
  @ and the left column, the status and the bottom row with this file's vtables) are drawn over them, in the root's order
  lnative: ldrb r0,[r4,#0x9e]; cmp r0,#0; beq lviews
  add r0,r4,#0x64; str r0,[sp]
  @ the level line: the module draws it (aptouch.c which 14: the iPhone's rules, held sideways turned 90 degrees)
  ldr r8,[r4,#0xc]; ldr r9,[r4,#0x10]
  lscan: cmp r8,r9; bhs lright; ldr r10,[r8],#4; ldr r0,[r10]; ${addr('r1',ctx.levelVtable)}; cmp r0,r1; bne lscan
  mov r0,r10; bl #${ctx.eligibleAll}; cmp r0,#0; beq lright
  ${addr('r0',link)}; ldr ip,[r0,#4]; cmp ip,#0; beq lright; ldr r0,[r0]; mov r1,#14; mov r2,r10; mov r3,r5; mov lr,pc; bx ip
  @ the right side, with the root shown and the camera's DISP mode 0 / 1 (the controller's +0x2D5; 2 / 3 hide the camera's own
  @ exposure row, and this with it; not exposure group 33, which the camera shows only with a compensation or half
  @ pressed): the module first (it draws the exposure mode button and says what else shows: bit 0 focal length, 1 more,
  @ 2 photo / video; all three without it); more and photo / video not while recording
  lright: ldrb r0,[r6,#0x2d5]; cmp r0,#1; bhi lviews
  mov r10,#7; ${addr('r0',link)}; ldr ip,[r0,#4]; cmp ip,#0; beq lflags; ldr r0,[r0]; mov r1,#5; mov r2,r6; mov r3,r5; mov lr,pc; bx ip; mov r10,r0
  @ the focal lengths (none in movie mode), the selected one's image at y0 + step * its index (+ the module's
  @ offset in r10's top half while they slide to a new selection)
  lflags: tst r10,#1; beq lmore
  bl #${adrHex(IS_MOVIE)}; cmp r0,#0; bne lmore
  bl #${cropIndex}; mov r1,#12; mul r2,r0,r1; ${addr('r3',crop[0])}; add r3,r3,r2
  mov r1,#${APPLE_FOCAL.step}; mul r2,r0,r1; add r2,r2,#${APPLE_FOCAL.y0}; add r2,r2,r10,asr #16
  mov r0,r5; movw r1,#${APPLE_FOCAL.x}; bl #${ctx.drawAsset}
  lmore: cmp r7,#0; bne lviews
  tst r10,#2; beq lslider
  mov r0,r5; movw r1,#${RIGHT.more[0]}; mov r2,#${RIGHT.more[1]}; ${addr('r3',more)}; bl #${ctx.drawAsset}
  lslider: tst r10,#4; beq lviews
  bl #${adrHex(IS_MOVIE)}; cmp r0,#0; ${addr('r3',sliderPhoto)}; ${addr('ip',sliderVideo)}; movne r3,ip
  mov r0,r5; movw r1,#${RIGHT.slider[0]}; mov r2,#${RIGHT.slider[1]}; bl #${ctx.drawAsset}
  @ the views, by the camera's Group draw; then the module's over them (the column's readings, a panel, the grid)
  lviews: mov r0,r4; mov r1,r5; bl #${adrHex(GROUP_DRAW)}
  ${addr('r0',link)}; ldr ip,[r0,#4]; cmp ip,#0; beq lover; ldr r0,[r0]; mov r1,#6; mov r2,r6; mov r3,r5; mov lr,pc; bx ip
  lover: add sp,sp,#32; b done
  @ external layouts: liveview.ts's root draw as it is
  external:
  mov r0,r6; bl #${ctx.bottom.drawBackdrop}; mov r0,r4; mov r1,r5
  bl #${adrHex(GROUP_DRAW)}; ldrb r2,[r4,#0x9e]; cmp r2,#0; beq done
  ldr r6,[r4,#0xc]; ldr r7,[r4,#0x10]
  scan: cmp r6,r7; bhs done; ldr r10,[r6],#4; ldr r2,[r10]
  ${addr('r3',ctx.levelVtable)}; cmp r2,r3; bne scan
  mov r0,r10; bl #${ctx.eligible}; cmp r0,#0; beq done
  mov r8,r1; mov r9,r2; sub sp,sp,#8
  add r2,r4,#0x64; str r2,[sp]
  mov r0,r5; movw r1,#${D.viewfinder.level.assetX}; movw r2,#${D.viewfinder.level.assetY}
  ldrb ip,[r10,#0x119]; cmp ip,#0
  ${addr('r3',A.arc)}; ${addr('ip',A.arcLevel)}; movne r3,ip
  bl #${ctx.drawAsset}
  mov r0,r5; mov r1,r8; mov r2,r9
  ldrb ip,[r10,#0x119]; cmp ip,#0
  ${addr('r3',A.dot)}; ${addr('ip',A.dotLevel)}; movne r3,ip
  bl #${ctx.drawAsset}; add sp,sp,#8
  done: pop {r4,r5,r6,r7,r8,r9,r10,pc}
 `);
 fallbacks.push(
  'External layouts 2 / 3: the theme\'s own live view (top.ts / bottom.ts layout, capsules, level B); every vtable this file put on a view is the camera\'s again first.',
  'A camera icon without an iOS Style image (apple-ic-<n>) is drawn as the camera\'s, at the same place; a string Inter cannot draw is the camera\'s font.',
  'Focal length in movie mode: none drawn (the crop does not apply to movies); a crop value outside the camera\'s table: 28.',
  'The level line without apple-touch.ts\'s module: not drawn (the camera\'s own is not drawn either while live_level_eligible_all says yes).',
  'The right side (more, focal length, photo / video, the exposure mode button) is drawn with the root shown and the camera\'s DISP mode 0 or 1 (controller +0x2D5); its modes 2 / 3 hide the camera\'s exposure row and the right side with it; the level and the recording pill follow their own state.',
  'The aperture / shutter readings of the left column only while the camera shows its own bottom-row texts 52 / 50 (with a string); the column draws nothing while recording.',
  'Recording with view 16 hidden or without a time (no string, or measured 0 wide): no pill, and view 16 draws nothing.',
  'Until apple-touch.ts fills in apple_touch_link (it is installed last, only with the iOS Style live view): no readings, no mode button, the right side as before.',
  'An image or a string larger than its slot (a camera image with no iOS Style image, an unusually long string): bounded as top.ts / bottom.ts bound theirs, and every rect fitted into its parent (it may then cover a neighbour, never leave the parent).',
 );
 return {prepare,rootDraw,symbols,regions,fallbacks,text};
}
