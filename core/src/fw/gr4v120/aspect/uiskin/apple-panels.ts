// SPDX-License-Identifier: GPL-2.0-only
/**
 * iOS Style theme: the white balance (WhiteBalanceController) and Image Control (ImageControlController) screens as
 * the iPhone's landscape side panels (their geometry: APPLE2_GEOMETRY.wb / .style),
 * drawn by the camera's own controllers and views: their list keeps the selection, the keys, the live preview, OK and
 * MENU; only how they look and where they can be touched changes. An iOS Style build only (install.ts), on the camera's own
 * screen only: with an external output (HDMI) the controllers keep the theme's look.
 *
 * How:
 *  - Each controller's OnEnter ends by calling ShowView (a tail branch). There (hooked) the views' vtables are switched
 *    to this file's clones when the output is the camera's screen, and back to the theme's when it is external
 *    (swap tables below: accepted vtable -> clone; clone -> the theme's). Nothing else of the controllers changes.
 *  - The controllers' clones draw through a private frame (privateframe.ts) whose root draw is this file's: the panel and
 *    its contents (apple-blit.ts primitives), then the views are marked drawn without drawing (quiet).
 *  - Views that the panel does not show (titles, MENU / Fn / metering hints) get clones that draw nothing and take no
 *    touch. The OK hint becomes the panel's close button (its touch area is the button), Image Control's Fn hint the
 *    CUSTOMIZE capsule. The list's rows are hidden and 1 x 1 (nothing to touch, nothing outside its parent); the list
 *    itself covers the rows and (white balance) the A button, with its own touch handler (the iPhone's list): a tap
 *    chooses the row under it when the finger leaves, a drag moves the selection with the finger a row at a time, a
 *    fling adds the camera list's own glide; the choice goes through the list's own setter (the camera's tap does the
 *    same), OK and MENU are unchanged. The buttons (A, close, CUSTOMIZE) light up while held and act when the finger
 *    leaves them (the camera's own handler, given a press at their centre). The list's step (0x53594880, keys) does not
 *    wrap at the ends.
 *  - White balance's value: the colour temperature (v-val), else the value's name in v-word; while the camera measures a
 *    manual white balance (DISP on MANUAL, the controller's +0x1B1) "MEASURE".
 *  - White balance's list is drawn from the bottom up (the first value, AWB, at the bottom; as a strip, the selection
 *    always in the middle row, as Image Control's), so the controller clone
 *    swaps the up / down key messages (0xD6 <-> 0xD7, 0xDA <-> 0xDB) before the camera's own handler.
 */
import {Patch,expectWord,u32le,TEXT_CATALOG} from '../build';
import {assembleWords,branchWord} from '../arm';
import {checkedUiVtable} from './vtable';
import {installUiSkinPrivateFrame} from './privateframe';
import type {SkinAsset,UiSkinRuntimeReport} from './runtime';
import type {AppleBlitReport} from './apple-blit';
import {APPLE_BLIT_DIAG} from './apple-blit';
import {adr,adrHex} from '../../target';
import {extraIconId,MAX_EXTRA_SLOTS} from '../slots';
import {appleZhNames,APPLE_ZH_FONT} from './apple-zh';
import {APPLE2_PLACE,APPLE2_TILES,APPLE2_GEOMETRY as G,APPLE2_TILE_RUNTIME as T} from './apple-data2';

const fail=(why:string):never=>{throw new Error('applePanels: '+why);};
const addr=(r:string,n:number)=>`movw ${r},#${n&65535}; movt ${r},#${n>>>16}`;
const h16=(v:readonly number[])=>{const b=new Uint8Array(((v.length*2+3)>>2)<<2);v.forEach((x,i)=>{b[2*i]=x&255;b[2*i+1]=(x>>8)&255;});return b;};
const utf16z=(s:string)=>h16([...s].map(c=>c.charCodeAt(0)).concat([0]));
/** `reg` in [lo, hi), else branch to `out` (r0 changes). */
const within=(reg:string,lo:number,hi:number,out:string)=>`movw r0,#${lo}; cmp ${reg},r0; blt ${out}; movw r0,#${hi}; cmp ${reg},r0; bge ${out}`;

/** The white balance list's values (the camera's own table at 0x53DE51E0, checked) and what each row shows. */
const WB_VALUES=[0,1,2,4,5,6,7,8,9,10,11,19,13,16,255,254,253];
const WB_ROW:readonly (readonly string[])[]=[['t-awb'],['t-awb','dot-fill'],['t-awb','dot-ring'],['ic-sun'],['ic-shade'],['ic-cloud'],
 ['sub-d'],['sub-n'],['sub-w'],['sub-l'],['ic-bulb'],['t-cte'],['ic-manual'],['t-k'],['sub-1'],['sub-2'],['sub-3']];
/** The value written under the title when it is not a colour temperature (English, short; v-word, as large as the iPhone's
 * value words: A-Z 0-9 space . - / ' & ( )).
 * White, as the iPhone camera app's white balance panel writes "AUTO" and "CLOUDY" (its grey is for a measured value, which the
 * camera does not give here). */
const WB_NAMES=['AUTO','AUTO WARM','AUTO WHITE','DAYLIGHT','SHADE','CLOUDY','FLUOR. D','FLUOR. N','FLUOR. W','FLUOR. L','TUNGSTEN','CTE','MANUAL','COLOR TEMP.','CUSTOM 1','CUSTOM 2','CUSTOM 3'];
const WB_K_ROW=13, WB_AUTO_ROWS=3;
/** Image Control's Custom 1..3 (the camera's list shows them after the looks) and Standard. */
const CUSTOM_LOOK_ICONS=[378,379,380], STANDARD_ICON=387;
/** the factory looks' icons in the camera's Image Control list (the panel's rows before the Custom ones) */
const FACTORY_LOOK_ICONS=[387,601,384,386,381,383,19,231,29,30,58,377,385,382];
/** Touch state (the list's +0x164): a press on the rows, a drag, a fling done, the A / close / CUSTOMIZE button held. */
const F_ROWS=1,F_DRAG=2,F_FLUNG=4,F_A=8,F_CLOSE=16,F_CUST=32;
/** A press on the rows becomes a drag once the finger has moved this far (px; the iPhone's ~10 pt at this screen's scale). */
const DRAG_START=16;
/** A held button lets go when the finger moves this far outside it (px). */
const LIFT_MARGIN=24;
/** The white balance value while the camera measures a manual white balance (DISP on MANUAL: the controller's +0x1B1). */
const WB_MEASURE='MEASURE';

export function installApplePanels(patch:Patch,assets:Record<string,SkinAsset>,blit:AppleBlitReport,theme:UiSkinRuntimeReport,addedTiles:Readonly<Record<number,string>>={}):UiSkinRuntimeReport{
 const report:UiSkinRuntimeReport={hooks:[],symbols:{},fallbacks:[],regions:[]};
 const sym=(n:string)=>theme.symbols[n]??fail('the theme has no '+n);
 const B=(n:string)=>blit.symbols[n]??fail('apple-blit has no '+n);
 const blend=B('apple_blend'),panelFn=B('apple_panel'),pixel=B('apple_blend_pixel'),vdraw=B('apple_vtext_draw'),imageBase=B('apple_image_base');
 const vstyle=(n:string)=>blit.vstyles[n]??fail('no vertical style '+n);
 const VAL=vstyle('apple-font-v-val'),NAME=vstyle('apple-font-v-name'),WORD=vstyle('apple-font-v-word');
 const emit=(name:string,code:string)=>{const src=code.replace(/\/\/[^\n]*/g,'');const p=patch.append(a=>assembleWords(src,a),16);report.symbols['apple_'+name]=p;report.regions!.push({name:'apple_'+name,address:p,length:assembleWords(src,p).length*4,purpose:'iOS Style side panels (apple-panels.ts)'});return p;};
 const data=(name:string,bytes:Uint8Array,align=4)=>{const p=patch.append(bytes,align);report.symbols['apple_'+name]=p;report.regions!.push({name:'apple_'+name,address:p,length:bytes.length,purpose:'iOS Style side panels data (apple-panels.ts)'});return p;};
 const img=(n:string)=>{const a=assets[n];if(!a)fail(n+' not registered');return a;};
 const at=(n:string,rx:number,ry:number):[number,number]=>{const p=APPLE2_PLACE[n]??fail('no anchor for '+n);const dx=p.dx??fail(n+' is not placed by a reference point'),dy=p.dy??fail(n+' is not placed by a reference point');return [rx+dx,ry+dy];};
 const fixed=(n:string):[number,number]=>{const p=APPLE2_PLACE[n]??fail('no anchor for '+n);return [p.x??fail(n+' has no fixed place'),p.y??fail(n+' has no fixed place')];};
 const hook=(site:number,target:number,expected:number,reason:string,link:boolean)=>{expectWord(patch,site,expected);patch.setWord(site,branchWord(site,target,14,link),'apple panels: '+reason);report.hooks.push({site,target,expected,reason});};

 // ---- checks of the camera's own data the drawing depends on
 const enumTable=patch.read(adr(0x53de51e0),WB_VALUES.length);
 if(WB_VALUES.some((v,i)=>enumTable[i]!==v))fail('the white balance list is not the one the panel draws: '+[...enumTable].join(','));
 // every factory look's icon (the camera's list on GR IV: Standard .. HDR Tone, Cross Processing 58 included) has its tile
 for(const icon of FACTORY_LOOK_ICONS)if(!APPLE2_TILES[icon])fail(`no style tile for the camera's look icon ${icon}`);
 // every added look in this build has its tile (drawn from its own parameters: apple-tiles.ts), and nothing else of the theme's
 // stands for an added look (no fixed image per slot)
 // (build.ts hands one tile per added look of the build: the first n added looks' icons)
 const addedCount=Object.keys(addedTiles).length;
 for(let k=0;k<MAX_EXTRA_SLOTS;k++){
  const icon=extraIconId(k);
  if(APPLE2_TILES[icon])fail(`a fixed style tile for the added look ${k} (icon ${icon})`);
  if((k<addedCount)!==!!addedTiles[icon])fail(`the added looks' tiles are not one each for the first ${addedCount} added looks (look ${k}, icon ${icon})`);
 }
 const [PX,PY]=G.wb.panel,[SX,SY]=G.style.panel;

 // ---- small helpers
 const arect=emit('rect',`push {r4,lr}; sub sp,sp,#16; str r1,[sp]; str r2,[sp,#4]; str r3,[sp,#8]; str ip,[sp,#12]; mov r1,sp; bl #${adrHex(0x535aaf0c)}; add sp,sp,#16; pop {r4,pc}`);
 // quiet(view): the base draw (0x535AB380) without drawing: dirty cleared, drawn flag and last rectangle, the children too
 const quietAt=patch.next(16);
 const quiet=emit('quiet',`push {r4,r5,r6,lr}; mov r4,r0; cmp r4,#0; beq end
  mov r0,#0; strb r0,[r4,#0xa0]; strb r0,[r4,#0xa2]
  ldrb r0,[r4,#0x9e]; cmp r0,#0; strbeq r0,[r4,#0x40]; beq end
  mov r0,#1; strb r0,[r4,#0x40]
  ldr r0,[r4,#0x30]; str r0,[r4,#0x44]; ldr r0,[r4,#0x34]; str r0,[r4,#0x48]; ldr r0,[r4,#0x38]; str r0,[r4,#0x4c]; ldr r0,[r4,#0x3c]; str r0,[r4,#0x50]
  ldr r5,[r4,#0xc]; ldr r6,[r4,#0x10]
  kids: cmp r5,r6; bhs end; ldr r0,[r5],#4; bl #${quietAt}; b kids
  end: pop {r4,r5,r6,pc}`);
 if(quiet!==quietAt)fail('quiet moved');
 const quietDraw=emit('quiet_draw',`push {r4,lr}; bl #${quiet}; pop {r4,pc}`);
 // shrink(view): every descendant (0, 0, 1, 1)
 const shrinkAt=patch.next(16);
 const shrink=emit('shrink',`push {r4,r5,r6,r7,r8,lr}; mov r4,r0; ldr r5,[r4,#0xc]; ldr r6,[r4,#0x10]
  l: cmp r5,r6; bhs e; ldr r7,[r5],#4; cmp r7,#0; beq l
  mov r0,r7; mov r1,#0; mov r2,#0; mov r3,#1; mov ip,#1; bl #${arect}
  mov r0,r7; bl #${shrinkAt}; b l
  e: pop {r4,r5,r6,r7,r8,pc}`);
 if(shrink!==shrinkAt)fail('shrink moved');
 // place(view, rect*): the view's touch area (its rectangle grown by its margins +0x74..+0x80) = rect (screen), its
 // descendants 1 x 1 after their own pre-draw; -> r0 = view
 const place=emit('place',`push {r4,r5,r6,r7,r8,lr}; mov r4,r0; mov r5,r1
  ldr r0,[r4,#4]; cmp r0,#0; moveq r6,#0; moveq r7,#0; ldrne r6,[r0,#0x30]; ldrne r7,[r0,#0x34]
  ldr r1,[r5]; ldr r0,[r4,#0x74]; add r1,r1,r0; sub r1,r1,r6
  ldr r2,[r5,#4]; ldr r0,[r4,#0x78]; add r2,r2,r0; sub r2,r2,r7
  ldr r3,[r5,#8]; ldr r0,[r4,#0x74]; sub r3,r3,r0; ldr r0,[r4,#0x7c]; sub r3,r3,r0; cmp r3,#1; movlt r3,#1
  ldr ip,[r5,#12]; ldr r0,[r4,#0x78]; sub ip,ip,r0; ldr r0,[r4,#0x80]; sub ip,ip,r0; cmp ip,#1; movlt ip,#1
  mov r0,r4; bl #${arect}
  mov r0,r4; bl #${adrHex(0x535aae50)}
  mov r0,r4; bl #${shrink}
  mov r0,r4; pop {r4,r5,r6,r7,r8,pc}`);
 const rectData=(name:string,r:readonly number[])=>data('rect_'+name,u32le(r as number[]));
 const livePre=(name:string,r:readonly number[])=>{const rd=rectData(name,r);return emit('pre_'+name,`push {r4,lr}; ${addr('r1',rd)}; bl #${place}; bl #${adrHex(0x535aaf9c)}; pop {r4,pc}`);};
 // the list: its rectangle, rows and scroll bar hidden
 const listPre=(name:string,r:readonly number[])=>{const rd=rectData(name,r);return emit('pre_'+name,`push {r4,r5,r6,lr}; ${addr('r1',rd)}; bl #${place}; mov r4,r0
  ldr r0,[r4,#0xec]; cmp r0,#0; movne r1,#0; strbne r1,[r0,#0x9e]
  ldr r5,[r4,#0xf4]; ldr r6,[r4,#0xf8]
  l: cmp r5,r6; bhs e; ldr r0,[r5],#4; cmp r0,#0; beq l; ldr r0,[r0]; cmp r0,#0; movne r1,#0; strbne r1,[r0,#0x9e]; b l
  e: mov r0,r4; bl #${adrHex(0x535aaf9c)}; pop {r4,r5,r6,pc}`);};
 // window(list) -> r0 = first row drawn (white balance), r1 = rows, r2 = selected row
 const win=emit('window',`ldrb r1,[r0,#0x108]; ldr r2,[r0,#0xf4]; ldr r3,[r0,#0xf8]; sub r3,r3,r2; mov r3,r3,lsr #2; cmp r1,r3; movhi r1,r3
  add r2,r0,#0x100; ldrh r2,[r2,#0x10]
  subs r0,r2,#2; movmi r0,#0; subs r3,r1,#6; movmi r3,#0; cmp r0,r3; movgt r0,r3; bx lr`);
 // record(list, i) -> r0 = the row's record {row*, enabled byte at +4} or 0
 const record=emit('record',`ldr r2,[r0,#0xf4]; ldr r3,[r0,#0xf8]; add r2,r2,r1,lsl #2; cmp r2,r3; movhs r0,#0; bxhs lr; ldr r0,[r2]; bx lr`);
 const visible=emit('visible',`cmp r0,#0; ldrbne r0,[r0,#0x9e]; bx lr`);
 // external(): 1 when the output is external (HDMI): 0x5326AA38(0x53240A58(0x532406A4()), 1) == 0x500, as 0x5318B3AC asks
 const external=emit('external',`push {r4,lr}; bl #${adrHex(0x532406a4)}; bl #${adrHex(0x53240a58)}; mov r1,#1; bl #${adrHex(0x5326aa38)}; movw r1,#0x500; cmp r0,r1; moveq r0,#1; movne r0,#0; pop {r4,pc}`);

 // ---- clones
 const cloneNative=(name:string,native:number)=>{const p=patch.append(checkedUiVtable(patch,native),16)+8;report.symbols['apple_'+name]=p;return p;};
 /** A controller clone that keeps the theme clone's own entries (other than the frame). */
 const cloneController=(name:string,native:number,themeVt:number)=>{const p=cloneNative(name,native);for(let o=-8;o<0x100;o+=4)if(o!==0x30&&patch.word(themeVt+o)!==patch.word(native+o))patch.setWord(p+o,patch.word(themeVt+o),'apple panels: the theme controller\'s entry');return p;};
 const noTouch=emit('no_touch',`mov r0,#0; bx lr`);
 const dead=(name:string,native:number)=>{const p=cloneNative(name,native);patch.setWord(p+0x4c,quietDraw,'apple panels: hidden view draws nothing');patch.setWord(p+0x0c,noTouch,'apple panels: hidden view takes no touch');return p;};
 const deadString=dead('dead_string',adr(0x53ece708)),deadHeader=dead('dead_header',adr(0x53ecf588)),deadGuide=dead('dead_guide',adr(0x53ececd8));
 const live=(name:string,r:readonly number[])=>{const p=cloneNative(name,adr(0x53ececd8));patch.setWord(p+0x48,livePre(name,r),'apple panels: button touch area');patch.setWord(p+0x4c,quietDraw,'apple panels: button drawn by the panel');return p;};
 const list=(name:string,r:readonly number[])=>{const p=cloneNative(name,adr(0x53ece690));patch.setWord(p+0x48,listPre(name,r),'apple panels: list area, rows hidden');patch.setWord(p+0x4c,quietDraw,'apple panels: list drawn by the panel');return p;};
 const btnA=G.wb.btnA,btnXW=G.wb.btnX,btnXS=G.style.btnX;
 const BTN=38,R=19;
 const wbClose=live('wb_close',[btnXW[0]-R,btnXW[1]-R,BTN,BTN]);
 const [CUX,CUY]=fixed('apple-s-customize'),cu=img('apple-s-customize');
 const icCustomize=live('ic_customize',[CUX,CUY,cu.width,cu.height]);
 const icClose=live('ic_close',[btnXS[0]-R,btnXS[1]-R,BTN,BTN]);
 // white balance: the A button and the rows' band; Image Control: the tiles' column
 // the white balance rows as a strip like Image Control's: the selection always in the middle row (the panel's centre),
 // the next values above it, the earlier ones below (AWB, the first, goes down), five rows a pitch apart
 const WB_PITCH=Math.round((G.wb.rows[5]-G.wb.rows[0])/5),WB_MID=240;
 const WB_ROWS=[-2,-1,0,1,2].map(k=>WB_MID+k*WB_PITCH), WB_ROW_X0=626, WB_ROW_X1=706, WB_SLOTS=WB_ROWS.length;
 const WB_BOUNDS=[WB_ROWS[0]-28,...WB_ROWS.slice(1).map((y,i)=>Math.ceil((y+WB_ROWS[i])/2)),WB_ROWS[WB_SLOTS-1]+28];
 if(WB_BOUNDS[WB_SLOTS]>=btnXW[1]-R)fail('white balance rows reach the close button');
 const wbListRect=[btnA[0]-R,btnA[1]-R,WB_ROW_X1-(btnA[0]-R),WB_BOUNDS[WB_SLOTS]-(btnA[1]-R)];
 const TY=G.style.tileY,TS=G.style.tileSize,TX=G.style.tileX;
 const IC_BOUNDS=[...TY.map(y=>y-3),TY[5]+TS];
 const IC_X0=540,IC_X1=630;
 const icListRect=[IC_X0,IC_BOUNDS[0],IC_X1-IC_X0,IC_BOUNDS[6]-IC_BOUNDS[0]];
 if(WB_BOUNDS.some((v,i)=>i&&v<=WB_BOUNDS[i-1]))fail('white balance rows overlap');
 const wbList=list('wb_list',wbListRect),icList=list('ic_list',icListRect);
 const wbRoot=cloneNative('wb_root',adr(0x53ece290)),icRoot=cloneNative('ic_root',adr(0x53ece290));
 patch.setWord(wbRoot+0x4c,quietDraw,'apple panels: root drawn by the private frame');patch.setWord(icRoot+0x4c,quietDraw,'apple panels: root drawn by the private frame');
 const wbCtl=cloneController('wb_controller',adr(0x53dd05e8),sym('direct_wb_controller'));
 const icCtl=cloneController('ic_controller',adr(0x53dcbe30),sym('wheel05_ic_controller'));
 // white balance key messages: up / down swapped for the bottom-up list
 // Image Control's strip is drawn from the bottom up too (Standard first, at the left), so its controller gets the same
 const keySwap=(kind:'wb'|'ic',ctl:number)=>{const nativeMessage=patch.word(ctl+0x28);
 const message=emit(kind+'_message',`push {r4,r5,r6,lr}; mov r4,r1; cmp r4,#0; beq plain; ldrh r5,[r4]
  cmp r5,#0xd6; moveq r6,#0xd7; beq swap; cmp r5,#0xd7; moveq r6,#0xd6; beq swap
  cmp r5,#0xda; moveq r6,#0xdb; beq swap; cmp r5,#0xdb; moveq r6,#0xda; beq swap
  plain: pop {r4,r5,r6,lr}; b #${nativeMessage}
  swap: strh r6,[r4]; bl #${nativeMessage}; strh r5,[r4]; pop {r4,r5,r6,pc}`);
 patch.setWord(ctl+0x28,message,'apple panels: '+kind+' up / down for the bottom-up list');};
 keySwap('wb',wbCtl);keySwap('ic',icCtl);

 // ---- the white balance rows: per row and state (normal / selected) three parts {image, x, y + 256 from the row's
 // centre, opacity, disabled image, disabled opacity, 0, 0} (image 0: none)
 const part=(n:string,dy=0,rx:number=G.wb.iconX)=>{const a=img(n),p=APPLE2_PLACE[n];const [x,y]=at(n,rx,0);const d=p.disabled?img(p.disabled):a;return [a.id,x,y+dy+256,p.op,d.id,p.dop,0,0];};
 const rowParts=(i:number,sel:boolean)=>{const t=sel?'-sel':'';const out:number[][]=[];
  for(const k of WB_ROW[i]){const n=`apple-w-${k}${t}`;const p=APPLE2_PLACE[n]??fail('no '+n);
   if(k.startsWith('sub-')){out.push(part(p.icon??fail(n+': no icon'),p.iconShift??0));out.push(part(n));}else out.push(part(n));}
  while(out.length<2)out.push([0,0,0,0,0,0,0,0]);
  if(out.length>2)fail('row '+i+': more than two parts');
  out.push(part(sel?'apple-w-dot':'apple-w-radio',0,G.wb.radioX));return out.flat();};
 const wbRows=data('wb_rows',h16(WB_ROW.flatMap((_,i)=>[...rowParts(i,false),...rowParts(i,true)])));
 const nameStr=WB_NAMES.map(s=>data('wb_name_'+s.replace(/[^A-Z0-9]/g,'_').toLowerCase(),utf16z(s)));
 const wbNames=data('wb_names',u32le(nameStr));
 const measureStr=data('wb_measure',utf16z(WB_MEASURE));
 const divs=data('decimal',u32le([10000,1000,100,10,1,0]));
 // K value: the colour temperature of the white balance in use (still: +0x136, movie: +0x4F8 of 0x53240C38(0x532406A4())),
 // only 2500..10000; -> r0 = K or 0
 const kValue=emit('wb_k',`push {r4,lr}; mov r4,r0; bl #${adrHex(0x532406a4)}; bl #${adrHex(0x53240c38)}; cmp r0,#0; beq none
  ldrb r1,[r4,#0x1b0]; cmp r1,#1; movweq r2,#0x4f8; movwne r2,#0x136; add r0,r0,r2; ldrh r0,[r0]
  movw r1,#2500; cmp r0,r1; blo none; movw r1,#10000; cmp r0,r1; bhi none; pop {r4,pc}
  none: mov r0,#0; pop {r4,pc}`);
 // kText(K, buffer): "5200" and the superscript K (U+1D37), UTF-16, 0-terminated
 const kText=emit('wb_k_text',`push {r4,r5,r6,r7,r8,lr}; mov r4,r0; mov r5,r1; ${addr('r6',divs)}; movw r0,#10000; cmp r4,r0; addlo r6,r6,#4
  l: ldr r1,[r6],#4; cmp r1,#0; beq e; mov r0,r4; bl #${adrHex(0x53154a70)}; ldr r1,[r6,#-4]; mul r2,r0,r1; sub r4,r4,r2; add r0,r0,#0x30; strh r0,[r5],#2; b l
  e: movw r0,#0x1d37; strh r0,[r5],#2; mov r0,#0; strh r0,[r5]; pop {r4,r5,r6,r7,r8,pc}`);
 // row(ctx, i, y, selected, [sp] clip*, [sp+4] enabled)
 const wbRow=emit('wb_row',`push {r4,r5,r6,r7,r8,r9,r10,r11,lr}; sub sp,sp,#20
  mov r4,r0; mov r5,r1; mov r6,r2; mov r7,r3; cmp r5,#${WB_ROW.length}; bhs end
  ${addr('r8',wbRows)}; mov r0,#96; mul r1,r5,r0; add r8,r8,r1; cmp r7,#0; addne r8,r8,#48
  mov r9,#3
  p: ldrh r3,[r8]; cmp r3,#0; beq n
  ldr r0,[sp,#60]; cmp r0,#0; ldrheq r3,[r8,#8]; ldrheq r0,[r8,#10]; ldrhne r0,[r8,#6]
  str r0,[sp,#4]; ldr r0,[sp,#56]; str r0,[sp]; mov r0,#0; str r0,[sp,#8]
  ldrh r1,[r8,#2]; ldrh r2,[r8,#4]; sub r2,r2,#256; add r2,r2,r6
  mov r0,r4; bl #${blend}
  n: add r8,r8,#16; subs r9,r9,#1; bne p
  end: add sp,sp,#20; pop {r4,r5,r6,r7,r8,r9,r10,r11,pc}`);
 // drawing calls inside the root draws: r5 = context, r7 = clip
 const bl_=(n:string,x:number,y:number,op='#256')=>`str r7,[sp]; mov r0,${op}; str r0,[sp,#4]; mov r0,#0; str r0,[sp,#8]; mov r0,r5; movw r1,#${x}; movw r2,#${y}; movw r3,#${img(n).id}; bl #${blend}`;
 const blAt=(n:string,rx:number,ry:number,op='#256')=>{const [x,y]=at(n,rx,ry);return bl_(n,x,y,op);};
 const wbDesc=blit.panel(G.wb.kind,G.wb.panel[2]),icDesc=blit.panel(G.style.kind,G.style.panel[2]);
 const vtext=(str:string,x:number,y:number,style:number,flags:number,op:string)=>`mov r0,#${style}; str r0,[sp]; mov r0,#${flags}; str r0,[sp,#4]; str r7,[sp,#8]; mov r0,${op}; str r0,[sp,#12]; mov r1,${str}; mov r0,r5; movw r2,#${x}; movw r3,#${y}; bl #${vdraw}`;
 const wbDraw=emit('wb_draw',`push {r4,r5,r6,r7,r8,r9,r10,r11,lr}; sub sp,sp,#60
  mov r4,r0; mov r5,r1; mov r6,r2; add r7,r4,#0x64
  cmp r5,#0; beq out; cmp r6,#0; beq out
  ldr r8,[r6,#0x178]; mov r0,r8; bl #${visible}; cmp r0,#0; beq out
  str r7,[sp]; mov r0,r5; movw r1,#${PX}; movw r2,#${PY}; ${addr('r3',wbDesc)}; bl #${panelFn}
  mov r0,r8; bl #${win}; mov r9,r0; mov r10,r1; mov r11,r2
  ldrb r0,[r8,#0x164]; tst r0,#${F_A}; bne a_lit
  ${blAt('apple-w-btn',btnA[0],btnA[1])}; b a_base
  a_lit: ${blAt('apple-w-btn-hi',btnA[0],btnA[1])}
  a_base: cmp r11,#${WB_AUTO_ROWS}; bhs manual_a
  ${blAt('apple-w-a-y',btnA[0],btnA[1])}; b a_done
  manual_a: ${blAt('apple-w-a-w',btnA[0],btnA[1])}
  a_done: ldr r0,[r6,#0x170]; bl #${visible}; cmp r0,#0; beq no_close
  ldrb r0,[r8,#0x164]; tst r0,#${F_CLOSE}; bne x_lit
  ${blAt('apple-w-btn',btnXW[0],btnXW[1])}; b x_base
  x_lit: ${blAt('apple-w-btn-hi',btnXW[0],btnXW[1])}
  x_base: ${blAt('apple-w-x',btnXW[0],btnXW[1])}
  no_close: ${bl_('apple-w-title-white',...fixed('apple-w-title-white'))}
  ldrb r0,[r6,#0x1b1]; cmp r0,#0; beq not_measuring
  ${addr('r1',measureStr)}; b word
  not_measuring: cmp r11,#${WB_K_ROW}; bne by_name
  mov r0,r6; bl #${kValue}; cmp r0,#0; beq by_name
  add r1,sp,#16; bl #${kText}
  add r0,sp,#16; mov r1,r0; ${vtext('r1',G.wb.valueBaseX,G.wb.valueCenterY,VAL,0,'#256')}; b rows
  by_name: cmp r11,#${WB_NAMES.length}; bhs rows
  ${addr('r0',wbNames)}; ldr r1,[r0,r11,lsl #2]
  word: ${vtext('r1',G.wb.wordBaseX,G.wb.wordCenterY,WORD,1,'#'+G.wb.wordOp)}
  rows: ${WB_ROWS.map((y,s)=>`${s>2?`subs r0,r11,#${s-2}; bmi skip${s}`:`add r0,r11,#${2-s}`}; cmp r0,r10; bhs skip${s}; str r0,[sp,#40]
   mov r1,r0; mov r0,r8; bl #${record}; cmp r0,#0; ldrbne r0,[r0,#4]; str r0,[sp,#4]; str r7,[sp]
   ldr r1,[sp,#40]; mov r0,r5; movw r2,#${y}; cmp r1,r11; moveq r3,#1; movne r3,#0; bl #${wbRow}
   skip${s}:`).join('\n  ')}
  out: mov r0,r4; bl #${quiet}
  add sp,sp,#60; pop {r4,r5,r6,r7,r8,r9,r10,r11,pc}`);

 // ---- style tiles (tileRuntime): 28 x 28 RGB -> 55 x 55 bilinear, inner line, rounded mask, fade; blended
 if(TS!==55)fail('tile size '+TS);
 const tab=data('tile_axis',u32le(T.i0.map((i0,k)=>(i0|(T.i1[k]<<8)|(T.w[k]<<16))>>>0)));
 if(T.ring.some(r=>r.some(v=>v>255)))fail('ring over 255');
 const mr=data('tile_mask_ring',h16(T.mask.flatMap((row,y)=>row.map((m,x)=>m|(T.ring[y][x]<<8)))));
 const fade=data('tile_fade',h16(T.fade));
 const tileFn=emit('tile',`push {r4,r5,r6,r7,r8,r9,r10,r11,lr}; sub sp,sp,#316
  mov r4,r0; mov r5,r1; mov r6,r2; mov r7,r3
  cmp r4,#0; beq fault; ldrb r0,[r4,#2]; cmp r0,#5; bne fault
  ldr r0,[sp,#356]; cmp r0,#0; ble done; cmp r0,#256; movgt r0,#256; str r0,[sp,#76]
  mov r0,r7; bl #${adrHex(0x5323f7a0)}; cmp r0,#0; beq fault; mov r7,r0
  ldrh r1,[r7]; cmp r1,#1; bne fault; ldrh r1,[r7,#2]; cmp r1,#28; bne fault; ldrh r1,[r7,#4]; cmp r1,#28; bne fault
  bl #${imageBase}; cmp r0,#0; beq fault
  ldr r1,[r7,#8]; add r0,r0,r1,lsl #2; str r0,[sp,#48]
  str r5,[sp]; str r6,[sp,#4]; mov r0,#55; str r0,[sp,#8]; str r0,[sp,#12]
  ldr r2,[sp,#352]; cmp r2,#0; beq surf
  add r0,sp,#16; mov r1,sp; bl #${adrHex(0x539118dc)}; cmp r0,#0; beq done
  ldr r0,[sp,#16]; str r0,[sp]; ldr r0,[sp,#20]; str r0,[sp,#4]; ldr r0,[sp,#24]; str r0,[sp,#8]; ldr r0,[sp,#28]; str r0,[sp,#12]
  surf: ldrh r2,[r4,#0x18]; ldrh r3,[r4,#0x1a]; cmp r2,#0; beq fault; cmp r3,#0; beq fault
  // the screen: the canvas's first 720 x 480 (+0x18 is its row length: 736 on the camera's 720 x 480 preview)
  movw r0,#720; cmp r2,r0; movhi r2,r0; movw r0,#480; cmp r3,r0; movhi r3,r0
  mov r0,#0; str r0,[sp,#32]; str r0,[sp,#36]; str r2,[sp,#40]; str r3,[sp,#44]
  add r0,sp,#16; mov r1,sp; add r2,sp,#32; bl #${adrHex(0x539118dc)}; cmp r0,#0; beq done
  ldr r0,[sp,#24]; cmp r0,#0; ble done; ldr r0,[sp,#28]; cmp r0,#0; ble done
  mov r0,r4; bl #${adrHex(0x53924404)}; cmp r0,#0; beq fault
  ldrh r8,[r4,#0x18]; mov r1,r8,lsl #2; str r1,[sp,#56]
  ldr r1,[sp,#20]; ldr r2,[sp,#16]; mul r3,r1,r8; add r3,r3,r2; add r0,r0,r3,lsl #2; str r0,[sp,#52]
  ldr r0,[sp,#16]; sub r0,r0,r5; str r0,[sp,#60]
  ldr r0,[sp,#20]; sub r0,r0,r6; str r0,[sp,#64]
  ldr r1,[sp,#28]; str r1,[sp,#68]; ldr r1,[sp,#24]; str r1,[sp,#84]
  ${addr('r1',mr)}; mov r2,#110; mul r3,r0,r2; add r1,r1,r3; str r1,[sp,#80]
  ${addr('r7',tab)}
  row: ldr r0,[sp,#360]; cmp r0,#0; moveq r1,#256; beq rf
  ldr r2,[sp,#64]; add r0,r0,r2,lsl #1; ldrh r1,[r0]
  rf: str r1,[sp,#72]
  ldr r1,[sp,#64]; ldr r0,[r7,r1,lsl #2]
  and r1,r0,#0xff; mov r2,#112; mul r3,r1,r2; ldr r9,[sp,#48]; add r9,r9,r3
  mov r1,r0,lsr #8; and r1,r1,#0xff; mul r3,r1,r2; ldr r10,[sp,#48]; add r10,r10,r3
  mov ip,r0,lsr #16; rsb lr,ip,#256
  add r8,sp,#88; mov r6,#28; movw r11,#0xff; movt r11,#0xff
  s1: ldr r2,[r9],#4; ldr r3,[r10],#4
  and r0,r2,r11; mul r1,r0,lr; and r0,r3,r11; mul r4,r0,ip; add r1,r1,r4; str r1,[r8],#4
  mov r0,r2,lsr #8; and r0,r0,#255; mul r1,r0,lr; mov r0,r3,lsr #8; and r0,r0,#255; mul r4,r0,ip; add r1,r1,r4; str r1,[r8],#4
  subs r6,r6,#1; bne s1
  ldr r4,[sp,#52]; ldr r5,[sp,#60]; ldr r6,[sp,#84]; ldr r8,[sp,#80]
  px: ldr r0,[r7,r5,lsl #2]
  and r1,r0,#0xff; add r9,sp,#88; add r9,r9,r1,lsl #3
  mov r1,r0,lsr #8; and r1,r1,#0xff; add r10,sp,#88; add r10,r10,r1,lsl #3
  mov ip,r0,lsr #16; rsb lr,ip,#256
  ldr r2,[r9]; ldr r3,[r10]
  mov r0,r2,lsl #16; mov r0,r0,lsr #16; mul r1,r0,lr; mov r0,r3,lsl #16; mov r0,r0,lsr #16; mul r11,r0,ip; add r1,r1,r11; add r1,r1,#32768; mov r1,r1,lsr #16
  mov r0,r2,lsr #16; mul r2,r0,lr; mov r0,r3,lsr #16; mul r11,r0,ip; add r2,r2,r11; add r2,r2,#32768; mov r2,r2,lsr #16; orr r1,r1,r2,lsl #16
  ldr r2,[r9,#4]; ldr r3,[r10,#4]; mul r0,r2,lr; mul r11,r3,ip; add r0,r0,r11; add r0,r0,#32768; mov r0,r0,lsr #16; orr r1,r1,r0,lsl #8
  add r0,r8,r5,lsl #1; ldrh r0,[r0]; mov r2,r0,lsr #8; and r3,r0,#255
  cmp r2,#0; beq alpha
  rsb lr,r2,#256; mov ip,#255; mul r9,r2,ip; add r9,r9,#128
  and r0,r1,#255; mul r10,r0,lr; add r10,r10,r9; mov r11,r10,lsr #8
  mov r0,r1,lsr #8; and r0,r0,#255; mul r10,r0,lr; add r10,r10,r9; mov r10,r10,lsr #8; orr r11,r11,r10,lsl #8
  mov r0,r1,lsr #16; and r0,r0,#255; mul r10,r0,lr; add r10,r10,r9; mov r10,r10,lsr #8; orr r1,r11,r10,lsl #16
  alpha: ldr r0,[sp,#72]; mul r2,r3,r0; add r2,r2,#128; mov r2,r2,lsr #8
  ldr r0,[sp,#76]; mul r3,r2,r0; add r3,r3,#128; movs r3,r3,lsr #8; beq skip
  orr r0,r1,r3,lsl #24; ldr r1,[r4]; bl #${pixel}; str r0,[r4]
  skip: add r4,r4,#4; add r5,r5,#1; subs r6,r6,#1; bne px
  ldr r0,[sp,#52]; ldr r1,[sp,#56]; add r0,r0,r1; str r0,[sp,#52]
  ldr r0,[sp,#80]; add r0,r0,#110; str r0,[sp,#80]
  ldr r0,[sp,#64]; add r0,r0,#1; str r0,[sp,#64]
  ldr r0,[sp,#68]; subs r0,r0,#1; str r0,[sp,#68]; bne row
  done: mov r0,#1; b end
  fault: mov r0,#0
  end: add sp,sp,#316; pop {r4,r5,r6,r7,r8,r9,r10,r11,pc}`);
 // the look's icon -> its tile image
 // the camera's three Custom looks (icons 378..380: a look saved on the camera) have no tile of their own: Standard's
 const tileOf:Record<number,string>={...APPLE2_TILES,...addedTiles};
 for(const icon of CUSTOM_LOOK_ICONS)tileOf[icon]??=APPLE2_TILES[STANDARD_ICON]??fail('no Standard tile');
 const tileTable=data('tile_table',h16(Object.entries(tileOf).flatMap(([icon,n])=>[Number(icon),img(n).id]).concat([0,0])));
 const tileFor=emit('tile_for',`${addr('r1',tileTable)}; l: ldrh r2,[r1]; cmp r2,#0; beq none; cmp r2,r0; ldrheq r0,[r1,#2]; bxeq lr; add r1,r1,#4; b l; none: mov r0,#0; bx lr`);
 // an added look's Simplified Chinese name (its text in the camera's Chinese row, slots.ts EXTRA_ZH_ROW, where it is not
 // the English one) is drawn with apple-font-v-zh, which must have every character of it: {text number, its
 // UTF-16} pairs, then 0, 0
 const zhPairs=appleZhNames(patch).flatMap(z=>[z.text,z.address]);
 // the style is looked up only when a Chinese name exists (the font ships only with such a build; apple-zh.ts)
 const ZH=zhPairs.length?vstyle(APPLE_ZH_FONT):0;
 const zhTable=data('ic_zh_names',u32le([...zhPairs,0,0]));
 // the look's name: the custom name (AsciiView v3, its text at +0xF0) when shown, else the StringView v2's text number: an added
 // look's Chinese name (above), else its text in the camera's English text table (row 1 of 0x5440DA00)
 // -> r0 = UTF-16 or 0, r1 = the vertical style (apple-font-v-name, or apple-font-v-zh for a Chinese name)
 const icName=emit('ic_name',`push {r4,lr}; mov r4,r0
  ldr r0,[r4,#0x164]; cmp r0,#0; beq v2; ldrb r1,[r0,#0x9e]; cmp r1,#0; beq v2
  ldr r0,[r0,#0xf0]; cmp r0,#0; beq v2; ldrh r1,[r0]; cmp r1,#0; bne latin
  v2: ldr r0,[r4,#0x160]; cmp r0,#0; beq none
  ldrh r1,[r0,#0xea]; ${addr('r2',zhTable)}
  zl: ldr r3,[r2],#8; cmp r3,#0; beq en; cmp r3,r1; bne zl
  sub r2,r2,#4; ldr r0,[r2]; mov r1,#${ZH}; pop {r4,pc}
  en: ${addr('r2',TEXT_CATALOG)}; ldr r2,[r2,#4]; cmp r2,#0; beq none
  ldr r0,[r2,r1,lsl #2]; cmp r0,#0; beq none; ldr r0,[r0,#4]
  latin: mov r1,#${NAME}; pop {r4,pc}
  none: mov r0,#0; pop {r4,pc}`);
 const DISABLED=Math.round(0.35*256);
 const icDraw=emit('ic_draw',`push {r4,r5,r6,r7,r8,r9,r10,r11,lr}; sub sp,sp,#60
  mov r4,r0; mov r5,r1; mov r6,r2; add r7,r4,#0x64
  cmp r5,#0; beq out; cmp r6,#0; beq out
  ldr r8,[r6,#0x174]; mov r0,r8; bl #${visible}; cmp r0,#0; beq out
  str r7,[sp]; mov r0,r5; movw r1,#${SX}; movw r2,#${SY}; ${addr('r3',icDesc)}; bl #${panelFn}
  mov r0,r8; bl #${win}; mov r10,r1; mov r11,r2
  ${TY.map((y,s)=>`${s>2?`subs r9,r11,#${s-2}; bmi tskip${s}`:`add r9,r11,#${2-s}`}; cmp r9,r10; bhs tskip${s}
   mov r0,r8; mov r1,r9; bl #${record}; cmp r0,#0; beq tskip${s}
   ldrb r1,[r0,#4]; cmp r1,#0; movweq r1,#${DISABLED}; movwne r1,#256; str r1,[sp,#4]
   ldr r0,[r0]; cmp r0,#0; beq tskip${s}; ldr r0,[r0,#0xf0]; cmp r0,#0; beq tskip${s}; ldrh r0,[r0,#0xea]
   bl #${tileFor}; cmp r0,#0; beq tskip${s}
   mov r3,r0; str r7,[sp]; ${s===5?addr('r0',fade):'mov r0,#0'}; str r0,[sp,#8]
   mov r0,r5; movw r1,#${TX}; movw r2,#${y}; bl #${tileFn}
   tskip${s}:`).join('\n  ')}
  ${blAt('apple-s-dot',G.style.dot[0],G.style.dot[1])}
  mov r0,r6; bl #${icName}; cmp r0,#0; beq no_name; str r1,[sp]; cmp r1,#${ZH}; movne r1,#1; moveq r1,#0; str r1,[sp,#4]; mov r1,r0
  str r7,[sp,#8]; mov r0,#256; str r0,[sp,#12]; mov r0,r5; movw r2,#${G.style.nameBaseX}; movw r3,#${G.style.nameCenterY}; bl #${vdraw}
  no_name: ldr r0,[r6,#0x16c]; bl #${visible}; cmp r0,#0; beq no_cust
  ldrb r0,[r8,#0x164]; tst r0,#${F_CUST}; bne cu_lit
  ${bl_('apple-s-customize',CUX,CUY)}; b no_cust
  cu_lit: ${bl_('apple-s-customize-hi',CUX,CUY)}
  no_cust: ldr r0,[r6,#0x170]; bl #${visible}; cmp r0,#0; beq out
  ldrb r0,[r8,#0x164]; tst r0,#${F_CLOSE}; bne x_lit
  ${blAt('apple-w-btn',btnXS[0],btnXS[1])}; b x_base
  x_lit: ${blAt('apple-w-btn-hi',btnXS[0],btnXS[1])}
  x_base: ${blAt('apple-w-x',btnXS[0],btnXS[1])}
  out: mov r0,r4; bl #${quiet}
  add sp,sp,#60; pop {r4,r5,r6,r7,r8,r9,r10,r11,pc}`);

 // ---- private frame (the panels' root draws), controllers' frames
 const frames=installUiSkinPrivateFrame(patch,{[wbRoot]:wbDraw,[icRoot]:icDraw},{forceFullRootVtables:[wbRoot,icRoot],controllerContextRootVtables:[wbRoot,icRoot]});
 for(const [n,p] of Object.entries(frames.symbols))report.symbols['apple_panels_'+n]=p;report.regions!.push(...frames.regions);
 for(const c of [wbCtl,icCtl])patch.setWord(c+0x30,frames.controllerFrame,'apple panels: private frame');

 // ---- swap at OnEnter: [offset in the controller (0: the controller), clone, the theme's, accepted (up to 4)]
 const swapTable=(name:string,rows:[number,number,number,number[]][])=>data('swap_'+name,u32le([rows.length,...rows.flatMap(([o,a,r,acc])=>{if(acc.length>4)fail('swap: too many');return [o,a,r,acc.length,...acc,...Array(4-acc.length).fill(0)];})]));
 const FGV=adr(0x53ececd8),STRING=adr(0x53ece708),HEADER=adr(0x53ecf588),LIST=adr(0x53ece690),CANVAS=adr(0x53ece290);
 const texts=(o:number):[number,number,number,number[]][]=>[[o,deadString,STRING,[STRING]],[o,deadHeader,HEADER,[HEADER]]];
 const dHint=sym('direct_hint_vtable'),wHint=sym('wheel05_hint');
 const wbSwap=swapTable('wb',[[0,wbCtl,sym('direct_wb_controller'),[adr(0x53dd05e8),sym('direct_wb_controller')]],
  [0x158,wbRoot,sym('direct_root_vtable'),[CANVAS,sym('direct_root_vtable')]],...texts(0x15c),...texts(0x160),
  ...[0x164,0x168,0x16c,0x174].map(o=>[o,deadGuide,FGV,[FGV,dHint]] as [number,number,number,number[]]),
  [0x170,wbClose,FGV,[FGV,dHint]],[0x178,wbList,LIST,[LIST,sym('wheel05_ic_list'),sym('direct_native_list_vtable')]]]);
 const icSwap=swapTable('ic',[[0,icCtl,sym('wheel05_ic_controller'),[adr(0x53dcbe30),sym('wheel05_ic_controller')]],
  [0x158,icRoot,sym('wheel05_ic_root'),[CANVAS,sym('wheel05_ic_root')]],...texts(0x15c),
  [0x168,deadGuide,wHint,[FGV,wHint]],[0x16c,icCustomize,wHint,[FGV,wHint]],[0x170,icClose,wHint,[FGV,wHint]],
  [0x174,icList,sym('wheel05_ic_list'),[LIST,sym('wheel05_ic_list')]]]);
 // after the output check, apple_blit_diag's faulted word (a drawing call of the theme's primitives has returned 0 since
 // power-on): the panels would be drawn by the same primitives, so the theme's views stay, as on HDMI
 const swap=emit('swap',`push {r4,r5,r6,r7,r8,r9,r10,lr}; mov r4,r0; mov r5,r1; cmp r4,#0; beq end
  bl #${external}; mov r10,r0
  ${addr('r0',B('apple_blit_diag_ptr'))}; ldr r0,[r0]; cmp r0,#0; ldrne r0,[r0,#${APPLE_BLIT_DIAG.faulted}]; orr r10,r10,r0
  ldr r6,[r5],#4
  l: subs r6,r6,#1; bmi end
  ldr r0,[r5]; cmp r0,#0; moveq r7,r4; ldrne r7,[r4,r0]; cmp r7,#0; beq n
  ldr r8,[r7]; ldr r1,[r5,#4]; cmp r10,#0; bne back
  add r2,r5,#16; ldr r3,[r5,#12]
  a: subs r3,r3,#1; bmi n; ldr ip,[r2],#4; cmp ip,r8; bne a; str r1,[r7]; b n
  back: cmp r8,r1; ldreq r2,[r5,#8]; streq r2,[r7]
  n: add r5,r5,#32; b l
  end: pop {r4,r5,r6,r7,r8,r9,r10,pc}`);
 const showView=adr(0x53184a70);
 const enter=(name:string,table:number)=>emit('enter_'+name,`push {r0,r1,r2,r3,ip,lr}; ${addr('r1',table)}; bl #${swap}; pop {r0,r1,r2,r3,ip,lr}; b #${showView}`);
 hook(adr(0x531df7ac),enter('wb',wbSwap),branchWord(adr(0x531df7ac),showView,14,false),'white balance OnEnter: iOS Style views on the camera screen, the theme\'s on HDMI',false);
 hook(adr(0x531c77c0),enter('ic',icSwap),branchWord(adr(0x531c77c0),showView,14,false),'Image Control OnEnter: iOS Style views on the camera screen, the theme\'s on HDMI',false);

 // ---- touch: the lists' and the buttons' own handlers (vtable +0xC of the clones; the camera's list handler is not run)
 // The state lives in the list (the native handler's fields, unused by these lists): +0x164 the flags F_*, +0x160 the
 // press {x | y << 10 | selection << 20}. The camera's touch events (View::OnTouch from the root, as the native list reads
 // them): byte 0 = finger on, +0x50 the gesture (1 finger down, 5 move, 7 fling: +0x54 -> its velocity {x, y} px/s),
 // the point at +8 / +0xC. Every event ends the press when byte 0 is 0 (the finger left).
 const invalidate=adrHex(0x535acccc),setSel=adrHex(0x535943c8),udiv=adrHex(0x53154a70);
 // choose(list, i): i clamped to the rows; made the selection (the list's own setter) when it is another, enabled row
 const choose=emit('choose',`push {r4,r5,r6,lr}; mov r4,r0; mov r5,r1
  bl #${win}; sub r3,r1,#1; cmp r5,r3; movgt r5,r3; cmp r5,#0; movlt r5,#0; cmp r3,#0; blt done
  cmp r5,r2; beq done
  mov r0,r4; mov r1,r5; bl #${record}; cmp r0,#0; beq done; ldrb r0,[r0,#4]; cmp r0,#0; beq done
  mov r0,r4; mov r1,r5; bl #${setSel}
  done: pop {r4,r5,r6,pc}`);
 // rowAt(list, x, y) -> the row drawn there (white balance: from the bottom up; Image Control: the selection at slot 2, later
 // items above it), or 0xFFFF
 const rowAt=(kind:'wb'|'ic')=>{const b=kind==='wb'?WB_BOUNDS:IC_BOUNDS,[x0,x1]=kind==='wb'?[WB_ROW_X0,WB_ROW_X1]:[IC_X0,IC_X1];
  return emit(kind+'_row_at',`push {r4,r5,r6,r7,lr}; mov r4,r0; mov r6,r1; mov r7,r2
  ${within('r6',x0,x1,'none')}; movw r0,#${b[0]}; cmp r7,r0; blt none
  ${b.slice(1).map((y,s)=>`movw r0,#${y}; cmp r7,r0; movlt r5,#${s}; blt found`).join('; ')}; b none
  found: mov r0,r4; bl #${win}
  rsb r5,r5,#2; adds r0,r2,r5; bmi none
  cmp r0,r1; bhs none; pop {r4,r5,r6,r7,pc}
  none: movw r0,#65535; pop {r4,r5,r6,r7,pc}`);};
 const wbRowAt=rowAt('wb'),icRowAt=rowAt('ic');
 const ROW_PITCH={wb:WB_PITCH,ic:Math.round((TY[5]-TY[0])/5)};
 const listTouch=(kind:'wb'|'ic')=>{const b=kind==='wb'?WB_BOUNDS:IC_BOUNDS,[x0,x1]=kind==='wb'?[WB_ROW_X0,WB_ROW_X1]:[IC_X0,IC_X1];
  const P=ROW_PITCH[kind],rowFn=kind==='wb'?wbRowAt:icRowAt;
  // a move of the finger by D rows: both lists' rows go up (finger down = a later row; Image Control too)
  const toward=(neg:string)=>`cmp ${neg},#0; rsbne r0,r0,#0`;
  const ax0=btnA[0]-R,ay0=btnA[1]-R,ax1=btnA[0]+R,ay1=btnA[1]+R,M=LIFT_MARGIN;
  return emit(kind+'_list_touch',`push {r4,r5,r6,r7,r8,r9,r10,r11,lr}; sub sp,sp,#12
  mov r4,r0; mov r5,r1; ldrb r6,[r4,#0x164]; ldr r8,[r5,#8]; ldr r9,[r5,#0xc]; ldrb r10,[r5]; ldrb r11,[r5,#0x50]
  cmp r10,#0; beq held; cmp r11,#1; bne held
  // a finger down (also one whose lift never came): a new press
  and r7,r6,#${F_A}; bic r6,r6,#${F_ROWS|F_DRAG|F_FLUNG|F_A}
  ${kind==='wb'?`${within('r8',ax0,ax1,'rows')}; ${within('r9',ay0,ay1,'rows')}; orr r6,r6,#${F_A}; mov r7,#1; b pressed`:''}
  rows: ${within('r8',x0,x1,'idle')}; ${within('r9',b[0],b[b.length-1],'idle')}; orr r6,r6,#${F_ROWS}
  pressed: add r0,r4,#0x100; ldrh r0,[r0,#0x10]; mov r0,r0,lsl #20; orr r0,r0,r9,lsl #10; orr r0,r0,r8; str r0,[r4,#0x160]
  idle: strb r6,[r4,#0x164]; cmp r7,#0; movne r0,r4; blne #${invalidate}; mov r0,#0; b out
  held: tst r6,#${F_A}; bne a_held; tst r6,#${F_ROWS}; bne r_held; mov r0,#0; b out
  // the A button (white balance): lit while held, AWB when the finger leaves it; moving away lets it go
  a_held: cmp r10,#0; beq a_up; cmp r11,#5; bne one
  movw r0,#${ax0-M}; cmp r8,r0; blt a_off; movw r0,#${ax1+M}; cmp r8,r0; bge a_off
  movw r0,#${ay0-M}; cmp r9,r0; blt a_off; movw r0,#${ay1+M}; cmp r9,r0; bge a_off; b one
  a_off: bic r6,r6,#${F_A}; strb r6,[r4,#0x164]; mov r0,r4; bl #${invalidate}; b one
  a_up: bic r6,r6,#${F_A}; strb r6,[r4,#0x164]; mov r0,r4; bl #${invalidate}; mov r0,r4; mov r1,#0; bl #${choose}; b one
  // the rows: a tap chooses the row under it when the finger leaves; a drag moves the selection a row per ${P} px from the
  // selection at the press; a fling adds the camera list's own glide, (0.9 v)^2 / (2 x its deceleration +0x144)
  r_held: cmp r11,#7; bne r_move; tst r6,#${F_FLUNG}; bne r_up
  ldr r0,[r5,#0x54]; cmp r0,#0; beq r_up; ldr r0,[r0,#4]
  movw r1,#2000; cmp r0,r1; movgt r0,r1; rsb r1,r1,#0; cmp r0,r1; movlt r0,r1
  mov r2,#0; cmp r0,#0; rsblt r0,r0,#0; movlt r2,#1; str r2,[sp]
  mov r1,#9; mul r2,r0,r1; mov r0,r2; mov r1,#10; bl #${udiv}; mul r2,r0,r0; mov r0,r2
  ldr r1,[r4,#0x144]; cmp r1,#1; blt flung; mov r1,r1,lsl #1; bl #${udiv}
  add r0,r0,#${P>>1}; mov r1,#${P}; bl #${udiv}; ldr r2,[sp]; ${toward('r2')}
  add r1,r4,#0x100; ldrh r1,[r1,#0x10]; add r1,r1,r0; mov r0,r4; bl #${choose}
  flung: orr r6,r6,#${F_FLUNG|F_DRAG}; strb r6,[r4,#0x164]; b r_up
  r_move: cmp r11,#5; bne r_up; tst r6,#${F_FLUNG}; bne r_up
  ldr r7,[r4,#0x160]; mov r0,r7,lsr #10; mov r0,r0,lsl #22; mov r0,r0,lsr #22; sub r0,r9,r0
  tst r6,#${F_DRAG}; bne drag
  cmp r0,#0; rsblt r1,r0,#0; movge r1,r0; cmp r1,#${DRAG_START}; blt r_up
  orr r6,r6,#${F_DRAG}; strb r6,[r4,#0x164]
  drag: mov r2,#0; cmp r0,#0; rsblt r0,r0,#0; movlt r2,#1; str r2,[sp]
  add r0,r0,#${P>>1}; mov r1,#${P}; bl #${udiv}; ldr r2,[sp]; ${toward('r2')}
  mov r1,r7,lsr #20; and r1,r1,#255; add r1,r1,r0; mov r0,r4; bl #${choose}
  r_up: cmp r10,#0; bne one; tst r6,#${F_DRAG}; bne r_end
  ldr r7,[r4,#0x160]; mov r1,r7,lsl #22; mov r1,r1,lsr #22; mov r2,r7,lsr #10; mov r2,r2,lsl #22; mov r2,r2,lsr #22
  mov r0,r4; bl #${rowFn}; movw r1,#65535; cmp r0,r1; beq r_end; mov r1,r0; mov r0,r4; bl #${choose}
  r_end: bic r6,r6,#${F_ROWS|F_DRAG|F_FLUNG}; strb r6,[r4,#0x164]; mvn r0,#0; str r0,[r4,#0x160]
  one: mov r0,#1
  out: add sp,sp,#12; pop {r4,r5,r6,r7,r8,r9,r10,r11,pc}`);};
 const wbTouch=listTouch('wb'),icTouch=listTouch('ic');
 patch.setWord(wbList+0x0c,wbTouch,'apple panels: white balance list touch (tap, drag, fling, the A button)');
 patch.setWord(icList+0x0c,icTouch,'apple panels: Image Control list touch (tap, drag, fling)');
 // hit(view, x, y, grow) -> 1 when (x, y) is in the view's touch area grown by `grow`
 const hit=emit('hit',`push {r4,r5,lr}
  ldr r4,[r0,#0x30]; ldr r5,[r0,#0x74]; sub r4,r4,r5; sub r4,r4,r3; cmp r1,r4; blt no
  ldr r4,[r0,#0x30]; ldr r5,[r0,#0x38]; add r4,r4,r5; ldr r5,[r0,#0x7c]; add r4,r4,r5; add r4,r4,r3; cmp r1,r4; bge no
  ldr r4,[r0,#0x34]; ldr r5,[r0,#0x78]; sub r4,r4,r5; sub r4,r4,r3; cmp r2,r4; blt no
  ldr r4,[r0,#0x34]; ldr r5,[r0,#0x3c]; add r4,r4,r5; ldr r5,[r0,#0x80]; add r4,r4,r5; add r4,r4,r3; cmp r2,r4; bge no
  mov r0,#1; pop {r4,r5,pc}
  no: mov r0,#0; pop {r4,r5,pc}`);
 // the buttons (close, CUSTOMIZE): lit while held, their action (the camera's own handler, given a finger down at the
 // button's centre) when the finger leaves; moving away lets them go. Without the panel's list: the camera's handler.
 const nativeButton=patch.word(FGV+0x0c);
 // CUSTOMIZE with the iOS Style touch module's Customize page in the build: the word its RAM's "page wanted" word's address
 // goes in (apple-touch.ts; 0: none, the camera's own page). Released, the button closes the Styles page as its close button
 // does (OK: the look chosen stays) and sets that word; the module opens its page over the live view.
 const custPend=patch.append(u32le([0]),4);
 const buttonTouch=emit('button_touch',`push {r4,r5,r6,r7,r8,r9,r10,lr}; sub sp,sp,#0x60
  mov r4,r0; mov r5,r1
  ldr r0,[r4]; ${addr('r1',icCustomize)}; cmp r0,r1; moveq r8,#${F_CUST}; movne r8,#${F_CLOSE}
  ldr r0,[r4,#4]; cmp r0,#0; beq camera; ldr r2,[r0,#0xc]; ldr r3,[r0,#0x10]
  find: cmp r2,r3; bhs camera; ldr r6,[r2],#4; cmp r6,#0; beq find; ldr r0,[r6]
  ${addr('r1',wbList)}; cmp r0,r1; beq found; ${addr('r1',icList)}; cmp r0,r1; bne find
  found: ldrb r7,[r6,#0x164]; ldrb r9,[r5]; ldrb r10,[r5,#0x50]
  cmp r9,#0; beq lift; cmp r10,#1; bne moved
  mov r0,r4; ldr r1,[r5,#8]; ldr r2,[r5,#0xc]; mov r3,#0; bl #${hit}; cmp r0,#0; beq away
  orr r7,r7,r8; strb r7,[r6,#0x164]; mov r0,r6; bl #${invalidate}; mov r0,#1; b out
  away: tst r7,r8; beq zero; bic r7,r7,r8; strb r7,[r6,#0x164]; mov r0,r6; bl #${invalidate}; b zero
  moved: tst r7,r8; beq zero; cmp r10,#5; bne one
  mov r0,r4; ldr r1,[r5,#8]; ldr r2,[r5,#0xc]; mov r3,#${LIFT_MARGIN}; bl #${hit}; cmp r0,#0; bne one
  bic r7,r7,r8; strb r7,[r6,#0x164]; mov r0,r6; bl #${invalidate}; b one
  lift: tst r7,r8; beq zero; bic r7,r7,r8; strb r7,[r6,#0x164]; mov r0,r6; bl #${invalidate}
  cmp r8,#${F_CUST}; bne press; ${addr('r0',custPend)}; ldr r0,[r0]; cmp r0,#0; beq press
  ldr r1,[r4,#4]; cmp r1,#0; beq press; ldr r2,[r1,#0xc]; ldr r3,[r1,#0x10]
  sib: cmp r2,r3; bhs press; ldr r9,[r2],#4; cmp r9,#0; beq sib; ldr r10,[r9]; ${addr('ip',icClose)}; cmp r10,ip; bne sib
  mov r1,#1; str r1,[r0]; mov r4,r9
  press: mov r0,#0; mov r1,#0
  z: str r0,[sp,r1]; add r1,r1,#4; cmp r1,#0x60; blo z
  mov r0,#1; strb r0,[sp]; strb r0,[sp,#0x50]
  ldr r0,[r4,#0x30]; ldr r1,[r4,#0x38]; add r0,r0,r1,lsr #1; str r0,[sp,#8]
  ldr r0,[r4,#0x34]; ldr r1,[r4,#0x3c]; add r0,r0,r1,lsr #1; str r0,[sp,#0xc]
  mov r0,r4; mov r1,sp; bl #${nativeButton}
  one: mov r0,#1; b out
  zero: mov r0,#0
  out: add sp,sp,#0x60; pop {r4,r5,r6,r7,r8,r9,r10,pc}
  camera: mov r0,r4; mov r1,r5; add sp,sp,#0x60; pop {r4,r5,r6,r7,r8,r9,r10,lr}; b #${nativeButton}`);
 for(const v of [wbClose,icClose,icCustomize])patch.setWord(v+0x0c,buttonTouch,'apple panels: button lit while held, acts on release');

 // ---- the lists' step (keys): no wrap at the ends
 const step=emit('step',`push {r2,r3}; ldr r2,[r0]; ${addr('r3',wbList)}; cmp r2,r3; beq mine; ${addr('r3',icList)}; cmp r2,r3; beq mine
  pop {r2,r3}; b #${sym('wheel05_step_guard')}
  mine: add r2,r0,#0x100; ldrh r2,[r2,#0x10]; add r2,r2,r1; cmp r2,#0; blt edge; ldrb r3,[r0,#0x108]; cmp r2,r3; bhs edge
  pop {r2,r3}; mov ip,sp; b #${adrHex(0x53594884)}
  edge: pop {r2,r3}; bx lr`);
 hook(adr(0x53594880),step,branchWord(adr(0x53594880),sym('wheel05_step_guard'),14,false),'iOS Style panels\' lists stop at their ends',false);

 Object.assign(report.symbols,{apple_wb_list_vtable:wbList,apple_ic_list_vtable:icList,apple_wb_root_vtable:wbRoot,apple_ic_root_vtable:icRoot,
  apple_wb_controller_vtable:wbCtl,apple_ic_controller_vtable:icCtl,apple_dead_string_vtable:deadString,apple_dead_header_vtable:deadHeader,
  apple_dead_guide_vtable:deadGuide,apple_wb_close_vtable:wbClose,apple_ic_customize_vtable:icCustomize,apple_ic_close_vtable:icClose,apple_cust_pend_ptr:custPend});
 APPLE_PANELS_CUST={patch,pend:custPend};
 APPLE_PANELS_LAST={wbListRect,icListRect,wbBounds:WB_BOUNDS,icBounds:IC_BOUNDS,wbRowX:[WB_ROW_X0,WB_ROW_X1],icX:[IC_X0,IC_X1],names:WB_NAMES,rowPitch:ROW_PITCH,dragStart:DRAG_START,liftMargin:LIFT_MARGIN};
 return report;
}
/** The last install's patch and its CUSTOMIZE word (apple-touch.ts puts the Customize page's "wanted" word's address in it). */
export let APPLE_PANELS_CUST:{patch:Patch;pend:number}|null=null;
/** The last install's geometry (for the probe and the report). */
export let APPLE_PANELS_LAST:{wbListRect:number[];icListRect:number[];wbBounds:number[];icBounds:number[];wbRowX:number[];icX:number[];names:string[];rowPitch:{wb:number;ic:number};dragStart:number;liftMargin:number}|null=null;
