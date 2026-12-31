// SPDX-License-Identifier: GPL-2.0-only
/**
 * iOS Style and the Modern theme are one choice, never combined (a file has one theme). iOS Style keeps the shooting screens
 * that it built on the Modern skin (live view, white balance and Image Control panels, the filter pages, direct pages, ADJ,
 * playback, the setting pages that Fn opens) and leaves the MENU (TopMenu with its left column of tabs, and the SelectMenu /
 * SubMenu pages opened from it) and the Image Control panel's CUSTOMIZE page to the camera: the Modern skin's five menu call sites
 * (type-icon remap, invalidate, and the three menu binds) hold the camera's own instruction or (SelectMenu, SubMenu) a choice
 * between the camera's binding and the theme's by which of the two controllers binds (uiskin/stockmenu.ts, installFnPair); every
 * theme image that replaced a camera image below 1280 has an alias that points at the camera's own image, and the icon
 * descriptor lookup reads the alias while the menu transition says that a MENU page is on screen. Nothing of the camera's views
 * is walked or rewritten (build 4 did, and hung the camera on MENU). Needs GRMOD_GR4_120_FIRMWARE / GRMOD_GR4_121_FIRMWARE (each release
 * is skipped without its file).
 */
import {describe,it,expect} from 'vitest';
import {existsSync,readFileSync} from 'node:fs';
import {Engine} from '../src';
import {Firmware,sectionsOf} from '../src/fw/container';
import * as I0 from '../src/fw/gr4v120/aspect/uiskin/install';
import * as R0 from '../src/fw/gr4v120/aspect/uiskin/runtime';
import * as T0 from '../src/fw/gr4v120/target';
// @ts-expect-error not a file: gr4v120's module under gr4v121's path (the type checker only knows the index)
import * as I1 from '../src/fw/gr4v121/aspect/uiskin/install';
// @ts-expect-error not a file: gr4v120's module under gr4v121's path (the type checker only knows the index)
import * as R1 from '../src/fw/gr4v121/aspect/uiskin/runtime';
import * as T1 from '../src/fw/gr4v121/target';

const RELEASES=[['1.20',process.env.GRMOD_GR4_120_FIRMWARE,{I:I0,R:R0,T:T0}],['1.21',process.env.GRMOD_GR4_121_FIRMWARE,{I:I1,R:R1,T:T1}]] as const;
const rtos=(file:Uint8Array)=>{const d=new Firmware(file).decoded;const s=sectionsOf(d).find(q=>q.name==='RTOS')!;return d.subarray(s.offset,s.offset+s.size);};
const blTarget=(site:number,w:number)=>((w>>>24)&0x0f)===0x0b?site+8+(((w&0xffffff)<<8)>>6):-1;

for(const [rel,path,M] of RELEASES){
 describe.skipIf(!path||!existsSync(path))(`GR IV ${rel}: iOS Style keeps the camera's MENU`,()=>{
  it('leaves the MENU to the camera and is one theme with Modern, never both',async()=>{
   const raw=new Uint8Array(readFileSync(path!));const eng=await Engine.open(raw);
   const base=M.T.adr(0x53000000),word=(r:Uint8Array,a:number)=>new DataView(r.buffer,r.byteOffset).getUint32(a-base,true);
   const official=rtos(raw);
   const remap=M.T.adr(0x531b43b8),invalidate=M.T.adr(0x531b4454),binds=[0x531b58f4,0x531dcd1c,0x531e4484].map(a=>M.T.adr(a));
   const modern=await eng.buildFirmware([],[],[],{theme:'modern'});
   const modernSites=new Set(M.R.UI_SKIN_LAST_RUNTIME_REPORT!.hooks.map((h:any)=>h.site));
   for(const s of [remap,invalidate,...binds])expect(modernSites.has(s),'modern hooks '+s.toString(16)).toBe(true);
   const ios=await eng.buildFirmware([],[],[],{theme:'ios'});
   const r=rtos(ios.file),stock=M.I.UI_SKIN_LAST_STOCK_MENU_REPORT!;
   expect(stock).toBeTruthy();
   // the Modern menu hooks: the camera's own words (TopMenu binds as the camera does), or the Fn pair's choice
   expect(word(r,remap)).toBe(word(official,remap));
   expect(word(r,invalidate)).toBe(word(official,invalidate));
   const sym=stock.symbols as Record<string,number>,theme=M.R.UI_SKIN_LAST_RUNTIME_REPORT!.symbols as Record<string,number>;
   for(const k of Object.keys(sym))expect(k.startsWith('stock_menu_bind'),'no view tagger: '+k).toBe(false);
   // a SubMenu / SelectMenu binds the camera's way (its controller as the factory makes it, opened from the MENU) or the
   // theme's (its second controller, opened from Fn, ADJ or the live view)
   const [top,select,submenu]=binds;
   for(const s of binds)expect(blTarget(s,word(official,s))).toBe(M.T.adr(0x53184428));
   expect(word(r,top)).toBe(word(official,top));
   // the B / BL instructions among the n words at `at`: condition and target
   const branches=(at:number,n:number)=>[...Array(n).keys()].map(i=>at+4*i).map(a=>({a,w:word(r,a)})).filter(({w})=>((w>>>25)&7)===5).map(({a,w})=>({cond:w>>>28,to:a+8+(((w&0xffffff)<<8)>>6)}));
   for(const [site,name,themeBind] of [[select,'select',theme.bind_select],[submenu,'submenu',theme.direct_bind_3]] as const){
    const pick=sym[`fn_menu_${name}_bind`];expect(blTarget(site,word(r,site)),name).toBe(pick);
    const b=branches(pick,8);
    expect(b.find(x=>x.cond===0x0)?.to,name+' theme bind').toBe(themeBind);         // beq: its look word says THEME
    expect(b.find(x=>x.cond===0xe)?.to,name+' camera bind').toBe(M.T.adr(0x53184428));
   }
   // the icon lookup's bound check: the camera's branch to its helper becomes a branch to the stock lookup, which ends in it
   const site=M.T.adr(0x5323f7ec),helper=(w:number,a:number)=>a+8+(((w&0xffffff)<<8)>>6);
   // (every build moves the camera's bound check into a helper, build.ts ICON_BOUND_HELPERS, that goes back to site + 4)
   expect(helper(word(r,site),site)).toBe(sym.stock_menu_lookup);
   const lookupCode=branches(sym.stock_menu_lookup,20).filter(b=>b.cond===0xe);   // beq out, bhs out, then b helper
   expect(lookupCode.length).toBe(1);
   expect(branches(lookupCode[0].to,8).some(b=>b.cond===0xe&&b.to===site+4),'the helper returns after the site').toBe(true);
   // the stock table: a replaced icon's number reads its alias, every other number itself
   const table=(id:number)=>{const w=word(r,sym.stock_menu_icon_table+(id&~1)*2);return id&1?w>>>16:w&0xffff;};
   // the largest number the table gives is inside the bound the helper checks (movw r3,#bound)
   const hw=[...Array(8).keys()].map(i=>word(r,lookupCode[0].to+4*i)).find(w=>((w&0xfff0f000)>>>0)===0xe3003000)!;
   const bound=((hw>>>4)&0xf000)|(hw&0xfff);let most=0;for(let id=0;id<1280;id++)most=Math.max(most,table(id));
   expect(most,'largest alias within the lookup bound').toBeLessThanOrEqual(bound);
   // the MENU flag is RAM before the camera's heap, cleared by the start-up zero fill: the image holds only its address
   const flag=sym.stock_menu_flag,heapWord=word(r,M.T.adr(0x53ad3684));
   const heap=((((heapWord>>>4)&0xf000)|(heapWord&0xfff))|(0x5583<<16))>>>0;
   expect(word(r,sym.stock_menu_flag_ptr)).toBe(flag);
   expect(flag).toBeGreaterThanOrEqual(M.T.adr(0x55839080));expect(flag+4).toBeLessThanOrEqual(heap);
   expect(word(r,M.T.adr(0x53000460)),'the zero fill reaches the heap').toBe(heap);
   expect(flag-base,'not in the appended image').toBeGreaterThanOrEqual(r.length);
   // both read the flag through its address (ldr r0,[r0] twice in the lookup), and the transition stores through it only
   // when it is placed (ldr r1,[r1]; cmp r1,#0; strne r0,[r1]), and nowhere else
   const lookupWords=[...Array(20).keys()].map(i=>word(r,sym.stock_menu_lookup+4*i));
   expect(lookupWords.filter(w=>w===0xe5900000).length).toBe(2);
   expect(lookupWords.some(w=>((w>>>20)&0xc1)===0x40)).toBe(false);   // no str / strb
   const trWords=[...Array(64).keys()].map(i=>word(r,sym.fn_menu_transition+4*i));
   const st=trWords.indexOf(0x15810000);expect(st,'strne r0,[r1]').toBeGreaterThan(1);
   expect(trWords.slice(st-2,st)).toEqual([0xe5911000,0xe3510000]);
   expect(trWords.filter(w=>((w>>>26)&3)===1&&((w>>>20)&1)===0).length,'one store in the transition').toBe(1);
   // the factory makes each controller 8 bytes longer (its look and its other controller), cleared before its constructor
   // mov r0,#0x180 -> #0x188 (SubMenu), mov r0,#0x1e4 -> #0x1ec (SelectMenu)
   for(const [newAt,ctorAt,before,after,ctor,name] of [[0x53188120,0x5318812c,0xe3a00d06,0xe3a00f62,0x531e4414,'submenu'],[0x53188918,0x53188924,0xe3a00f79,0xe3a00f7b,0x531dcc88,'select']] as const){
    expect(word(official,M.T.adr(newAt))).toBe(before);expect(word(r,M.T.adr(newAt)),name).toBe(after);
    expect(blTarget(M.T.adr(ctorAt),word(official,M.T.adr(ctorAt)))).toBe(M.T.adr(ctor));
    expect(blTarget(M.T.adr(ctorAt),word(r,M.T.adr(ctorAt))),name).toBe(sym[`fn_menu_${name}_factory_ctor`]);
   }
   // a page whose return id is none calls for the camera's look (fn_menu_look: page: cmp r4,#0x10000000; beq camera)
   const lookCode=[...Array(64).keys()].map(i=>word(r,sym.fn_menu_look+4*i));
   const page=lookCode.indexOf(0xe3540201);expect(page,'cmp r4,#0x10000000').toBeGreaterThan(0);
   const camera=lookCode.indexOf(0xe3a00001);expect(camera,'camera: mov r0,#1').toBeGreaterThan(page);
   const exit=sym.fn_menu_look+4*camera;
   expect(lookCode[page+1]>>>24,'beq').toBe(0x0a);expect(sym.fn_menu_look+4*(page+1)+8+(((lookCode[page+1]&0xffffff)<<8)>>6)).toBe(exit);
   // the menu transition picks the controller right before it enters it
   const tr=M.T.adr(0x53184258);
   expect(blTarget(tr,word(official,tr))).toBe(M.T.adr(0x5325e4b8));
   expect(blTarget(tr,word(r,tr))).toBe(sym.fn_menu_transition);
   expect(stock.hooks.map((h:any)=>h.site).sort()).toEqual([select,submenu,site,tr,M.T.adr(0x5318812c),M.T.adr(0x53188924)].sort());
   // the transition keeps the camera's look for the Image Control panel's CUSTOMIZE page (movw/movt r1 then cmp r5,r1)
   const trCode=[...Array(64).keys()].map(i=>word(r,sym.fn_menu_transition+4*i));
   const at17=trCode.indexOf(0xe3001017);   // movw r1,#0x17; movt r1,#0x200; cmp r5,r1
   expect(at17,'movw r1,#0x17').toBeGreaterThan(0);expect(trCode[at17+1]).toBe(0xe3401200);expect(trCode[at17+2]).toBe(0xe1550001);
   // every camera image that the theme replaced has an alias at the camera's own image
   const cat=M.I.UI_SKIN_LAST_CATALOG_REPORT!;
   // the camera's catalog as a build without a theme has it (it grows the image the same way: the HDR gain map only)
   const plain=rtos((await eng.buildFirmware([],[],[],{hdrGainMap:true})).file);
   const changed:number[]=[];for(let id=0;id<1280;id++){const w=word(plain,cat.originalCatalogAddress+id*4);if(w&&word(r,cat.catalogAddress+id*4)!==w)changed.push(id);}
   expect(changed.length).toBeGreaterThan(0);
   expect(Object.keys(stock.stockIds).map(Number).sort((a,b)=>a-b)).toEqual(changed);
   for(const id of changed){const alias=stock.stockIds[id];expect(alias).toBeGreaterThanOrEqual(1280);expect(word(r,cat.catalogAddress+alias*4),'alias '+id).toBe(word(plain,cat.originalCatalogAddress+id*4));expect(table(id),'table '+id).toBe(alias);}
   for(let id=0;id<1280;id++)if(!stock.stockIds[id])expect(table(id)).toBe(id);
   // the file says which: one theme
   expect((await eng.inspect(ios.file)).theme).toBe('ios');
   expect((await eng.inspect(modern.file)).theme).toBe('modern');
  },600_000);
 });
}
