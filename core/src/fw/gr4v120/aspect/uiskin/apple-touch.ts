// SPDX-License-Identifier: GPL-2.0-only
/**
 * GR IV 1.20 / 1.21: touch for the iOS Style live view's right side (apple-live.ts), and its probe (tools/appletouch/aptouch.c).
 * Installed after every other addition (build.ts), only with the iOS Style live view: a build without it is unchanged.
 * The module also draws the exposure mode button, the left column's
 * aperture / shutter readings, the exposure panel and the quick grid (through apple-blit.ts's and apple-text.ts's functions,
 * APPLE_BLIT_LAST / the live view's symbols: this file calls neither installer), takes the column's and those controls' taps,
 * and the keys while a panel or the grid is open. Its drawing data is one block (struct r2 in aptouch.c) made here from the
 * theme's assets (apple-data3.ts, apple-data2.ts's places) and their layout.
 *
 * What is hooked:
 *  - slot +0x28 of the theme's own LiveViewController vtable (liveview.ts live_controller_vtable, a clone the theme's BindViews
 *    puts on that controller only): OnMessage 0x5318FFB8 (1.21 0x5318FF90, asserted). A message other than 0x31 goes straight
 *    to it; 0x31 (a touch) goes to the module first, which consumes it (1) or hands it on (the stub then branches to OnMessage
 *    with r0 / r1 as they came). Controller::Dispatch 0x53184D80 calls this slot after the view tree's touch handlers and the
 *    broadcast to the models (of those only AppShutDownModel acts on 0x31: probably its power-off timer [I]); CaptureReadyModel
 *    and TouchAfModel get the message only at OnMessage's end (1.21 0x5319011C: the models of 0x53241540 and 0x53241180, each
 *    its vtable +8 with the message; the latter's vtable is TouchAfModel's by its RTTI) [C], so a consumed tap reaches neither.
 *  - the theme's LiveViewController vtable slot +0x2C (the per-loop update, UI task): whatever it holds (the camera's update
 *    0x5318F5A8 or uiskin/handnight.ts's wrapper of it, asserted) is called first, then the module (which 10), which closes
 *    what is open outside the shooting screen / while recording and invalidates the theme's root when what it draws changed;
 *  - SwitchModel::Notify 0x53272A80 (the keys; its first word `ldr r3, [r0, #0x760]`, or sensor shift's branch to its stub:
 *    either is continued) and the capture-ready fast path of a switch message (the `bl` at 0x53183C14 to 0x5325E67C, or to
 *    sensor shift's stub): the module first (which 8 / 9), a key it uses up returns at once (as shift.ts's stubs);
 *  - apple-live.ts's link words (its layout and root draw call the module through them: which 5, 6, 7).
 *  - with the probe: SetupModuleConfig's case 7 (JPEG_ENC, 0x53734110, reached through its jump table only): `add r5,r0,#0x110`
 *    becomes a branch to a stub that hands the recipe (r0 = r4) to the module, makes that instruction and branches back; the
 *    module records the shot and, when something is new, writes its file there (the back end's task, as handnight's log:
 *    nothing is written from the UI task, nor at LiveViewController's leave, its vtable + 0x3C);
 *  - with the probe: the one call of PlaybackSequence::PrepareQuickViewBuffer (0x536C12F8 `bl 0x536C02E0`): a stub that makes
 *    the call, then hands its result and the sequence (sl) to the module, and returns the call's result (the function returns
 *    whether it succeeded, not a buffer: the buffer it prepares stays inside the playback job);
 *  - with the probe: the one call of PlaybackSequence::DisplayQuickView (0x536C111C `bl 0x536C0360`, r1 = the picture it shows,
 *    which it copies with the picture copier 0x538FAC94): a stub that hands r1 and the sequence to the module, then branches
 *    to DisplayQuickView with the registers as they came.
 * RAM: APPLE_TOUCH_RAM_BYTES before the camera's heap (the heap's start and the start-up zero fill moved, as the other additions
 * do): word 0 the "gesture is ours" mark, word 1 the probe's allocation (operator new), then counters, what is open, and from
 * word APPLE_LIVE_COLUMN.word the left column's slots (apple-live.ts's layout writes them).
 *
 * The actions, each only when the native Fn lambda that emits the same event would emit it (its tests, read through the same
 * getters; aptouch.c):
 *  - 28 / 35 / 50: the crop menu item's setter 0x531BC4D8 (r1 = 0 / 1 / 2: the camera's crop table); no lambda sets the crop,
 *    so the Still / Movie lambda's tests, and not in movie mode (0x531BE238, GetCommonStillMovie 0x5329B310, 0x5377CAB8) nor
 *    while recording;
 *  - photo / video: app event 0x72, the Still / Movie lambda's (0x53396174: ShootingModel 0x5326E6C0, 0x5326E2D0, 0x5326E2C8,
 *    0x5326E808, 0x5326F3CC, CaptureReadyModel 0x533A2B28 all 0, 0x5377C484 != 2), posted as the Still / Movie menu handler
 *    0x53387F20 posts it (PostAppEvent 0x5325E2D8 on the App's event queue 0x53240818), and as that handler only when it
 *    changes the mode (0x5377CAB8);
 *  - the left column's macro flower: app event 0x73, the macro lambda's (0x53393C60, its tests and its branches);
 *  - more (⋮⋮): opens the quick grid; its + button: app event 0x8E, the ADJ lambda's (0x53393A78, its tests);
 *  - the exposure mode button and the column's aperture / shutter / compensation: the exposure panel; a step there is the dial's
 *    app event (0x39 .. 0x40), only when the value is set by hand (the program's table 0x532589D4);
 *  - the column's white balance 0xA5 / 0x97, focus 0x98, flash 0xA0, drive 0x95, each behind its Fn lambda's tests;
 *  - the grid's cells: aspect 0xBD, HDF 0xC0, self-timer 0xC2 (the camera cycles them), file format through its setter
 *    0x532FD208, handheld night through its list's setter (only in a build with it), Image Control 0xA5,
 *    white balance 0x97, flash 0xA0, ISO 0x47, focus 0x98 (the camera's lists), exposure compensation its panel; the
 *    snap distance's cell is the counter's (the shots left, view 16's text), shown only.
 * [I]: a cell's state from the camera's views (Image Control 9, flash 11, focus 6: their icons) and settings getters (aspect,
 * format, snap distance, HDF, self-timer, ISO auto, the exposure program); the self-timer's values 1 / 3 read as 2 s / 10 s;
 * the colour temperature read at settings + 0x136 / + 0x4F8 (movie); Tv / Av read from the live view's record (+0x508 /
 * +0x50C, APEX floats, as the bottom row's formatter reads them), their ranges from the AE's getters (used only when they
 * hold the value).
 */
import {Patch,expectWord,u32le} from '../build';
import {branchTarget,branchWord,movWord} from '../arm';
import {assembleVisualWords as assembleWords} from './visual-arm';
import {adr} from '../../target';
import {UI_SKIN_LAST_LIVE_REPORT} from './liveview';
import {UI_SKIN_LAST_ASSETS,UI_SKIN_LAST_STOCK_MENU_REPORT} from './install';
import {UI_SKIN_LAST_RUNTIME_REPORT} from './runtime';
import {placeStockMenuFlag} from './stockmenu';
import {APPLE_RIGHT,APPLE_LIVE_COLUMN,APPLE_LIVE_READING,APPLE_LEVEL,APPLE_FOCAL} from './apple-live';
import {APPLE_FONTS} from './apple-data';
import {APPLE2_PLACE,APPLE2_VFONTS,APPLE2_GEOMETRY} from './apple-data2';
import {APPLE3K_PLACE} from './apple-data-3k';
import {APPLE3_PLACE,APPLE3_HFONTS,APPLE3_LAYOUT,APPLE3_GRID_VALUES} from './apple-data3';
import {APPLE_BLIT_LAST,APPLE_BLIT_DIAG,appleRgbaWord,placeAppleBlitDiag} from './apple-blit';
import {appleTextStyles} from './apple-text';
import {APTOUCH_CODE,APTOUCH_CODE_LENGTH} from './apple-touch-code';
import {APTOUCH_3K_CODE,APTOUCH_3K_CODE_LENGTH} from './apple-touch-3k-code';

/** The one switch for the probe, a test build only (records every touch and the first shot's thumbnail clues, written to C:\ATppppnn.BIN at
 * the JPEG encoder step). Off in every build the app makes. */
export const APPLE_TOUCH_PROBE=false;
export const APPLE_TOUCH_MAGIC=0x31505441; // "ATP1"
export const APPLE_TOUCH_RAM_BYTES=0x100;
/** The boxes' size where there is room (80 x 80 about the control's centre); the focal lengths' height is their spacing. */
const TAP=44,BIG=80;

export interface AppleTouchReport{symbols:Record<string,number>;hooks:{site:number;target:number;expected:number;reason:string}[];boxes:{name:string;box:number[]}[];probe:boolean;ram:number;ctxWords:number;
 /** the drawing data (struct r2): its address and size, the grid's states per cell */
 r2:{address:number;bytes:number;states:number[]}}
/** What build.ts knows: the build's added aspect ratios (their identities and texts), handheld night's list setter and switch
 *  byte when the build has it (else the grid's NIGHT cell is drawn disabled and does nothing). */
export interface AppleTouchOptions{ratios:readonly {id:number;ratio:string}[];hn:{listSet:number;switchByte:number}|null;
 /** movie4k.ts's 4K latch (MOVIE4K_LATCH) when the build has 4K movies, else 0 (the column's movie item says FHD) */
 latch:number;
 /** the added slots' names (styles 38 ..), the Customize page's titles for them */
 slotNames?:readonly string[];
 /** the movie grid's quality and movie SR cells: movie4k.ts's Resolution list's set (this, row: 0 FHD, 1 4K; with 3K in the build,
  *  res3k, 1 3K and 2 4K: the module built for that, apple-touch-3k-code.ts) and
  *  moviesr.ts's Movie SR list's set / current (this, row: 0 Off, 1 Sensor Shift, 2 Electronic); 0 when the build has none;
  *  srElectronic: Movie SR's list has its Electronic row (false with the movie AF, moviesr.ts: Off and Sensor Shift only) */
 movie?:{resSet:number;res3k?:boolean;res4k?:boolean;srSet:number;srCurrent:number;srElectronic?:boolean}}
export let APPLE_TOUCH_LAST_REPORT:AppleTouchReport|null=null;

const fail=(m:string):never=>{throw new Error('appleTouch: '+m);};
const lo=(v:number)=>v&0xffff,hi=(v:number)=>v>>>16;
const movwOf=(w:number):number|undefined=>((w&0x0fb00000)===0x03000000?((w>>>4)&0xf000)|(w&0xfff):undefined);

// ---- the drawing data (struct r2 in aptouch.c: every field as it is declared there; the C asserts the offsets) ----
export const APPLE_TOUCH_R2_MAGIC=0x44325241; // "AR2D"
const ND_KEY=0x10;   // aptouch.c C_ND
const R2_CELLS=932,R2_BYTES_BASE=6380,R2_BYTES_3K=6404,SLIDER_STEP=96;   // + the photo / video switch (aptouch.c SLIDER_STEP)
/** The movie page's left column (its "4K / 30" item): the value's
 *  centre 6 px above the slot's centre, the frame rate's small label's centre 8 px under it (LAB_BASE - 4); the speaker on it. */
const MOVIE_VALUE_DY=-6,MOVIE_LABEL_DY=8;
/** the grid's cells in the module's order (aptouch.c C_ASPECT ..): its APPLE3_GRID_VALUES key, its label image, its gates */
const G_COMMON=0x3f,G_LENS2=1<<13,G_MOVIE=1<<14,G_NO_NIGHT=1<<21;
const CELLS:readonly {key:string;label:string;gates:number}[]=[
 {key:'aspect',label:'aspect',gates:G_COMMON|G_MOVIE|G_LENS2},{key:'styles',label:'styles',gates:G_COMMON|G_LENS2},
 {key:'format',label:'format',gates:G_COMMON|G_MOVIE|G_LENS2},{key:'remaining',label:'remaining',gates:0},
 {key:'hdf',label:'hdf',gates:G_COMMON},{key:'ev',label:'exposure',gates:G_COMMON},
 {key:'night',label:'night',gates:G_COMMON|G_MOVIE|G_NO_NIGHT},{key:'awb',label:'awb',gates:G_COMMON|G_LENS2},
 {key:'flash',label:'flash',gates:G_COMMON|G_MOVIE},{key:'timer',label:'timer',gates:G_COMMON|G_MOVIE},
 {key:'iso',label:'iso',gates:G_COMMON|G_MOVIE},{key:'focus',label:'focus',gates:G_COMMON},
];
/** The movie grid, two rows of four (aptouch.c struct r2 mcell, C_QUALITY ..): the camera's frame rate and
 *  4K, the movie shake reduction, then six of the stills grid's cells (their states shared): its key in CELLS or a new one */
const C_QUALITY=12,C_MSR=13;
const MCELLS:readonly {key:string;label:string;gates:number;kind:number}[]=[
 {key:'quality',label:'quality',gates:G_COMMON,kind:C_QUALITY},{key:'msr',label:'moviesr',gates:G_COMMON,kind:C_MSR},
 {key:'ev',label:'exposure',gates:G_COMMON,kind:5},{key:'awb',label:'awb',gates:G_COMMON|G_LENS2,kind:7},
 {key:'styles',label:'styles',gates:G_COMMON|G_LENS2,kind:1},{key:'hdf',label:'hdf',gates:G_COMMON,kind:4},
 {key:'focus',label:'focus',gates:G_COMMON,kind:11},{key:'remaining',label:'remaining',gates:0,kind:3},
];
/** the movie grid's rows (its columns are the stills grid's): circles the same size, further apart */
const MOVIE_ROWS=[142,302];
/** the horizontal fonts, in the module's order (struct r2 fonts: ratio w / y, big w / y, small w / y) */
const HFONTS=['apple-font-g-ratio-w','apple-font-g-ratio-y','apple-font-g-big-w','apple-font-g-big-y','apple-font-g-small-w','apple-font-g-small-y'];
interface Img{id:number;did:number;x:number;y:number;op:number;dop:number;write:number}
interface Part{kind:1|2;im:Img;font:number;dfont:number;str:string|null;tx:number;ty:number}
interface GState{key:number;any:boolean;parts:Part[]}
type Item=readonly (string|number)[];

/** The block the module draws from (struct r2), made from the theme's assets as registered (UI_SKIN_LAST_ASSETS), their
 *  places (apple-data3.ts; the exposure panel's buttons apple-data2.ts's), the layout, apple-blit.ts's panel descriptors and
 *  vertical text style, and apple-text.ts's styles. Offsets in it are from its start (position independent). */
export function appleTouchDrawing(assets:Record<string,{id:number;width:number;height:number}>,blit:{panel:(kind:string,width:number)=>number;vstyles:Record<string,number>},
 opts:AppleTouchOptions):{bytes:Uint8Array;states:number[]}{
 const asset=(n:string)=>{const a=assets[n]??fail('asset '+n+' is not registered');return a;};
 const place3=(n:string)=>{const P=APPLE3_PLACE[n]??APPLE3K_PLACE[n]??fail('no place for '+n);const a=asset(n);if(a.width!==P.w||a.height!==P.h)fail(`${n}: registered ${a.width}x${a.height}, placed ${P.w}x${P.h}`);return P;};
 // an image of apple-data3.ts's set: x / y its fixed place, or (dx, dy) + an offset from its reference
 const img3=(n:string,ox=0,oy=0,fixed=false):Img=>{const P=place3(n);
  if(fixed!==(P.x!==undefined))fail(`${n}: ${fixed?'no fixed place':'a fixed place, not a reference'}`);
  const x=fixed?P.x!:P.dx!+ox,y=fixed?P.y!:P.dy!+oy;
  return {id:asset(n).id,did:P.disabled?asset(P.disabled).id:0,x,y,op:P.op,dop:P.dop,write:P.draw==='write'?1:0};};
 // the exposure panel's buttons (the white balance panel's: blended at their reference + dx / dy)
 const img2=(n:string,rx:number,ry:number):Img=>{const P=APPLE2_PLACE[n]??fail('no place for '+n);if(P.dx===undefined||P.dy===undefined)fail(n+': no reference offset');
  return {id:asset(n).id,did:0,x:rx+P.dx!,y:ry+P.dy!,op:P.op,dop:P.dop,write:0};};
 const with3k=!!opts.movie?.res3k,with4k=!with3k||!!opts.movie?.res4k,R2_BYTES=with3k?R2_BYTES_3K:R2_BYTES_BASE;
 const NONE:Img={id:0,did:0,x:0,y:0,op:0,dop:0,write:0};
 const L=APPLE3_LAYOUT,G=L.grid,E=L.exposure,live=L.live;
 const fills=E.fills as Record<string,readonly number[]>;
 const fill=(k:string)=>appleRgbaWord(fills[k]??fail('no ruler colour '+k));
 if(E.panel[3]!==APPLE2_GEOMETRY.panelH||G.panel[3]!==APPLE2_GEOMETRY.panelH)fail('panel heights differ from apple-blit.ts\'s');
 // ---- the grid's states
 const base=G.baselines as Record<string,number>,sub=G.sub as unknown as Record<string,{icon:readonly number[];word:readonly number[]|null;at?:readonly number[]}>;
 const fontIndex=(n:string)=>{const i=HFONTS.indexOf(n);if(i<0)fail('no font '+n);return i;};
 const part=(it:Item,dyn:boolean):Part=>{
  const [kind,name,c3,c4,c5]=it;
  if(kind==='icon'){
   const n=`apple-g-${name}-${c3}`;let ox=0,oy=0;
   if(typeof c4==='string'){const s=sub[c4]??fail('no sub '+c4);ox=s.icon[0]+(s.at?s.at[0]:0);oy=s.icon[1]+(s.at?s.at[1]:0);}
   else if(c4!==undefined){ox=c4 as number;oy=(c5 as number)??0;}
   return {kind:1,im:img3(n,ox,oy),font:0,dfont:0,str:null,tx:0,ty:0};
  }
  if(kind==='word'){
   const n=`apple-g-w-${name}-${c3}`,row=c4 as string;let ox=0,oy=0;
   if(base[row]!==undefined)oy=base[row];else{const w=sub[row]?.word??fail('no row '+row);ox=w[0];oy=w[1];}
   if(!Number.isInteger(oy))fail('baseline '+row+' not rounded');
   return {kind:1,im:img3(n,ox,oy),font:0,dfont:0,str:null,tx:0,ty:0};
  }
  if(kind==='text'){
   const fn=`apple-font-g-${name}-${c4}`,H=APPLE3_HFONTS[fn]??fail('no font '+fn),row=c5 as string;
   if(base[row]===undefined||!Number.isInteger(base[row]))fail('no row '+row);
   const str=String(c3);
   if(!dyn)for(const ch of str)if(!H.glyphs.some(g=>g.cp===ch.codePointAt(0)))fail(`${fn} has no glyph for ${JSON.stringify(ch)}`);
   return {kind:2,im:{...NONE,op:H.op,dop:H.dop},font:fontIndex(fn),dfont:fontIndex(H.disabled??fn),str:dyn?null:str,tx:0,ty:base[row]};
  }
  return fail('grid item '+JSON.stringify(it));
 };
 const values=(k:string)=>APPLE3_GRID_VALUES[k]??fail('no grid values for '+k);
 const st=(key:number|'any',items:readonly Item[],dyn:(i:number)=>boolean=()=>false):GState=>({key:key==='any'?0:key>>>0,any:key==='any',parts:items.map((it,i)=>part(it,dyn(i)))});
 const byValue=(k:string,v:string)=>(values(k).find(e=>e.value===v)??fail(`grid ${k}: no value ${v}`)).draw as readonly Item[];
 const byPrefix=(k:string,v:string)=>{const m=values(k).filter(e=>e.value.startsWith(v));if(m.length!==1)fail(`grid ${k}: ${m.length} values start with ${v}`);return m[0].draw as readonly Item[];};
 const FONT_RATIO='apple-font-g-ratio-w';
 const ratioWidth=(r:string)=>[...r].reduce((w,ch)=>w+((APPLE3_HFONTS[FONT_RATIO].glyphs.find(g=>g.cp===ch.codePointAt(0))??fail(`ratio font: no ${ch}`)).adv),0);
 const spread=(r:string)=>Math.max(0,Math.ceil((ratioWidth(r)-ratioWidth('3:2'))/2));
 const ratioState=(id:number,r:string):GState=>{
  const known=values('aspect').find(e=>e.value===r);
  const items:Item[]=known?[...known.draw]:[['icon','ratio-l','y',-spread(r),0],['icon','ratio-r','y',spread(r),0],['text','ratio',r,'y','ratio']];
  if(known){const s=spread(r);if((known.draw[0][3]??0)!==-s||(known.draw[1][3]??0)!==s)fail(`grid aspect ${r}: the manifest's spread is not ${s}`);}
  return st(id,items);
 };
 // the camera's four (settings getter 0x5329CCC4: 0 3:2, 1 4:3, 2 16:9, 3 1:1, build.ts FACTORY_ORDER), then the build's
 const ratioText=(t:string)=>t.includes(':')?t:t+':1';
 const aspect=[ratioState(0,'3:2'),ratioState(1,'4:3'),ratioState(2,'16:9'),ratioState(3,'1:1'),...opts.ratios.map(r=>ratioState(r.id,ratioText(r.ratio))),
  st('any',[['icon','ratio-l','y'],['icon','ratio-r','y']])];
 const wbKeys=[0,1,2,4,5,6,7,8,9,10,11,19,13,16,255,254,253];
 if(values('awb').length!==wbKeys.length||values('awb').some((e,i)=>!e.value.startsWith(wbKeys[i]+' ')))fail('grid awb: the values are not the white balance table');
 const FOCUS=[38,87,355,356,357,360,362,364];
 const focusNamed:[number,string][]=[[359,'MF'],[363,'Snap'],[358,'∞']];
 const states:GState[][]=[
  aspect,
  [st(387,byValue('styles','Standard')),st('any',values('styles')[1].draw as readonly Item[])],
  [st(2,byValue('format','RAW+JPEG')),st(1,byValue('format','RAW')),st(0,byValue('format','JPEG'))],
  // the camera's counter, only shown (aptouch.c C_REMAIN: 1 digits only, 2 a time; its text is the camera's)
  [st(1,byPrefix('remaining','Count'),()=>true),st(2,byPrefix('remaining','Time'),()=>true)],
  // HDF 0 On, 1 Off; on a GR IV with an ND filter the same cell is ND (aptouch.c C_ND + 0 Auto, 1 On, 2 Off), as the flash and ISO
  // cells: what the camera chooses white with AUTO under it, On yellow, Off white
  [st(0,byValue('hdf','On')),st(1,byValue('hdf','Off')),
   st(ND_KEY,[['word','nd','w','two1'],['word','auto','w','two2']]),st(ND_KEY+1,[['word','nd','y','one']]),st(ND_KEY+2,[['word','nd','w','one']])],
  [st(0,byValue('ev','0.0')),st(1,values('ev')[1].draw as readonly Item[],()=>true)],
  [st(0,byValue('night','Off')),st(1,byValue('night','On'))],
  values('awb').map((e,i)=>st(wbKeys[i],e.draw as readonly Item[],j=>wbKeys[i]===16&&(e.draw[j] as Item)[0]==='text')),
  [st(0,byValue('flash','Off')),st(337,byPrefix('flash','On (')),st(338,byPrefix('flash','On (')),st(339,byPrefix('flash','Red-eye')),
   st(206,byPrefix('flash','Slow sync (')),st(205,byPrefix('flash','Slow sync red-eye')),st('any',byValue('flash','Auto'))],
  [st(0,byValue('timer','Off')),
   st(1,(byPrefix('timer','2 s') as Item[]).map(it=>it[0]==='text'?[it[0],it[1],'2s',it[3],it[4]]:it)),
   st(3,(byPrefix('timer','2 s') as Item[]).map(it=>it[0]==='text'?[it[0],it[1],'10s',it[3],it[4]]:it))],
  [st(0,byPrefix('iso','AUTO')),st(1,byPrefix('iso','Manual'),j=>j===1)],
  [...FOCUS.map(id=>st(id,byValue('focus','Camera '+id))),...focusNamed.map(([id,v])=>st(id,byPrefix('focus',v+' ('))),
   st('any',[byValue('focus','Camera 38')[0]])],
 ];
 if(states.length!==CELLS.length||CELLS.some((c,i)=>!(c.key in APPLE3_GRID_VALUES)||Object.keys(APPLE3_GRID_VALUES)[i]!==c.key))fail('the grid\'s cells are not the manifest\'s');
 // the movie grid's own two cells' states (key: the frame rate 0 60p / 1 30p / 2 24p, + 4 with 4K; Off / Sensor Shift / Electronic)
 const mstates:GState[][]=[
  [st(0,byValue('quality','FHD 60p')),st(1,byValue('quality','FHD 30p')),st(2,byValue('quality','FHD 24p')),
   st(5,byValue('quality','4K 30p')),st(6,byValue('quality','4K 24p')),
   // with 3K in the build: + 8, drawn as 4K's with its own word
   ...(with3k?[30,24].map((f,i)=>st(9+i,[['word','3k','y','two1'],['text','small',String(f),'y','two2']])):[])],
  [st(0,byValue('msr','Off')),st(1,byValue('msr','Sensor Shift')),st(2,byValue('msr','Electronic'))],
 ];
 if(Object.keys(APPLE3_GRID_VALUES).slice(CELLS.length).join()!=='quality,msr')fail('the movie grid\'s cells are not the manifest\'s');
 for(const m of MCELLS)if(m.kind<12&&CELLS[m.kind].key!==m.key)fail('movie grid: cell '+m.key+' is not the stills grid\'s kind '+m.kind);
 for(const[i,s]of [...states,...mstates].entries()){
  const ck=i<CELLS.length?CELLS[i].key:['quality','msr'][i-CELLS.length];
  if(s.some(x=>x.parts.length>3))fail(`grid ${ck}: more than three parts`);
  const keys=s.filter(x=>!x.any).map(x=>x.key);if(new Set(keys).size!==keys.length)fail(`grid ${ck}: a key twice`);
  if(s.filter(x=>x.any).length>1)fail(`grid ${ck}: two "any" states`);
 }
 // ---- the block: the fixed part (struct r2), then the states, the fonts, their glyphs, the strings
 const head:number[]=[],tail:number[]=[];
 const put=(b:number[],v:number,n:number)=>{for(let i=0;i<n;i++)b.push((v>>>(8*i))&255);};
 const W=(v:number,b=head)=>{if(!Number.isInteger(v)||v< -0x80000000||v>0xffffffff)fail('word '+v);put(b,v>>>0,4);};
 const H16=(v:number,b=head)=>{if(!Number.isInteger(v)||v<0||v>0xffff)fail('halfword '+v);put(b,v,2);};
 const I=(m:Img,b=head)=>{W(m.id,b);W(m.did,b);W(m.x,b);W(m.y,b);H16(m.op,b);H16(m.dop,b);W(m.write,b);};
 const align=(b:number[],n:number)=>{while(b.length%n)b.push(0);};
 const strings=new Map<string,number>(),stringBytes:number[]=[];
 const string=(s:string)=>{let o=strings.get(s);if(o===undefined){o=stringBytes.length;for(const ch of s){const c=ch.codePointAt(0)!;if(c>0xffff)fail('string '+s);put(stringBytes,c,2);}put(stringBytes,0,2);strings.set(s,o);}return o;};
 // the tail: states (each cell's in a row), fonts, glyphs, strings (their offsets known once the tail before them is)
 const nStates=[...states,...mstates].reduce((n,s)=>n+s.length,0),statesAt=R2_BYTES,fontsAt=statesAt+156*nStates;
 const glyphsAt=fontsAt+20*HFONTS.length,nGlyphs=HFONTS.reduce((n,f)=>n+(APPLE3_HFONTS[f]??fail('no font '+f)).glyphs.length,0),stringsAt=glyphsAt+8*nGlyphs;
 for(const s of [...states,...mstates])for(const x of s)for(const q of x.parts)if(q.kind===2&&q.str!==null)string(q.str);
 // the fixed part
 W(APPLE_TOUCH_R2_MAGIC);W(0); // bytes: filled in below
 I(img3('apple-l-mode',0,0,true));
 const ref=live.modeLabelRef,letters=['p','av','tv','m','sn','u1','u2','u3','b','t'];
 for(const l of letters)I(img3('apple-l-m-'+l,ref[0],ref[1]));
 for(const n of ['iris','dial','sup1'])for(const c of ['w','y'])I(img3(`apple-l-${n}-${c}`));
 const supAdv=place3('apple-l-sup1-w').adv??fail('apple-l-sup1-w: no advance');
 W(live.leftColumnX);W(supAdv);W(-3);W(2*live.leftColumnX);
 W(APPLE_FONTS.v16w.top);W(appleTextStyles.v16w);W(appleTextStyles.v16y);
 for(const v of E.panel)W(v);W(blit.panel('b',E.panel[2]));
 const [ax,ay]=E.btnA,[xx,xy]=E.btnX;
 I(img2('apple-w-btn',ax,ay));I(img2('apple-w-a-y',ax,ay));I(img2('apple-w-a-w',ax,ay));I(img2('apple-w-btn',xx,xy));I(img2('apple-w-x',xx,xy));
 for(const t of ['shutter','lens','exposure'])I(img3('apple-w-title-'+t,0,0,true));
 const vstyle=blit.vstyles['apple-font-v-val'];if(vstyle===undefined)fail('no vertical style apple-font-v-val');
 W(E.valueBaseX);W(E.valueCenterY);W(vstyle);W(APPLE2_VFONTS['apple-font-v-val'].autoOp);
 W(E.tickX[0]);W(E.tickX[1]);W(E.pointer.x[0]);W(E.pointer.x[1]);W(E.pointer.y[0]);W(E.pointer.y[1]);W(E.tickRow0);W(E.tickPitch);
 if(E.ticks!==6)fail('the ruler is not six ticks each way');
 W(fill('979797'));W(fill('626262'));W(fill('979797-55'));W(fill('626262-55'));W(fill('pointer'));
 const box=(cx:number,cy:number)=>[cx-TAP/2,cy-TAP/2,cx+TAP/2,cy+TAP/2];
 const [px0,py0,pw,ph]=E.panel,ptrMid=(E.pointer.y[0]+E.pointer.y[1])>>1;
 const hitA=box(ax,ay),hitX=box(xx,xy),up=[px0,hitA[3]+6,px0+pw,ptrMid-4],down=[px0,ptrMid+4,px0+pw,hitX[1]-4];
 if(up[3]-up[1]<TAP||down[3]-down[1]<TAP||hitA[0]<px0||hitX[3]>py0+ph)fail('the exposure panel\'s boxes');
 for(const b of [hitA,hitX,up,down])for(const v of b)W(v);
 for(const v of G.panel)W(v);W(blit.panel('ac',G.panel[2]));
 I(img3('apple-g-base-n'));I(img3('apple-g-base-f'));I(img3('apple-g-handle',0,0,true));I(img3('apple-g-plus',0,0,true));
 const plusP=place3('apple-g-plus'),plusBox=[plusP.x!,plusP.y!,plusP.x!+plusP.w,plusP.y!+plusP.h];
 if(plusP.x!+(plusP.w>>1)!==G.plus[0]||plusP.y!+(plusP.h>>1)!==G.plus[1])fail('the + button is not at its centre');
 const hw=Math.floor(Math.min(...G.centersX.slice(1).map((x,i)=>x-G.centersX[i]))/2),hh=Math.floor(Math.min(...G.centersY.slice(1).map((y,i)=>y-G.centersY[i]))/2);
 for(const v of plusBox)W(v);W(hw);W(hh);
 W(fontsAt);
 if(head.length!==R2_CELLS)fail(`internal: struct r2's cells at ${head.length}, not ${R2_CELLS} (aptouch.c)`);
 let stateAt=statesAt;const counts:number[]=[],stateOf:number[]=[];
 CELLS.forEach((c,i)=>{
  W(G.centersX[i%4]);W(G.centersY[Math.floor(i/4)]);W(c.gates);W(i);
  I(img3('apple-g-lab-'+c.label));W(stateAt);W(states[i].length);
  stateOf.push(stateAt);stateAt+=156*states[i].length;counts.push(states[i].length);
 });
 mstates.forEach(m=>{stateOf.push(stateAt);stateAt+=156*m.length;});
 // the exposure panel's AUTO (set automatically, no value shown): the word atlas, on the value's baseline column and centre
 const wstyle=blit.vstyles['apple-font-v-word'];if(wstyle===undefined)fail('no vertical style apple-font-v-word');
 const W2=APPLE2_VFONTS['apple-font-v-word']??fail('no vertical font apple-font-v-word');
 for(const ch of 'AUTO')if(!W2.glyphs.some(g=>g.cp===ch.charCodeAt(0)&&g.h>0))fail('apple-font-v-word has no '+ch);
 W(wstyle);W(stringsAt+string('AUTO'));
 // the movie items (the theme's images of the camera's icons 476, 395 / 70, 422 / 421 / 420), centred
 // on the column's x and on the slot's centre + dy: blended
 const centred=(n:string,dy:number):Img=>{const a=asset(n);return {id:a.id,did:0,x:-(a.width>>1),y:dy-(a.height>>1),op:256,dop:0,write:0};};
 I(centred('apple-ic-476',0));
 I(centred('apple-ic-395',MOVIE_VALUE_DY));I(centred('apple-ic-70',MOVIE_VALUE_DY));
 for(const n of ['apple-ic-422','apple-ic-421','apple-ic-420'])I(centred(n,MOVIE_LABEL_DY));
 // the level line (struct level; aptouch.c draw_level): its images (live_draw_asset's records {id, w, h}), the geometry
 // (APPLE_LEVEL), each half degree's piece (r rows over p columns) and where the focal length's
 // circle starts on that line; then the focal lengths' step
 const LV=APPLE_LEVEL,CI=LV.circle;
 const arec=(n:string)=>{const a=asset(n);W(a.id);W(a.width);W(a.height);return a;};
 const lStub=arec('apple-level-stub'),lLine=arec('apple-level-line-on'),tStub=arec('apple-level-tstub'),tLine=arec('apple-level-tline-on');
 if(lStub.height!==1||lLine.height!==1||lLine.width!==LV.line[1]-LV.line[0]||tStub.width!==1||tStub.height!==lStub.width||tLine.width!==1||tLine.height!==lLine.width)fail('the level\'s stub / line images');
 if(LV.stub[0]+lStub.width>LV.seg[0]||LV.seg[1]>LV.stub[1]||LV.stub[1]+lStub.width!==LV.line[1]||LV.stub[0]!==LV.line[0]||LV.pivot-LV.seg[0]!==LV.seg[1]-LV.pivot||LV.pivot-LV.line[0]!==LV.line[1]-LV.pivot)fail('the level\'s geometry');
 if(CI.cy!==LV.row+0.5)fail('the focal length\'s circle is not on the level line');
 const cutL=Math.min(LV.line[1],Math.floor(CI.cx-CI.r)),cutR=Math.min(LV.line[1],Math.ceil(CI.cx+CI.r));
 for(const v of [LV.stub[0],LV.stub[1],LV.seg[0],LV.seg[1],LV.line[0],LV.line[1],cutL,cutR,LV.row,LV.pivot,LV.t[0],LV.t[1]])W(v);
 // the line through (pivot, row + 0.5) at slope r / p meets the circle (x - cx)^2 + (y - cy)^2 = r^2 first at x
 // (a line that misses the circle, or a circle past the line's end: no cut, the line's end)
 const cut=(p:number,r:number)=>{const k=r/p,A=1+k*k,B=-2*(CI.cx+LV.pivot*k*k),C=CI.cx*CI.cx+k*k*LV.pivot*LV.pivot-CI.r*CI.r,D=B*B-4*A*C;return D<0?LV.line[1]:Math.min(LV.line[1],Math.floor((-B-Math.sqrt(D))/(2*A)));};
 for(const k of ['d','u'])for(let h=2;h<=16;h++){
  const a=arec(`apple-level-${k}${h}`),t=arec(`apple-level-t${k}${h}`),p=a.width,r=a.height-1;
  const rr=Math.max(1,Math.floor(h/4+0.5)),pp=Math.round(rr/Math.tan(h/2*Math.PI/180));
  if(p!==pp||r!==rr||t.width!==a.height||t.height!==a.width)fail(`apple-level-${k}${h}: ${p} x ${r + 1}, not the half degree's ${pp} x ${rr + 1}`);
  W(p);W(r);W(cut(p,r));
 }
 W(APPLE_FOCAL.step);W(0);
 // the focus and flash pages (struct strip: the camera's values from the bottom up, their names and row images, the
 // white balance page's radio / dot), then the ISO panel's and the column's ISO item's data
 const WB=APPLE2_GEOMETRY.wb,STRIP_MAX=12;
 const sImg=(n:string)=>img3(n);
 const vwords=(font:string,t:string)=>{const F=APPLE2_VFONTS[font]??fail('no vertical font '+font);for(const ch of t)if(!F.glyphs.some(g=>g.cp===ch.charCodeAt(0)))fail(`${font} has no ${JSON.stringify(ch)}`);return stringsAt+string(t);};
 // the focus modes: the setting's value (focus getter + 0xDC), the camera's icon for it (switch at 1.21 0x533B63A4), the
 // official English names (the two face-detection icons 38 / 355 have none we can vouch for: no name)
 const FOCUS_ITEMS:[number,string[],string][]=[[0,['frame','a'],'AUTO AREA'],[14,['frame','grid9'],''],[15,['frame','rect'],'ZONE'],
  [1,['frame','cross'],'SELECT'],[4,['frame','dot'],'PINPOINT'],[5,['frame','grid4'],'TRACKING'],[6,['frame','c'],'CONTINUOUS'],[7,['frame','ring'],''],
  [9,['mf'],'MF'],[10,['snap'],'SNAP'],[11,['inf'],'INFINITY']];
 const FLASH_ITEMS:[number,string[],string][]=[[0,['on'],'FLASH ON'],[2,['slow'],'SLOW SYNC']];
 const strip=(title:string,items:[number,string[],string][],name:(k:string)=>string)=>{
  if(items.length>STRIP_MAX)fail('a strip of more than '+STRIP_MAX);
  W(items.length);W(vwords('apple-font-v-name',title));
  for(let i=0;i<STRIP_MAX;i++){const it=items[i];
   if(!it){W(0);W(0);I(NONE);I(NONE);continue;}
   W(it[0]);W(it[2]?vwords('apple-font-v-word',it[2]):0);I(sImg(name(it[1][0])));I(it[1][1]?sImg(name(it[1][1])):NONE);}
 };
 strip('FOCUS',FOCUS_ITEMS,k=>k==='mf'||k==='snap'||k==='inf'?`apple-s-w-${k}-w`:`apple-s-focus-${k}-w`);
 strip('FLASH',FLASH_ITEMS,k=>`apple-s-flash-${k}-w`);
 I(img2('apple-w-radio',0,0));I(img2('apple-w-dot',0,0));
 const S_MID=240,S_PITCH=57;
 W(WB.iconX);W(WB.radioX);W(S_MID);W(S_PITCH);W(WB.wordBaseX);W(WB.wordCenterY);W(557);W(S_MID);
 const tstyle=blit.vstyles['apple-font-v-name'];if(tstyle===undefined)fail('no vertical style apple-font-v-name');
 W(wstyle);W(tstyle);W(184);W(vwords('apple-font-v-name','ISO'));
 const xBox=box(xx,xy),rowsTop=E.panel[1]+14,rowsBottom=xBox[1]-6;
 for(const v of [E.panel[0],rowsTop,E.panel[2],rowsBottom-rowsTop])W(v);
 I(img3('apple-l-iso-w'));I(img3('apple-l-iso-y'));
 // a third of a stop apart, 100 .. 204800 (the camera's own steps; the setter takes the number as a float)
 const ISO=[100,125,160,200,250,320,400,500,640,800,1000,1250,1600,2000,2500,3200,4000,5000,6400,8000,10000,12800,16000,20000,25600,32000,40000,51200,64000,80000,102400,128000,160000,204800];
 if(ISO.length>36)fail('ISO steps');W(ISO.length);for(let i=0;i<36;i++)W(ISO[i]??0);
 // the movie grid (struct r2 mcell[8]): the stills grid's columns, MOVIE_ROWS; its own cells' states after the stills grid's
 if(head.length!==4512)fail(`internal: struct r2's movie grid at ${head.length}, not 4512 (aptouch.c)`);
 MCELLS.forEach((c,i)=>{
  const k=c.kind<12?c.kind:CELLS.length+c.kind-12,n=c.kind<12?states[c.kind].length:mstates[c.kind-12].length;
  W(G.centersX[i%4]);W(MOVIE_ROWS[Math.floor(i/4)]);W(c.gates);W(c.kind);
  I(img3('apple-g-lab-'+c.label));W(stateOf[k]);W(n);
 });
 // the quality and movie SR pages (struct r2 mstrip: values as cell_key's), as the focus / flash pages
 strip('QUALITY',[[0,['hd60'],'FHD 60P'],[1,['hd30'],'FHD 30P'],[2,['hd24'],'FHD 24P'],
  ...(with3k?[[9,['3k30'],'3K 30P'],[10,['3k24'],'3K 24P']] as [number,string[],string][]:[]),
  ...(with4k?[[5,['4k30'],'4K 30P'],[6,['4k24'],'4K 24P']] as [number,string[],string][]:[])],k=>`apple-s-w-${k}-w`);
 // (without Electronic, as moviesr.ts's list with the movie AF: Off and Sensor Shift)
 strip('MOVIE SR',[[0,['off'],'OFF'],[1,['on'],'SENSOR SHIFT'],...(opts.movie?.srElectronic===false?[]:[[2,['e'],'ELECTRONIC']] as [number,string[],string][])],k=>`apple-s-msr-${k}-w`);
 // the photo / video switch the module draws so its knob slides (struct r2 sl_*): the track at the static
 // switch's place (apple-live.ts APPLE_RIGHT.slider), the knob (photo; video SLIDER_STEP lower), the yellow words
 {const tr=img3('apple-r-sl-track',0,0,true),kn=img3('apple-r-sl-knob',0,0,true);
  if(tr.x!==APPLE_RIGHT.slider[0]||tr.y!==APPLE_RIGHT.slider[1])fail('apple-r-sl-track is not at APPLE_RIGHT.slider');
  if(kn.y+SLIDER_STEP+place3('apple-r-sl-knob').h>tr.y+place3('apple-r-sl-track').h)fail('the slider\'s knob leaves its track');
  I(tr);I(kn);I(img3('apple-r-sl-on-photo',0,0,true));I(img3('apple-r-sl-on-video',0,0,true));W(SLIDER_STEP);}
 // the HDF cell's label on a GR IV with an ND filter (struct r2 nd_label)
 I(img3('apple-g-lab-nd'));
 // the column's 3K (struct r2 res3k)
 if(with3k)I(centred('apple-ic-3k',MOVIE_VALUE_DY));
 if(head.length!==R2_BYTES)fail(`internal: struct r2 is ${head.length} bytes, not ${R2_BYTES} (aptouch.c)`);
 for(const s of [...states,...mstates])for(const x of s){
  W(x.key,tail);W(x.any?1:0,tail);W(x.parts.length,tail);
  for(let j=0;j<3;j++){const q=x.parts[j];
   if(!q){for(let k=0;k<12;k++)W(0,tail);continue;}
   W(q.kind,tail);I(q.im,tail);W(q.font,tail);W(q.dfont,tail);W(q.kind===2&&q.str!==null?stringsAt+string(q.str):0,tail);W(q.tx,tail);W(q.ty,tail);}
 }
 if(R2_BYTES+tail.length!==fontsAt)fail('internal: grid states');
 let glyphAt=glyphsAt;
 for(const f of HFONTS){const H=APPLE3_HFONTS[f];W(asset(f).id,tail);W(H.height,tail);W(H.top,tail);W(H.glyphs.length,tail);W(glyphAt,tail);glyphAt+=8*H.glyphs.length;
  if(asset(f).width!==H.width||asset(f).height!==H.height)fail(`${f}: registered ${asset(f).width}x${asset(f).height}, the font ${H.width}x${H.height}`);}
 for(const f of HFONTS)for(const g of APPLE3_HFONTS[f].glyphs){
  if(g.cp>0xffff||g.x+g.w>APPLE3_HFONTS[f].width||g.w>255||g.adv>255||g.ox<-128||g.ox>127)fail(`${f}: glyph ${g.cp}`);
  H16(g.cp,tail);H16(g.x,tail);tail.push(g.w,g.adv,g.ox&255,0);}
 if(R2_BYTES+tail.length!==stringsAt)fail('internal: fonts');
 tail.push(...stringBytes);align(tail,4);
 const bytes=Uint8Array.from([...head,...tail]);
 new DataView(bytes.buffer).setUint32(4,bytes.length,true);
 return {bytes,states:counts};
}

export function installAppleTouch(p:Patch,opts:AppleTouchOptions):AppleTouchReport{
 const live=UI_SKIN_LAST_LIVE_REPORT??fail('the theme\'s live view is not installed');
 const sym=(n:string)=>live.symbols[n]??fail('no symbol '+n);
 if(live.symbols.apple_prepare===undefined)fail('the iOS Style live view is not installed');
 const cvt=sym('live_controller_vtable');
 const ON_MESSAGE=adr(0x5318ffb8);
 expectWord(p,cvt+0x28,ON_MESSAGE);
 // apple-blit.ts (installed with the theme's assets) and apple-text.ts (with the live view) are read, not installed
 const blit=APPLE_BLIT_LAST??fail('apple-blit.ts is not installed');
 const bsym=(n:string)=>blit.symbols[n]??fail('apple-blit.ts has no '+n);
 const link=sym('apple_touch_link');
 for(let i=0;i<3;i++)if(p.word(link+4*i)!==0)fail('apple-live.ts\'s link words are not 0');
 // ---- the camera's functions, as the native code that does the same things calls them ----
 const bl=(at:number,target:number,what:string)=>{const w=p.word(at);if(w>>>24!==0xeb||branchTarget(at,w)!==target)fail('unexpected call at 0x'+at.toString(16)+' ('+what+')');};
 const words=(at:number,ws:number[],what:string)=>ws.forEach((w,i)=>{if(p.word(at+4*i)>>>0!==w>>>0)fail('unexpected word at 0x'+(at+4*i).toString(16)+' ('+what+')');});
 const N={app:adr(0x532406a4),settings:adr(0x53240c38),shooting:adr(0x53240ab8),ready:adr(0x53240f38),image:adr(0x532417e8),queue:adr(0x53240818),
  isMovie:adr(0x531be238),stillMovie:adr(0x5329b310),busy:[0x5326e6c0,0x5326e2d0,0x5326e2c8,0x5326e808,0x5326f3cc].map(adr),readyBusy:adr(0x533a2b28),
  imageBusy:adr(0x533eafc4),accepts:adr(0x5325e484),readyBusy2:adr(0x533a0e04),mode:adr(0x5329b440),shootBusy2:adr(0x53271c80),setCrop:adr(0x531bc4d8),
  readyState:adr(0x533a0dc8),post:adr(0x5325e2d8),shootSettings:adr(0x53750008),lens:adr(0x5377c484),ssMovie:adr(0x5377cab8),alloc:adr(0x539084bc),timerHolder:adr(0x53919d68),tick:adr(0x5391ca64),
  elapsed:adr(0x5391ca74),getTime:adr(0x53912578),fileHolder:adr(0x537cf950),
  // the exposure panel's and the grid's: the exposure program, the settings getters, the AE's ranges, the keys
  program:adr(0x5329b4c8),invalidate:adr(0x535acccc),screenId:adr(0x55088534),wbModel:adr(0x532415a8),wbValue:adr(0x533de4ac),setFormat:adr(0x532fd208),
  get:[0x5329ccc4,0x532a03d8,0x532a02e4,0x532a0454,0x532a03b8,0x532a049c,0x532a0390,0x5329b4e0].map(adr),getEv:adr(0x5329b2bc),getStep:adr(0x5329b2e8),
  range:[0x5377bcbc,0x5377bd10,0x5377bd64,0x5377bdb8,0x5377beb4,0x5377bf08].map(adr),clamp:[0x5325a8a0,0x5325a714,0x5325ac80].map(adr),wbRow:adr(0x531defe8),
  notify:adr(0x53272a80),fastCall:adr(0x53183c14),fastPath:adr(0x5325e67c),liveUpdate:adr(0x5318f5a8),
  // the palette lookup (index -> RGBA word; its first word may be uiskin/runtime.ts's branch to its hook)
  palette:adr(0x539262fc),
  // the focus mode's and the flash's getters / setters, the camera's focus list, the slow sync test, ISO's auto switch
  // and its value (a float: the ISO number) getter / setter
  focusGet:adr(0x532a02c4),focusSet:adr(0x532b4c90),focusList:adr(0x5324105c),flashGet:adr(0x5329b514),flashSet:adr(0x532b6ee0),
  slowOk:adr(0x533f1ae8),isoAutoSet:adr(0x532b6708),isoGet:adr(0x5329b4f0),isoSet:adr(0x532b6a28),
  // the frame rate's setter (settings, value: 0 60p, 1 30p, 2 24p; movie4k.ts FRAME_RATE_SET)
  frameSet:adr(0x53332cb0),
  // ShootingModel's StopLiveView / StartLiveView, as leaving the movie menu restarts the live view (4K <-> FHD from the grid)
  lvStop:adr(0x5326fe60),lvStart:adr(0x5326f62c),
  // the body, as the menu's ND and HDF items test it (App -> SpecModel -> the model number: 0 GR IV, 1 HDF, 2 Monochrome), and the
  // ND filter's getters (0 Auto, 1 On, 2 Off; the movie's 1 On, 2 Off)
  isNd:adr(0x531b1130),isHdf:adr(0x531b1154),ndGet:[0x532a033c,0x532a0484].map(adr)};
 for(const [f,tail,what] of [[N.isNd,[0xe16f0f10,0xe1a002a0],'the ND item\'s test (model 0)'],[N.isHdf,[0xe2400001,0xe16f0f10,0xe1a002a0],'the HDF item\'s test (model 1)']] as const){
  words(f,[0xe1a0c00d,0xe92dd800,0xe24cb004],what);bl(f+0xc,N.app,what+': App');bl(f+0x10,adr(0x53241b48),what+': SpecModel');bl(f+0x14,adr(0x533f1dbc),what+': the model number');
  words(f+0x18,[...tail,0xe89da800],what);
 }
 words(N.ndGet[0],[0xe5d00116,0xe12fff1e],'the ND filter\'s getter (+0x116)');words(N.ndGet[1],[0xe5d004d8,0xe12fff1e],'the movie ND filter\'s getter (+0x4D8)');
 words(N.frameSet,[0xe1a0c00d],'the frame rate\'s setter');
 words(N.lvStop,[0xe1a0c00d,0xe92dd8f0],'StopLiveView');words(N.lvStart,[0xe1a0c00d,0xe92dd8f0],'StartLiveView');
 // the prologue alone fits thousands of functions; also each one's own body (1.20 and 1.21 the same): both read the
 // request in flight (+0xA), and record their target at +9 (Stop 1, Start 2) when one is
 words(N.lvStop+0x18,[0xe5d0600a],'StopLiveView (ldrb r6,[r0,#0xa])');words(N.lvStop+0x34,[0xe3a03001,0xe5c43009],'StopLiveView (target 1 at +9)');
 words(N.lvStart+0x18,[0xe5d0200a],'StartLiveView (ldrb r2,[r0,#0xa])');words(N.lvStart+0x38,[0xe3a03002,0xe5c43009],'StartLiveView (target 2 at +9)');
 words(N.focusGet,[0xe5d000dc,0xe12fff1e],'the focus mode\'s getter (+0xDC)');
 words(N.flashGet,[0xe5d00c50,0xe12fff1e],'the flash mode\'s getter (+0xC50)');
 words(N.isoGet,[0xe2800d31,0xed900a01,0xe12fff1e],'the ISO value\'s getter (+0xC44, a float)');
 words(N.focusList,[0xe1a0c00d,0xe92dd818],'the focus list\'s getter');words(N.slowOk,[0xe1a0c00d,0xe92dd810],'the slow sync test');
 for(const[f,n]of [[N.focusSet,'focus'],[N.flashSet,'flash'],[N.isoAutoSet,'ISO auto'],[N.isoSet,'ISO value']] as [number,string][])
  words(f,[0xe1a0c00d,0xe3a03000,0xe92dd870],'the '+n+' setter');
 // the ADJ lambda: App, settings, ShootingModel, its five tests, CaptureReady's and CaptureImage's tests, the queue's test, event 0x8E
 const adj=adr(0x53393a78);
 bl(adj+0x24,N.app,'ADJ lambda: App');bl(adj+0x2c,N.settings,'ADJ lambda: settings');bl(adj+0x38,N.shooting,'ADJ lambda: ShootingModel');
 bl(adj+0x40,N.busy[0],'ADJ lambda: test 1');bl(adj+0x128,N.busy[1],'ADJ lambda: test 2');bl(adj+0x138,N.busy[2],'ADJ lambda: test 3');bl(adj+0x148,N.busy[3],'ADJ lambda: test 4');
 bl(adj+0x158,N.ready,'ADJ lambda: CaptureReadyModel');bl(adj+0x15c,N.readyBusy,'ADJ lambda: its test');bl(adj+0x16c,N.image,'ADJ lambda: CaptureImageModel');bl(adj+0x170,N.imageBusy,'ADJ lambda: its test');
 bl(adj+0x180,N.busy[4],'ADJ lambda: test 5');bl(adj+0x190,N.queue,'ADJ lambda: the event queue');words(adj+0x194,[0xe3a01402],'ADJ lambda: mov r1,#0x2000000');bl(adj+0x198,N.accepts,'ADJ lambda: the queue\'s test');
 words(adj+0x1b4,[0xe3a0108e],'ADJ lambda: event 0x8E');
 // the macro lambda: settings' mode, the same tests, CaptureReady's second test, mode 0xA, ShootingModel's test, mode 9, event 0x73
 const mac=adr(0x53393c60);
 bl(mac+0x28,N.app,'macro lambda: App');bl(mac+0x30,N.settings,'macro lambda: settings');bl(mac+0x38,N.mode,'macro lambda: mode');bl(mac+0x44,N.shooting,'macro lambda: ShootingModel');bl(mac+0x50,N.ready,'macro lambda: CaptureReadyModel');
 [[0x88,N.busy[0]],[0x98,N.busy[1]],[0xa8,N.busy[2]],[0xb8,N.readyBusy],[0xc8,N.busy[3]],[0xd8,N.busy[4]],[0xe8,N.readyBusy2],[0x104,N.shootBusy2]].forEach(([o,t])=>bl(mac+o,t,'macro lambda: test at +0x'+o.toString(16)));
 words(mac+0xf8,[0xe353000a],'macro lambda: mode 0xA');words(mac+0x114,[0xe3530009],'macro lambda: mode 9');words(mac+0x124,[0xe3a01073],'macro lambda: event 0x73');
 bl(mac+0x410,N.readyState,'macro lambda: CaptureReadyModel state');words(mac+0x414,[0xe3500002],'macro lambda: state 2');words(mac+0x46c,[0xe3a01050],'macro lambda: event 0x50');
 const sm=adr(0x53387f20);
 // the Still / Movie lambda: App, ShootingModel, its five tests, CaptureReady's test, the lens test, event 0x72
 const stm=adr(0x53396174);
 bl(stm+0x24,N.app,'Still / Movie lambda: App');bl(stm+0x2c,N.shooting,'Still / Movie lambda: ShootingModel');bl(stm+0x34,N.busy[0],'Still / Movie lambda: test 1');
 bl(stm+0x5c,N.busy[1],'Still / Movie lambda: test 2');bl(stm+0x6c,N.busy[2],'Still / Movie lambda: test 3');bl(stm+0x7c,N.busy[3],'Still / Movie lambda: test 4');bl(stm+0x8c,N.busy[4],'Still / Movie lambda: test 5');
 bl(stm+0x9c,N.ready,'Still / Movie lambda: CaptureReadyModel');bl(stm+0xa0,N.readyBusy,'Still / Movie lambda: its test');bl(stm+0xac,N.shootSettings,'Still / Movie lambda: shooting settings');
 words(stm+0xb0,[0xe5900004],'Still / Movie lambda: + 4');bl(stm+0xb4,N.lens,'Still / Movie lambda: the lens test');words(stm+0xb8,[0xe3500002],'Still / Movie lambda: != 2');words(stm+0xd0,[0xe3a01072],'Still / Movie lambda: event 0x72');
 // the Still / Movie menu handler: App, the queue, PostAppEvent(queue, 0x72, 0, 0), when the value differs from 0x5377CAB8's
 bl(sm+0x20,N.shootSettings,'Still / Movie handler: shooting settings');bl(sm+0x2c,N.ssMovie,'Still / Movie handler: the current mode');
 bl(sm+0x38,N.app,'Still / Movie handler: App');bl(sm+0x3c,N.queue,'Still / Movie handler: the queue');words(sm+0x40,[0xe3a02000,0xe3a01072,0xe1a03002],'Still / Movie handler: event 0x72');bl(sm+0x4c,N.post,'Still / Movie handler: PostAppEvent');
 // the crop item's setter: App, settings, the crop table [r1], the crop setter
 bl(N.setCrop+0x10,N.app,'crop setter: App');bl(N.setCrop+0x14,N.settings,'crop setter: settings');words(N.setCrop+0x18,[movWord(3,lo(adr(0x53de5450))),movWord(3,hi(adr(0x53de5450)),true),0xe0833104,0xed930a00],'crop setter: the crop table');
 words(N.stillMovie,[0xe5d00b76,0xe12fff1e],'GetCommonStillMovie');words(N.mode,[0xe5d00c1d,0xe12fff1e],'the macro lambda\'s settings mode');
 // the timer (the panels' and grid's animations) and the clock (the probe's records): their natives, checked word for word
 words(N.tick,[0xe5900004,0xe5903000,0xe5933064,0xe12fff13],'the timer\'s tick');words(N.elapsed,[0xe1510002],'the timer\'s elapsed time');
 words(N.getTime,[0xe5d03014,0xe3530000,0x15902010,0x15d03016,0x0590200c,0x05d03015,0xeaffffca],'the clock\'s get-time (as datestamp.ts: the timer holder + 4)');
 // the settings getters (one load and a return each), the exposure compensation's and the dial step's offsets (their
 // getters' loads), the exposure program, the format's setter, the white balance in use (the WB list's row test calls App,
 // WbModel, its value), the AE's ranges (the dial's clamps call them with the AE object: shooting settings + 4)
 const G_WORDS=[[0xe5d00fe3],[0xe5d0049e],[0xe59000ec],[0xe59004c0],[0xe5d0049a],[0xe5d00770],[0xe5d0047a],[0xe5d00c3f]];
 N.get.forEach((g,i)=>words(g,[...G_WORDS[i],0xe12fff1e],'settings getter '+i));
 words(N.program,[0xe5d00c3c,0xe12fff1e],'the exposure program\'s getter (+0xC3C)');
 // the palette lookup: movw r3 / movt r3 (the table), ldr r0,[r3,r0,lsl #2], bx lr; its first word the theme's hook (b)
 {const w0=p.word(N.palette);if((w0&0x0ff00000)!==0x03000000&&(w0>>>24)!==0xea)fail('the palette lookup\'s first word');
  if((p.word(N.palette+4)&0x0ff0f000)!==0x03403000)fail('the palette lookup\'s movt r3');words(N.palette+8,[0xe7930100,0xe12fff1e],'the palette lookup');}
 // the 4K latch (movie4k.ts): a byte of the sbrk arena, or 0 (no 4K in the build)
 if(opts.latch&&(opts.latch<0x55839040||opts.latch>=0x55839080))fail('the 4K latch is not in the sbrk arena');
 words(N.getEv,[0xe2800eb6,0xed900a01,0xe12fff1e],'the exposure compensation\'s getter (+0xB64)');
 words(N.getStep,[0xe2800eb6,0xed900a03,0xe12fff1e],'the dial step\'s getter (+0xB6C)');
 words(N.setFormat,[0xe1a0c00d,0xe3a03000,0xe92dd870],'the file format\'s setter');
 words(N.wbValue,[0xe5d00000,0xe12fff1e],'WbModel: the white balance in use');
 words(N.wbRow,[0xe1a0c00d,0xe92dd8f0,0xe24cb004,0xe24dd008,0xe1a07001,0xe1a05000],'the WB list\'s row test');
 bl(N.wbRow+0x18,N.app,'the WB row test: App');bl(N.wbRow+0x1c,N.wbModel,'the WB row test: WbModel');bl(N.wbRow+0x20,N.wbValue,'the WB row test: its value');
 N.clamp.forEach((c,i)=>{bl(c+0x14,N.shootSettings,'clamp '+i+': shooting settings');words(c+0x18,[0xe5904004,0xe1a00004],'clamp '+i+': its AE object');
  bl(c+0x20,N.range[2*i],'clamp '+i+': the minimum');words(c+0x24,[0xeeb08a40,0xe1a00004],'clamp '+i+': s16, the AE object');bl(c+0x2c,N.range[2*i+1],'clamp '+i+': the maximum');});
 // the timer holder: the platform object's getter (a function-local static): + 4 the clock, + 0xC the timer
 {const th=[0,4,8,12,0x10,0x14,0x18,0x1c,0x20,0x24,0x28].map(o=>p.word(N.timerHolder+o)>>>0),m=(w:number,v:number)=>((w&0xfff0f000)>>>0)===v;
  if(th[0]!==0xe1a0c00d||th[1]!==0xe92dd830||!m(th[2],0xe3005000)||!m(th[3],0xe3405000)||th[4]!==0xe24cb004||th[5]!==0xe5953000||th[6]!==0xe2134001
   ||th[7]!==0x0a000002||!m(th[8],0xe3000000)||!m(th[9],0xe3400000)||th[10]!==0xe89da830)fail('the timer holder is not the platform object\'s getter as expected');}
 // ---- the hit boxes: 80 x 80 about each control's centre where there is room; the focal lengths 80 wide and 44 high
 // (their centres' spacing, so no gap between them), as drawn with 35 selected (aptouch.c in_focal moves the three with the
 // selection, 44 a place); photo / video 80 wide, each its half of the slider (100 high) ----
 const size=(n:string)=>{const a=sym('asset_'+n);return[p.word(a+4),p.word(a+8)];};
 const [cw,ch]=size('apple-crop-28'),[mw,mh]=size('apple-more'),[sw,sh]=size('apple-slider-photo');
 const modeAsset=UI_SKIN_LAST_ASSETS['apple-l-mode']??fail('apple-l-mode is not registered'),[qw,qh]=[modeAsset.width,modeAsset.height];
 if(APPLE3_PLACE['apple-l-mode'].x!==APPLE_RIGHT.mode[0]||APPLE3_PLACE['apple-l-mode'].y!==APPLE_RIGHT.mode[1])fail('the mode button\'s place');
 const R=APPLE_RIGHT,F=APPLE_FOCAL,FS=F.step;
 if(ch!==2*FS+cw||F.x+(cw>>1)!==Math.floor(APPLE_LEVEL.circle.cx)||F.y0+FS*2+(cw>>1)!==APPLE_LEVEL.row)fail('the focal lengths\' images are not 48 x 136 with the selected circle on the level line');
 const fx=F.x+(cw>>1),fy=APPLE_LEVEL.row;   // 35 selected: 50 / 35 / 28 at fy - FS, fy, fy + FS
 const around=(cx:number,cy:number)=>[cx-BIG/2,cy-BIG/2,cx+BIG/2,cy+BIG/2];
 const focal=(c:number)=>[fx-BIG/2,c-(FS>>1),fx+BIG/2,c+(FS>>1)];
 const boxes:[string,number[]][]=[
  ['28',focal(fy+FS)],['35',focal(fy)],['50',focal(fy-FS)],
  ['more',around(R.more[0]+(mw>>1),R.more[1]+(mh>>1))],
  ['photo',[R.slider[0]+(sw>>1)-BIG/2,R.slider[1],R.slider[0]+(sw>>1)+BIG/2,R.slider[1]+(sh>>1)]],
  ['video',[R.slider[0]+(sw>>1)-BIG/2,R.slider[1]+(sh>>1),R.slider[0]+(sw>>1)+BIG/2,R.slider[1]+sh]],
  ['mode',around(R.mode[0]+(qw>>1),R.mode[1]+(qh>>1))],
 ];
 // every selection's focal boxes (moved -FS, 0, +FS) with the fixed ones: on the screen, none overlapping, the three touching
 for(const dy of [-FS,0,FS]){
  const all=boxes.map(([n,b],i)=>[n,i<3?[b[0],b[1]+dy,b[2],b[3]+dy]:b] as [string,number[]]);
  for(const[n,b]of all)if(b[2]-b[0]<BIG||b[3]-b[1]<(all.findIndex(e=>e[0]===n)<3?FS:BIG)||b[0]<0||b[1]<0||b[2]>720||b[3]>480)fail('box '+n+' smaller than its size or off the screen');
  for(let i=0;i<all.length;i++)for(let j=i+1;j<all.length;j++){const a=all[i][1],b=all[j][1];if(a[0]<b[2]&&b[0]<a[2]&&a[1]<b[3]&&b[1]<a[3])fail('boxes '+all[i][0]+' and '+all[j][0]+' overlap');}
  if(all[0][1][1]!==all[1][1][3]||all[1][1][1]!==all[2][1][3])fail('the focal lengths\' boxes leave a gap');
 }
 if(TAP>FS)fail('the focal lengths\' boxes lower than a tap');
 // ---- RAM: before the camera's heap, after every other addition's ----
 // apple-blit.ts's diagnostics first (it asks the addition that moves the heap last to place them), then the touch's words
 const blitDiag=placeAppleBlitDiag(p);
 // the MENU flag (stockmenu.ts): RAM, as these words
 placeStockMenuFlag(p,[(UI_SKIN_LAST_STOCK_MENU_REPORT??fail('no stock menu report')).symbols,(UI_SKIN_LAST_RUNTIME_REPORT??fail('no runtime report')).symbols]);
 const heapStart=adr(0x53ad3684),zeroFillEnd=adr(0x53000460);
 const hw=p.word(heapStart);
 if(p.word(heapStart+4)!==movWord(3,0x5583,true)||(hw>>>12&15)!==3)fail('the heap start is not a movw / movt r3');
 const heap=((movwOf(hw)??fail('heap start: not a movw'))|(0x5583<<16))>>>0;
 if(heap<adr(0x55839080)||heap&0x3f)fail('the heap does not start where it was expected');
 if(p.word(zeroFillEnd)!==heap)fail('the start-up zero fill does not reach the heap');
 const ram=heap,after=heap+APPLE_TOUCH_RAM_BYTES;
 if(after>0x5583ff00)fail('no room before the heap'); // keeps the last 0x100 bytes below 0x55840000 free
 p.setWord(heapStart,movWord(3,lo(after)),'iOS Style touch: the heap starts later, the touch\'s words before it');
 p.setWord(zeroFillEnd,after,'iOS Style touch: the start-up zero fill also clears the touch\'s words');
 // liveview.ts's live_level_eligible_all asks "on the LCD layouts?" through this word: aptouch.c R_LV_LCD (word 35 of
 // the touch's RAM), which apple-live.ts's root draw sets
 const levelLcdPtr=sym('apple_level_lcd_ptr');
 if(p.word(levelLcdPtr)!==0)fail('apple_level_lcd_ptr placed twice');
 p.setWord(levelLcdPtr,ram+35*4,'iOS Style level: the address of the "on the LCD layouts" word (the touch\'s RAM)');
 // ---- the module and its context (struct ctx in aptouch.c) ----
 const with3k=!!opts.movie?.res3k;
 const module=Uint8Array.from(atob(with3k?APTOUCH_3K_CODE:APTOUCH_CODE),c=>c.charCodeAt(0));
 if(module.length!==(with3k?APTOUCH_3K_CODE_LENGTH:APTOUCH_CODE_LENGTH))fail('embedded module length');
 // the drawing data, and the hard-float shim the module calls the AE's range getters through (fn(arg) -> s0's bits)
 if(APPLE_LIVE_COLUMN.word!==16||APPLE_LIVE_COLUMN.max!==14||APPLE_LIVE_READING.aperture!==100||APPLE_LIVE_READING.shutter!==101||APPLE_LIVE_READING.iso!==104)fail('apple-live.ts\'s column table is not aptouch.c\'s');
 const drawing=appleTouchDrawing(UI_SKIN_LAST_ASSETS,blit,opts),r2=p.append(drawing.bytes,16);
 const fcall=p.append(u32le([0xe92d4010,0xe1a0c000,0xe1a00001,0xe12fff3c,0xee100a10,0xe8bd8010]),16);
 // fn(arg, s0 = bits): the ISO value's setter takes its float in s0
 const fset=p.append(u32le([0xe92d4010,0xe1a0c000,0xe1a00001,0xee002a10,0xe12fff3c,0xe8bd8010]),16);
 const hn=opts.hn;
 // the Image Control panel's CUSTOMIZE opens the camera's own Customize page (its button's own handler: apple-panels.ts leaves
 // the "wanted" word 0), not the module's: the module gets no Customize data (0)
 const cust=0;
 {const [px,py,pw,ph]=APPLE3_LAYOUT.exposure.panel;if(583<px||583+128>px+pw||14<py||14+452>py+ph)fail('the Customize column is not inside the panel');}
 if(hn&&(!hn.listSet||!hn.switchByte))fail('handheld night\'s list setter / switch byte');
 const ctxWords=[APPLE_TOUCH_MAGIC,ram,APPLE_TOUCH_PROBE?1:0,sym('apple_rec_vtable'),sym('apple_rec_off_vtable'),
  N.app,N.settings,N.shooting,N.ready,N.image,N.queue,N.isMovie,N.stillMovie,sym('apple_crop_index'),sym('apple_macro_on'),...N.busy,
  N.readyBusy,N.imageBusy,N.accepts,N.readyBusy2,N.mode,N.shootBusy2,N.readyState,N.setCrop,N.post,N.shootSettings,N.lens,N.ssMovie,
  N.alloc,N.timerHolder,N.tick,N.elapsed,N.getTime,N.fileHolder,...boxes.flatMap(([,b])=>b),
  r2,bsym('apple_blend'),bsym('apple_write'),bsym('apple_fill'),bsym('apple_panel'),bsym('apple_vtext_draw'),sym('apple_text_draw'),sym('apple_text_measure'),fcall,
  ...N.range,N.program,N.invalidate,N.screenId,N.wbModel,N.wbValue,hn?hn.listSet:0,hn?hn.switchByte:0,N.setFormat,...N.get,0xb64,0xb6c,
  N.palette,opts.latch,
  // apple-blit.ts's diagnostics (copied into the probe's file; 0 when the build has none)
  blitDiag,APPLE_BLIT_DIAG.length,
  // the camera's bitmap request (the level line)
  sym('live_draw_asset'),
  // the focus and flash pages, the ISO panel
  N.focusGet,N.focusSet,N.focusList,N.flashGet,N.flashSet,N.slowOk,N.isoAutoSet,N.isoGet,N.isoSet,fset,
  // the filter Customize page's data: 0, none (the panel's CUSTOMIZE opens the camera's own page)
  cust,
  // the movie grid's quality and movie SR (movie4k.ts's Resolution set, moviesr.ts's set / current: 0 none), the frame rate's setter
  opts.movie?.resSet??0,opts.movie?.srSet??0,opts.movie?.srCurrent??0,N.frameSet,
  // the live view's restart (StopLiveView, StartLiveView; 0 when the build has no 4K latch)
  opts.latch?N.lvStop:0,opts.latch?N.lvStart:0,
  // the body: the ND / HDF cell
  N.isNd,N.isHdf,...N.ndGet];
 if(ctxWords.length!==125)fail('internal: context words (struct ctx in aptouch.c)');
 const ctx=p.append(u32le(ctxWords),16),code=p.append(module,16);
 const loadCtx=`movw r0,#${lo(ctx)}; movt r0,#${hi(ctx)}`;
 const symbols:Record<string,number>={apple_touch_ctx:ctx,apple_touch_code:code,apple_touch_ram:ram,apple_touch_r2:r2,apple_touch_fcall:fcall};
 const hooks:AppleTouchReport['hooks']=[];
 const emit=(name:string,src:(at:number)=>string)=>{const at=p.append(a=>assembleWords(src(a),a),16);symbols[name]=at;return at;};
 // OnMessage: 0x31 to the module first
 const touch=emit('apple_touch',()=>`
  ldrh ip,[r1]; cmp ip,#0x31; bne native
  push {r0,r1,r4,lr}
  mov r2,r0; mov r3,r1; ${loadCtx}; mov r1,#0; bl #${code}
  mov r4,r0; pop {r0,r1}; cmp r4,#0; pop {r4,lr}
  movne r0,#1; bxne lr
  native: b #${ON_MESSAGE}
 `);
 p.setWord(cvt+0x28,touch,'iOS Style touch: the theme\'s LiveViewController vtable +0x28 (OnMessage): 0x31 to the module first');
 hooks.push({site:cvt+0x28,target:touch,expected:ON_MESSAGE,reason:'theme LiveViewController vtable slot +0x28 (OnMessage)'});
 // apple-live.ts's layout and root draw call the module through these (which 5, 6, 7)
 p.setWord(link,ctx,'iOS Style touch: apple-live.ts\'s link to the module (its context)');
 p.setWord(link+4,code,'iOS Style touch: apple-live.ts\'s link to the module (its entry)');
 p.setWord(link+8,ram,'iOS Style touch: apple-live.ts\'s link to the module (its RAM: the left column\'s slots)');
 // the per-loop update (UI task): whatever the slot holds first, then the module (which 10)
 const appended=(x:number)=>x>=0x54400000&&x<0x55000000;
 const update=p.word(cvt+0x2c)>>>0;
 if(update!==N.liveUpdate&&!appended(update))fail('slot +0x2C of the theme\'s controller vtable is neither the camera\'s update nor an addition\'s wrapper');
 const tick=emit('apple_touch_tick',()=>`
  push {r4,lr}; mov r4,r0
  bl #${update}
  push {r0,r1}
  mov r2,r4; mov r3,#0; ${loadCtx}; mov r1,#10; bl #${code}
  pop {r0,r1}
  pop {r4,pc}
 `);
 p.setWord(cvt+0x2c,tick,'iOS Style touch: the theme\'s LiveViewController vtable +0x2C (per-loop update): the update it held, then the module');
 hooks.push({site:cvt+0x2c,target:tick,expected:update,reason:'theme LiveViewController vtable slot +0x2C (per-loop update): its previous word called first'});
 // SwitchModel::Notify(model, switch, event): the module first (which 8); 1 = used up: return
 const notifyWord=p.word(N.notify)>>>0;
 expectWord(p,N.notify+4,0xe1a0c00d);
 const notifyNext=notifyWord===0xe5903760?`ldr r3,[r0,#0x760]; b #${N.notify+4}`:
  (notifyWord>>>24===0xea&&appended(branchTarget(N.notify,notifyWord)))?`b #${branchTarget(N.notify,notifyWord)}`:fail('SwitchModel::Notify\'s first word is neither the camera\'s nor a branch to an addition');
 const keyStub=emit('apple_touch_key',()=>`
  push {r0,r1,r2,r3,ip,lr}
  mov r3,r2; mov r2,r1; ${loadCtx}; mov r1,#8; bl #${code}
  cmp r0,#0
  pop {r0,r1,r2,r3,ip,lr}
  bxne lr
  ${notifyNext}
 `);
 p.setWord(N.notify,branchWord(N.notify,keyStub),'iOS Style touch: the keys while a panel or the grid is open (SwitchModel::Notify)');
 hooks.push({site:N.notify,target:keyStub,expected:notifyWord,reason:'SwitchModel::Notify first word -> b stub (the previous word continued)'});
 // the capture-ready fast path of a switch message: the module first (which 9); 1 = left out
 const fastWord=p.word(N.fastCall)>>>0;
 words(N.fastCall-8,[0xe1a00006,0xe1a01004],'the fast path\'s call: mov r0, r6; mov r1, r4');
 if(fastWord>>>24!==0xeb)fail('the fast path\'s call is not a bl');
 const fastPrev=branchTarget(N.fastCall,fastWord);
 if(fastPrev!==N.fastPath&&!appended(fastPrev))fail('the fast path\'s call goes neither to the camera\'s function nor to an addition');
 const fastStub=emit('apple_touch_fast',()=>`
  push {r0,r1,r2,r3,ip,lr}
  mov r2,r1; ${loadCtx}; mov r1,#9; bl #${code}
  cmp r0,#0
  pop {r0,r1,r2,r3,ip,lr}
  bxne lr
  b #${fastPrev}
 `);
 p.setWord(N.fastCall,branchWord(N.fastCall,fastStub,14,true),'iOS Style touch: the fast path of a switch message (left / right while the grid is open)');
 hooks.push({site:N.fastCall,target:fastStub,expected:fastWord,reason:'the capture-ready fast path call -> bl stub (the previous target continued)'});
 if(APPLE_TOUCH_PROBE){
  // SetupModuleConfig case 7 (JPEG_ENC): reached only through entry 7 of the function's jump table
  const setup=adr(0x53733ce4),jpeg=adr(0x53734110);
  words(setup,[0xe1a0c00d,0xe92ddff0,0xe24cb004,0xe24dd014,0xe1a04000,0xe351001a,0x979ff101],'SetupModuleConfig: mov r4,r0; jump table on r1');
  if(p.word(setup+0x20+7*4)!==jpeg)fail('SetupModuleConfig: entry 7 is not the JPEG case');
  words(jpeg,[0xe2805e11,0xe2801070,0xe1a00005],'SetupModuleConfig case 7: add r5,r0,#0x110; add r1,r0,#0x70; mov r0,r5');
  const jpegStub=emit('apple_touch_jpeg',()=>`
   push {r0,r1,r2,r3,ip,lr}
   mov r2,r0; mov r3,r4; ${loadCtx}; mov r1,#2; bl #${code}
   pop {r0,r1,r2,r3,ip,lr}
   add r5,r0,#0x110
   b #${jpeg+4}
  `);
  expectWord(p,jpeg,0xe2805e11);
  p.setWord(jpeg,branchWord(jpeg,jpegStub,14,false),'iOS Style touch probe: SetupModuleConfig case 7 (JPEG_ENC) hands the recipe to the probe, which writes its file there');
  hooks.push({site:jpeg,target:jpegStub,expected:0xe2805e11,reason:'SetupModuleConfig case 7 (JPEG_ENC): add r5,r0,#0x110 -> b stub'});
  // the one call of PrepareQuickViewBuffer
  const qv=adr(0x536c12f8),prepare=adr(0x536c02e0);
  bl(qv,prepare,'the call of PrepareQuickViewBuffer');words(qv-4,[0xe1a0000a],'mov r0, sl before it');
  const expected=p.word(qv);
  const qvStub=emit('apple_touch_quickview',()=>`
   push {r4,lr}
   bl #${prepare}
   push {r0,r1,r2,r3}
   mov r2,r0; mov r3,sl; ${loadCtx}; mov r1,#3; bl #${code}
   pop {r0,r1,r2,r3}
   pop {r4,pc}
  `);
  p.setWord(qv,branchWord(qv,qvStub,14,true),'iOS Style touch probe: PrepareQuickViewBuffer\'s result to the probe');
  hooks.push({site:qv,target:qvStub,expected,reason:'the call of PlaybackSequence::PrepareQuickViewBuffer -> bl stub'});
  // the one call of DisplayQuickView (r0 = sl, r1 = r7: the picture)
  const dq=adr(0x536c111c),display=adr(0x536c0360);
  bl(dq,display,'the call of DisplayQuickView');words(dq-8,[0xe1a0000a,0xe1a01007],'mov r0, sl; mov r1, r7 before it');
  words(display,[0xe1a0c00d,0xe3a00024,0xe92dd870,0xe24cb004,0xe24dd00c,0xe1a05001],'DisplayQuickView: r5 = the picture');
  const expectedDq=p.word(dq);
  const dqStub=emit('apple_touch_display',()=>`
   push {r0,r1,r2,r3,ip,lr}
   mov r2,r1; mov r3,r0; ${loadCtx}; mov r1,#4; bl #${code}
   pop {r0,r1,r2,r3,ip,lr}
   b #${display}
  `);
  p.setWord(dq,branchWord(dq,dqStub,14,true),'iOS Style touch probe: DisplayQuickView\'s picture to the probe');
  hooks.push({site:dq,target:dqStub,expected:expectedDq,reason:'the call of PlaybackSequence::DisplayQuickView -> bl stub'});
 }
 Object.assign(live.symbols,symbols);
 live.hooks.push(...hooks);
 live.regions.push({name:'apple_touch',address:r2,length:p.length+0x53000000-r2,purpose:'iOS Style live view touch, panels and grid: drawing data, shim, context, module, stubs (installed last)'});
 APPLE_TOUCH_LAST_REPORT={symbols,hooks,boxes:boxes.map(([name,box])=>({name,box})),probe:APPLE_TOUCH_PROBE,ram,ctxWords:ctxWords.length,r2:{address:r2,bytes:drawing.bytes.length,states:drawing.states}};
 return APPLE_TOUCH_LAST_REPORT;
}
