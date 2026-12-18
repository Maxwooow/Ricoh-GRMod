// SPDX-License-Identifier: GPL-2.0-only
/**
 * iOS Style: the MENU (TopMenu, and the SelectMenu / SubMenu pages opened from it) keeps the camera's own look, and so does the
 * Image Control panel's CUSTOMIZE page (STOCK_PAGES); the SubMenu / SelectMenu pages opened from Fn, ADJ or the live view keep
 * the theme's (installFnPair).
 *
 * The theme redraws many of the camera's icons in place (install.ts: THEME_ICONS, the current-value dot 499, THEME_EXTRA), so
 * every page that draws such an icon shows the theme's picture. On the MENU's pages the camera's own pictures must show, while
 * every other page (live view, panels, direct pages, playback) keeps what the theme gives it. So:
 *  - each icon whose catalog record the theme replaced gets a second number that shows the camera's own record (aliasDescriptor);
 *  - the icon descriptor lookup (which every icon draw and every icon measure goes through) takes that second number while a
 *    word says that a MENU page is on screen; the menu transition (the only place the camera changes the controller on screen)
 *    sets the word. The word is RAM before the camera's heap (placeStockMenuFlag), never the appended image, which is not
 *    written to at run time. Layout and drawing then both read the camera's record: the pages are the camera's, pixel for pixel.
 * Nothing of the camera's is walked or written: no view, vtable, list or row. (Build 4 cloned the vtables of the views it found
 * by walking the menu's lists; a list's rows are records, not views, and on the camera, where memory is not zero-filled, that
 * walk wrote into whatever the records pointed at: the screen broke up and the camera hung on MENU.)
 */
import {Patch,expectWord,u32le} from '../build';
import {branchWord,branchTarget,movWord} from '../arm';
const fail=(why:string):never=>{throw new Error('stock menu: '+why);};
import {assembleVisualWords as assembleWords} from './visual-arm';
import {adr} from '../../target';

export interface StockMenuReport {hooks:{site:number;target:number;expected:number;reason:string}[];symbols:Record<string,number>;stockIds:Record<number,number>}

/** The catalog functions the descriptor lookup (1.20 0x5323f7a0) calls first: the remap pair count and the pair table. */
function remapFunctions(patch:Patch):{count:number;table:number}{
 const at=adr(0x5323f7a0);
 // mov ip,sp; push {r4,r5,fp,ip,lr,pc}; sub fp,ip,#4; mov r4,r0; bl count; mov r5,r0; bl table; cmp r0,#0
 for(const [o,w] of [[0,0xe1a0c00d],[4,0xe92dd830],[8,0xe24cb004],[0xc,0xe1a04000],[0x14,0xe1a05000],[0x1c,0xe3500000]] as const)expectWord(patch,at+o,w);
 const bl=(o:number)=>{const w=patch.word(at+o);if((w>>>24)!==0xeb)throw new Error('stock menu: descriptor lookup changed');return branchTarget(at+o,w);};
 return {count:bl(0x10),table:bl(0x18)};
}

/** The stock pictures' numbers: each icon whose record the theme replaced gets a free number showing the camera's own record.
 * Only the catalog changes (records, ink, the lookup bound at finish): no code or data is appended, so that the theme's own
 * code keeps its addresses. before: the catalog's words 0..1279 before the theme; call before c.finish(). */
export function prepareStockMenu(patch:Patch,c:{catalogAddress:number;allocate():number;aliasDescriptor(name:string,id:number,descriptor:number):unknown},before:Uint32Array):StockMenuIcons{
 const table=new Uint16Array(1280),stockIds:Record<number,number>={};
 for(let id=0;id<1280;id++){
  table[id]=id;const was=before[id],now=patch.word(c.catalogAddress+id*4);
  if(!was||was===now)continue;
  const s=c.allocate();c.aliasDescriptor(`stock-menu-${id}`,s,was);table[id]=s;stockIds[id]=s;
 }
 return {table,stockIds};
}
export interface StockMenuIcons {table:Uint16Array;stockIds:Record<number,number>}

/** The camera's own pictures in the MENU, read only: no view, vtable or list of the camera's is walked or written.
 * The descriptor lookup (1.20 0x5323f7a0, which every icon draw goes through, after its own one-pair remap 247 -> 248) takes
 * the stock number of a replaced icon while the controller on screen is one of the MENU's (a RAM word set by the menu transition,
 * installFnPair: the only place the camera changes the controller on screen). Everything else draws as before. */
export function installStockMenu(patch:Patch,icons:StockMenuIcons,fn:FnMenus):StockMenuReport{
 const report:StockMenuReport={hooks:[],symbols:{},stockIds:icons.stockIds};const table=icons.table;
 const words:number[]=[];for(let i=0;i<1280;i+=2)words.push(table[i]|table[i+1]<<16);
 const tableAt=patch.append(u32le(words),4);report.symbols.stock_menu_icon_table=tableAt;
 // the MENU flag: 1 while a MENU controller is on screen (written by the menu transition only). It is a RAM word before the
 // camera's heap (placeStockMenuFlag, as the other additions keep their state: the appended image is not written to at run
 // time); the image holds only its address, 0 until it is placed, and both the lookup and the transition do nothing while it is 0
 const flagAt=patch.append(u32le([0]),4);report.symbols.stock_menu_flag_ptr=flagAt;
 const addr=(r:string,n:number)=>`movw ${r},#${n&65535}; movt ${r},#${n>>>16}`;
 const emit=(name:string,text:string)=>{const at=patch.append(a=>assembleWords(text,a),16);report.symbols[name]=at;return at;};
 remapFunctions(patch); // the lookup is the one this code expects
 // the lookup's bound check (build.ts ICON_BOUND_HELPERS: the site branches to a helper that keeps r3): r4 = the icon number
 const site=adr(0x5323f7ec),was=patch.word(site);
 if((was>>>24)!==0xea)throw new Error('stock menu: the icon lookup\'s bound check is not a branch to its helper');
 const helper=branchTarget(site,was);
 const lookup=emit('stock_menu_lookup',`
  push {r0,r1}; ${addr('r0',flagAt)}; ldr r0,[r0]; cmp r0,#0; beq out; ldr r0,[r0]; cmp r0,#0; beq out
  cmp r4,#1280; bhs out; ${addr('r0',tableAt)}; add r0,r0,r4,lsl #1; ldrh r4,[r0]
  out: pop {r0,r1}; b #${helper}
 `);
 patch.setWord(site,branchWord(site,lookup),'stock menu: on the MENU\'s pages a replaced icon reads the camera\'s own record');
 report.hooks.push({site,target:lookup,expected:was,reason:'icon lookup: the camera\'s own pictures while a MENU page is on screen'});
 installFnPair(patch,report,fn,flagAt,STOCK_PAGES,addr,emit);
 return report;
}

/** Places the MENU flag: one word (64 bytes, so that the heap stays 64-aligned) of RAM before the camera's heap, as
 * placeAppleBlitDiag places its words (the heap starts later, the start-up zero fill clears it), and writes its address into
 * stock_menu_flag_ptr. Once per image, after installStockMenu, by the addition that moves the heap last (apple-touch.ts, right
 * after placeAppleBlitDiag). `symbols` are the reports that carry the stock menu's symbols (they get stock_menu_flag).
 * -> the address. */
export function placeStockMenuFlag(patch:Patch,symbols:Record<string,number>[]):number{
 const ptr=symbols[0]?.stock_menu_flag_ptr??fail('placeStockMenuFlag before installStockMenu');
 if(patch.word(ptr)!==0)fail('the stock menu flag placed twice');
 const heapStart=adr(0x53ad3684),zeroFillEnd=adr(0x53000460);
 const hw=patch.word(heapStart);
 if(patch.word(heapStart+4)!==movWord(3,0x5583,true)||(hw>>>12&15)!==3||(hw&0x0fb00000)!==0x03000000)fail('the heap start is not a movw / movt r3');
 const heap=((((hw>>>4)&0xf000)|(hw&0xfff))|(0x5583<<16))>>>0;
 if(heap<adr(0x55839080)||heap&0x3f)fail('the heap does not start where it was expected');
 if(patch.word(zeroFillEnd)!==heap)fail('the start-up zero fill does not reach the heap');
 const after=heap+64;
 if(after>0x5583ff00)fail(`no room before the heap (it starts at 0x${heap.toString(16)})`);
 patch.setWord(heapStart,movWord(3,after&0xffff),'stock menu: the heap starts later, the MENU flag before it');
 patch.setWord(zeroFillEnd,after,'stock menu: the start-up zero fill also clears the MENU flag');
 patch.setWord(ptr,heap,'stock menu: the address of the MENU flag (RAM before the heap)');
 for(const s of symbols)s.stock_menu_flag=heap;
 return heap;
}

/** Pages outside the MENU that stay the camera's: the Image Control panel's CUSTOMIZE page (0x2000017, the page the
 *  panel's button opens: design/checks/probe_apple_panels.py, ic-touch, openLog). */
export const STOCK_PAGES:readonly number[]=[0x2000017];

/** The theme's SubMenu and SelectMenu (the Modern bindings, emitted by runtime.ts / direct.ts and not installed for iOS Style). */
export interface FnMenus {submenuBind:number;selectBind:number;submenuVtable:number;selectVtable:number}

/**
 * The setting pages opened away from the MENU (the Fn button, ADJ, the live view) keep the theme's look; those opened from the
 * MENU are the camera's.
 *
 * The camera has one SubMenuController and one SelectMenuController (its controller factory makes each once, 0x531871bc, and
 * keeps it: slots +0xC4 / +0xB0 of the factory object), shared by every page of the class, and a controller binds its views once,
 * in its constructor. So each class gets a second controller: the factory's own (made as before, 8 bytes longer) binds as the
 * camera does (installStockMenu), a second one, made here the factory's way, binds with the theme (its word after the camera's
 * 0x180 / 0x1E4 bytes holds THEME), and each one's next word names the other. The menu transition (0x531841c0, the message 0x178
 * an OPEN_MENU posts) asks the factory for the controller it enters; right before (0x53184258), when that is a SubMenu or a
 * SelectMenu and the transition goes forward (not a return, +0x154), the factory's slot is set to the one whose look the page it
 * comes from calls for:
 *  - the page it returns to (the transition's return id, else the current page) is followed back through each page's own return
 *    id (+0x150) to the first that decides: a MENU tab (TopMenuController, 0x2000060 .. 0x2000063) the camera's look; a SubMenu or
 *    SelectMenu that controller's own look; a page outside the menus' ids (0x2000000 .. 0x20001FF: the live view, playback) the
 *    theme's; a page whose return id is none, or a chain longer than 8, the camera's (the MENU must never take the theme's
 *    look). A page's +0x150 is none only at construction or after a return: one entered with no return id keeps its older one
 *    (base Enter 0x53185798 stores it only when given), so the walk can follow an older id;
 *  - a transition with no return id from a page outside the menus (playback reopening the page it was opened from, 0x5339fbd8)
 *    leaves the slot as it is: that page comes back in the controller its class last used, and the MENU flag follows that
 *    controller;
 *  - so the MENU's pages and every list opened from them are the camera's, and the Fn / ADJ / live-view pages and their lists
 *    are the theme's, as before iOS Style kept the MENU. The menu pages that features add (datestamp-menu.ts and its users) have
 *    ids 0x20001A0 .. 0x20001E1; a new one must stay below 0x2000200 to count as a menu page here.
 * Each class's second controller (0x188 / 0x1EC bytes and its views) is made the first time a page needs it and kept.
 * The controller not in the slot keeps its views and state, as the camera's own controllers do between visits.
 */
function installFnPair(patch:Patch,report:StockMenuReport,fn:FnMenus,flagAt:number,stockPages:readonly number[],addr:(r:string,n:number)=>string,emit:(name:string,text:string)=>number):void{
 const THEME=0x454d4854; // "THME"
 const alloc=adr(0x539084bc),holder=adr(0x53187154),factory=adr(0x531871bc),enter=adr(0x5325e4b8);
 const bindViews=adr(0x53184428);
 const cls={
  submenu:{size:0x180,slot:0xc4,ctor:adr(0x531e4414),newAt:adr(0x53188120),ctorAt:adr(0x5318812c),native:adr(0x53dd0e68),theme:fn.submenuVtable,themeBind:fn.submenuBind,bindSite:adr(0x531e4484)},
  select:{size:0x1e4,slot:0xb0,ctor:adr(0x531dcc88),newAt:adr(0x53188918),ctorAt:adr(0x53188924),native:adr(0x53dcd3d0),theme:fn.selectVtable,themeBind:fn.selectBind,bindSite:adr(0x531dcd1c)},
 } as const;
 const mov=(n:number)=>(0xe3a00000|(()=>{for(let r=0;r<16;r++){const v=((n<<(2*r))|(n>>>(32-2*r)))>>>0;if(v<256)return r<<8|v;}throw new Error('fn menus: immediate');})())>>>0;
 for(const [name,c] of Object.entries(cls)){
  // the factory: 8 more bytes, both cleared before the constructor (the camera's look, no other controller yet)
  expectWord(patch,c.newAt,mov(c.size));expectWord(patch,c.ctorAt,branchWord(c.ctorAt,c.ctor,14,true));
  patch.setWord(c.newAt,mov(c.size+8),`fn menus: the factory's ${name} controller has room for its look and its other controller`);
  const made=emit(`fn_menu_${name}_factory_ctor`,`mov r1,#0; str r1,[r0,#${c.size}]; str r1,[r0,#${c.size+4}]; b #${c.ctor}`);
  patch.setWord(c.ctorAt,branchWord(c.ctorAt,made,14,true),`fn menus: the factory's ${name} controller is the camera's`);
  report.hooks.push({site:c.ctorAt,target:made,expected:branchWord(c.ctorAt,c.ctor,14,true),reason:`fn menus: the factory's ${name} controller, the camera's look`});
  // the binding: the theme's for the second controller, the camera's own BindViews (untouched views) for the factory's
  const expected=branchWord(c.bindSite,bindViews,14,true);expectWord(patch,c.bindSite,expected);
  const pick=emit(`fn_menu_${name}_bind`,`push {r4}; ldr r4,[r0,#${c.size}]; ${addr('ip',THEME)}; cmp r4,ip; pop {r4}; beq #${c.themeBind}; b #${bindViews}`);
  patch.setWord(c.bindSite,branchWord(c.bindSite,pick,14,true),`fn menus: ${name} binds as the camera (MENU) or as the theme (Fn)`);
  report.hooks.push({site:c.bindSite,target:pick,expected,reason:`${name} menu: the camera's own binding (MENU) or the theme's (Fn pages)`});
  // a second controller, made the factory's way: r0 = its look word (THEME or 0)
  emit(`fn_menu_${name}_make`,`push {r4,r5,r6,lr}; mov r5,r0; mov r0,#${c.size+8}; bl #${alloc}; mov r4,r0; str r5,[r4,#${c.size}]; mov r1,#0; str r1,[r4,#${c.size+4}]; mov r0,r4; bl #${c.ctor}; mov r0,r4; pop {r4,r5,r6,pc}`);
 }
 const S=cls.submenu,L=cls.select,sym=report.symbols;
 // the look a page calls for: r0 = its id, r1 = its controller (0: ask the factory); r0 = 1 the camera's, 2 the theme's
 const look=emit('fn_menu_look',`
  push {r4,r5,r6,lr}; mov r4,r0; mov r5,r1; mov r6,#8
  page: cmp r4,#0x10000000; beq camera
  sub r0,r4,#0x2000000; cmp r0,#0x200; bhs theme
  cmp r0,#0x60; blo known; cmp r0,#0x63; bls camera
  known: ${stockPages.map(p=>`${addr('r1',p)}; cmp r4,r1; beq camera`).join('; ')}
  cmp r5,#0; bne have; bl #${holder}; mov r1,r4; bl #${factory}; movs r5,r0; beq camera
  have: ldr r0,[r5]
  ${addr('r1',S.native)}; cmp r0,r1; ${addr('r1',L.native)}; cmpne r0,r1; beq camera
  ${addr('r1',S.theme)}; cmp r0,r1; ${addr('r1',L.theme)}; cmpne r0,r1; beq theme
  ldr r4,[r5,#0x150]; mov r5,#0; subs r6,r6,#1; bne page
  camera: mov r0,#1; pop {r4,r5,r6,pc}
  theme: mov r0,#2; pop {r4,r5,r6,pc}
 `);
 // before the transition enters its controller: r0 = the controller it leaves, r1 = the page it enters, r2 = its return id
 const choose=emit('fn_menu_choose',`
  push {r4,r5,r6,r7,r8,lr}; mov r4,r0; mov r5,r1; mov r6,r2
  ldrb r0,[r4,#0x154]; cmp r0,#0; bne done
  bl #${holder}; mov r1,r5; bl #${factory}; movs r7,r0; beq done
  ldr r0,[r7]
  ${addr('r1',S.native)}; cmp r0,r1; ${addr('r1',S.theme)}; cmpne r0,r1; moveq r8,#0; beq known
  ${addr('r1',L.native)}; cmp r0,r1; ${addr('r1',L.theme)}; cmpne r0,r1; bne done; mov r8,#1
  known: cmp r6,#0x10000000; movne r0,r6; bne asked
  ldr r0,[r4,#0x124]; sub r1,r0,#0x2000000; cmp r1,#0x200; bhs done
  asked:
  ldr r1,[r4,#0x124]; cmp r0,r1; movne r1,#0; moveq r1,r4
  bl #${look}
  ldr r1,[r7]; ${addr('r2',S.theme)}; cmp r1,r2; ${addr('r2',L.theme)}; cmpne r1,r2; moveq r1,#2; movne r1,#1
  cmp r0,r1; beq done
  mov r5,r0; cmp r8,#0; bne select
  ldr r0,[r7,#${S.size+4}]; cmp r0,#0; bne submenu_swap
  cmp r5,#2; ${addr('r0',THEME)}; movne r0,#0; bl #${sym.fn_menu_submenu_make}; str r0,[r7,#${S.size+4}]; str r7,[r0,#${S.size+4}]
  submenu_swap: mov r6,r0; bl #${holder}; str r6,[r0,#${S.slot}]; b done
  select: ldr r0,[r7,#${L.size+4}]; cmp r0,#0; bne select_swap
  cmp r5,#2; ${addr('r0',THEME)}; movne r0,#0; bl #${sym.fn_menu_select_make}; str r0,[r7,#${L.size+4}]; str r7,[r0,#${L.size+4}]
  select_swap: mov r6,r0; bl #${holder}; str r6,[r0,#${L.slot}]
  done: pop {r4,r5,r6,r7,r8,pc}
 `);
 const site=adr(0x53184258),expected=branchWord(site,enter,14,true);expectWord(patch,site,expected);
 // then the controller it enters (the camera's getter), and the MENU flag for the icon lookup (installStockMenu): 1 when the page
 // entered calls for the camera's look (a MENU tab, a stock page, or `look` of the page it comes from: going forward, its return
 // id, else the page it leaves; coming back, the page itself and its controller), 0 for any page outside the menus' ids
 const at=emit('fn_menu_transition',`
  push {r4,r5,r6,r7,r8,lr}; mov r6,r0
  mov r0,r4; mov r1,r5; mov r2,r7; bl #${choose}
  mov r0,r6; bl #${enter}; mov r8,r0
  sub r0,r5,#0x2000000; cmp r0,#0x200; bhs theme
  cmp r0,#0x60; blo stock; cmp r0,#0x63; bls camera
  stock: ${stockPages.map(p=>`${addr('r1',p)}; cmp r5,r1; beq camera`).join('; ')}
  ldrb r0,[r4,#0x154]; cmp r0,#0; bne back
  cmp r7,#0x10000000; beq from_old
  mov r0,r7; mov r1,#0; b ask
  from_old: ldr r0,[r4,#0x124]; sub r1,r0,#0x2000000; cmp r1,#0x200; bhs back; mov r1,r4; b ask
  back: mov r0,r5; mov r1,r8
  ask: bl #${look}; cmp r0,#1; moveq r0,#1; movne r0,#0; b set
  camera: mov r0,#1; b set
  theme: mov r0,#0
  set: ${addr('r1',flagAt)}; ldr r1,[r1]; cmp r1,#0; strne r0,[r1]
  mov r0,r8; pop {r4,r5,r6,r7,r8,pc}
 `);
 patch.setWord(site,branchWord(site,at,14,true),'fn menus: the transition picks the camera\'s or the theme\'s SubMenu / SelectMenu');
 report.hooks.push({site,target:at,expected,reason:'menu transition: the MENU\'s pages the camera\'s controllers, the Fn pages the theme\'s'});
}
