// SPDX-License-Identifier: GPL-2.0-only
/**
 * Interface theme Modern: its images go into the resource catalog (createSkinCatalog), then its drawing code (runtime, playback,
 * live view). The images are final pixels (theme-data.ts); the camera's own pixels stay where they are, the theme's are appended.
 */
import type {Patch} from '../build';
import {THEME_ASSETS,THEME_ICONS,THEME_WHEEL,THEME_MENU,THEME_EXTRA,THEME_ADDED,THEME_HANDNIGHT,themePixels,type ThemeImage} from '../../../theme/modern-data';
import {isBadgeImage,neutralMenuImage,modernRatioImages,modernTileImages,type MenuImage,outdoorImages,OUTDOOR_ICON,OUTDOOR_VALUE_ICONS,cameraImage,CAMERA_ICONS,scaleImage,SCALE_ICONS,crossImage,CROSS_ICON,meteringImages,METERING_ICON} from '../../../theme/neutral-icons';
import {CAPTIONED,ICON_CANVAS_H} from './captions';
import {createSkinCatalog,type SkinCatalogReport} from './resources';
import {installUiSkinRuntime} from './runtime';
import {installUiSkinLiveView} from './liveview';
import {installUiSkinPlayback} from './playback';
import type {SkinAsset} from './runtime';
import {UI_SKIN_LAST_RUNTIME_REPORT} from './runtime';
import {unzlibSync} from 'fflate';
import {APPLE_IMAGES} from './apple-data';
import {APPLE2_IMAGES} from './apple-data2';
import {APPLE_TILE_SOURCE} from './apple-tiles';
import {extraIconId} from '../slots';
import {SOFT_LEVEL_ICON_IDS} from '../exposure';
import {ADJ_FUNCTION_ICONS} from './wheel';
import {DATESTAMP_ICON_IDS} from '../datestamp-menu';
import {directFlashLists} from '../directflash-menu';
import {GRID_ICON_IDS,SHADE_ICON_IDS} from '../viewmenu';
import {APPLE3_IMAGES} from './apple-data3';
import {APPLE3K_IMAGES} from './apple-data-3k';
import {installAppleBlit} from './apple-blit';
import {installApplePanels} from './apple-panels';
import {prepareStockMenu,installStockMenu,type StockMenuReport} from './stockmenu';
/** The additions' icons on a tile: the functions of the ADJ lever (wheel.ts), soft focus's levels, the date imprint's styles, Direct Flash's values, the custom grids and the shade's levels. */
export const addedTileIcons=():number[]=>[...ADJ_FUNCTION_ICONS,...SOFT_LEVEL_ICON_IDS,...Object.values(DATESTAMP_ICON_IDS),
 ...directFlashLists().flatMap(l=>l.icons.map((_,k)=>l.firstIcon+k)),...Object.values(GRID_ICON_IDS),...SHADE_ICON_IDS];
export interface UiSkinAsset {id:number;width:number;height:number;ink?:readonly number[]}
export let UI_SKIN_LAST_CATALOG_REPORT:SkinCatalogReport|null=null;
/** iOS Style: the MENU's own icons (stockmenu.ts) in the last install, or null. */
export let UI_SKIN_LAST_STOCK_MENU_REPORT:StockMenuReport|null=null;
/** The first resource number of the theme's own assets in the last install (1100 unless an addition owns numbers there). */
export let UI_SKIN_LAST_ASSET_BASE=1100;
/** The images the last install registered (name -> resource number and size). */
export let UI_SKIN_LAST_ASSETS:Record<string,SkinAsset>={};
/** The hints' MENU key (511) and the empty columns after its letters. */
const MENU_KEY=511,MENU_KEY_ROOM=6;
const widened=(px:Uint8Array,w:number,by:number):Uint8Array=>{const h=px.length/w/4,out=new Uint8Array((w+by)*h*4);for(let y=0;y<h;y++)out.set(px.subarray(y*w*4,(y+1)*w*4),y*(w+by)*4);return out;};
/**
 * ratios: the added ratios' icon numbers and labels (Modern theme).
 * adjSlots: the ADJ lever's slots, when more than the camera's five (adjslots.ts, installed before the theme).
 * handheldNight: the build has Handheld Night too (installed after the theme, uiskin/handnight.ts): its processing screen's images.
 * appleLive: interface theme iOS Style, the live view in the style of the iPhone camera app (apple-live.ts, apple-panels.ts): its
 * images (apple-data*.ts) are registered after all of the theme's, and its code installed after the theme's, so that a build
 * without it is the Modern theme's byte for byte.
 */
export function installUiSkin(patch:Patch,iconbin:Uint8Array,options:{handheldNight?:boolean;ratios?:readonly {icon:number;label:string}[];adjSlots?:number;appleLive?:boolean;appleAddedTiles?:readonly Uint8Array[];movie3k?:boolean}={}):Uint8Array{
 if(!options.appleLive)iconbin=iconbin.slice(); // the additions' own icons are redrawn in place, below
 const c=createSkinCatalog(patch,iconbin);
 // the camera's own catalog, before any of the theme's images replace a record (iOS Style keeps them for the MENU: stockmenu.ts)
 const before=new Uint32Array(1280);for(let id=0;id<1280;id++)before[id]=patch.word(c.catalogAddress+id*4);
 // Modern theme: icons drawn from the camera's own (neutral-icons.ts): two ADJ functions with Outdoor View Setting's values, and those of CAMERA_ICONS.
 const camera=(id:number)=>{const d=new DataView(patch.read(before[id],12).buffer),w=d.getUint16(2,true),h=d.getUint16(4,true),from=d.getUint32(8,true)*4;return[w,h,iconbin.slice(from,from+w*h*4)] as const;};
 // Equal pictures under one key: one copy in the file.
 const kept:MenuImage[]=[],same=(a:MenuImage,b:MenuImage)=>a.width===b.width&&a.height===b.height&&a.pixels.every((v,i)=>v===b.pixels[i]);
 const drawn=(a:MenuImage,id:number,own:boolean,mirror=own)=>{
  let first=kept.find(b=>same(a,b));if(!first)kept.push(first=a);
  return c.register(a.name,id,a.width,a.height,a.pixels,'camera '+first.name,a.ink,own,mirror);
 };
 const outdoor=new Map<string,MenuImage>();
 if(!options.appleLive){
  for(const id of [OUTDOOR_ICON,...OUTDOOR_VALUE_ICONS])for(const a of outdoorImages(id,...camera(id)))outdoor.set(a.name,a);
  for(const a of meteringImages(...camera(METERING_ICON)))outdoor.set(a.name,a);
 }
 const put=(a:ThemeImage,id:number,replace=false,mirror=true)=>{
  const own=outdoor.get(a.n);
  if(own){outdoor.delete(a.n);return drawn(own,id,replace,mirror);}
  const m=options.appleLive?null:/^icon-(\d+)-(.+)$/.exec(a.n),n=m?+m[1]:0;
  if(m&&(CAMERA_ICONS.has(n)||SCALE_ICONS.includes(n))){
   const b=CAMERA_ICONS.has(n)?cameraImage(n,m[2],...camera(n),a):scaleImage(n,m[2],...camera(n));
   return drawn(b,id,replace,mirror);
  }
  if(n===CROSS_ICON){
   if(m![2]!=='light'){const c1=crossImage(m![2],true);c.register(CAPTIONED+a.n,c.allocate(),c1.width,c1.height,c1.pixels,'captioned cross '+m![2],c1.ink);}
   return drawn(crossImage(m![2]),id,replace,mirror);
  }
  // The MENU key in the hints: a hint's text begins at the end of the key's picture (the camera measures it), which for "OK" has room at its end.
  if(n===MENU_KEY)return c.register(a.n,id,a.w+MENU_KEY_ROOM,a.h,widened(themePixels(a),a.w,MENU_KEY_ROOM),'image '+a.p+' wider',a.i,replace,mirror);
  const plain=options.appleLive?null:neutralMenuImage(a.n);
  if(!plain)return c.register(a.n,id,a.w,a.h,themePixels(a),'image '+a.p,a.i,replace,mirror);
  // A Chinese caption is drawn into this image. A badge keeps it for Simplified Chinese, the caption-free one is for the rest;
  // a pictogram's is dropped, its name is drawn as text in every language (captions.ts).
  // Its rows below the ink were cut off; with them it is centred as the pictogram alone is.
  if(isBadgeImage(a.n)){
   const h=Math.max(a.h,ICON_CANVAS_H),pixels=new Uint8Array(a.w*h*4);pixels.set(themePixels(a));
   c.register(CAPTIONED+a.n,c.allocate(),a.w,h,pixels,'captioned '+a.p,a.i);
  }
  return c.register(a.n,id,plain.width,plain.height,plain.pixels,'caption-free '+a.n,plain.ink,replace,mirror);
 };
 // The theme's own assets take one block of numbers from 1100 (below 1280, mirrored into the stock catalog). An addition
 // installed before it may own numbers there (battery percent: 1100..1111): the block then starts after them, at the first
 // number from which the whole block is free.
 const blockFree=(b:number)=>{for(let i=0;i<THEME_ASSETS.length;i++)if(patch.word(c.catalogAddress+(b+i)*4))return false;return true;};
 let baseId=1100;while(!blockFree(baseId)){baseId++;if(baseId+THEME_ASSETS.length>1280)throw new Error('theme: no free block of resource numbers below 1280');}
 UI_SKIN_LAST_ASSET_BASE=baseId;
 for(const a of THEME_ASSETS){const id=baseId++;if(a.p>=0)put(a,id);}
 for(const row of THEME_ICONS){
  const native=row.native;
  if([514,590,627].includes(native)&&row.variants.some(v=>v.p!==undefined))throw new Error('theme: firmware update icon changed');
  if(!row.variants.some(v=>v.p!==undefined)){
   // Kept as the camera's, but for the current-value dot (499), redrawn in place: every page that draws it shows the theme's.
   // An icon that the theme leaves on the camera's dark tile: without it.
   if(!options.appleLive&&CAMERA_ICONS.has(native)){for(const v of row.variants){const b=cameraImage(native,v.variant!,...camera(native));drawn(b,v.variant===row.def?native:c.allocate(),v.variant===row.def);}continue;}
   if(row.opened){put(row.opened,native,true);for(const v of row.variants)if(v.variant!=='light')c.aliasNative(v.n!,native,v.ink);continue;}
   for(const v of row.variants){if(row.action==='preserve-upgrade'&&v.variant==='dark')continue;c.aliasNative(v.n!,native,v.ink);}continue;
  }
  for(const v of row.variants){
   const own=v as ThemeImage;put(own,v.variant===row.def?native:c.allocate(),v.variant===row.def);
   for(const a of v.alpha??[])put(a,c.allocate());
  }
 }
 for(const a of THEME_WHEEL)put(a,c.allocate());
 for(const a of THEME_MENU)put(a,c.allocate());
 // Icons of GR Mod additions, where the build has them.
 for(const row of THEME_EXTRA){
  const native=row.native;if(!Number.isInteger(native)||native<=708||native>=1300)throw new Error('theme: extra icon number must be 709..1299');
  if(!patch.word(c.catalogAddress+native*4))continue;
  c.aliasNative(`extra-original-${native}`,native);
  const {light,dark}=row;
  if(light.unchanged)c.aliasNative(light.n,native,light.i);else put(light,native,true,false);
  if(dark.unchanged){if(light.unchanged)c.aliasNative(dark.n,native,dark.i);else c.aliasOriginal(dark.n,c.allocate(),native,dark.i);}
  else put(dark,c.allocate());
  if(row.menuLight)put(row.menuLight,c.allocate());
  for(const a of row.alpha??[])put(a,c.allocate());
 }
 for(const a of THEME_ADDED){if(c.assets[a.n])throw new Error('theme: duplicate asset '+a.n);put(a,c.allocate());}
 if(options.handheldNight)for(const a of THEME_HANDNIGHT){if(c.assets[a.n])throw new Error('theme: duplicate asset '+a.n);put(a,c.allocate());}
 for(const a of outdoor.values())drawn(a,c.allocate(),false); // the ADJ strip's, which the theme has no picture for
 // Modern theme: the icons of GR Mod's additions are drawn as the camera's menu icons, on a dark tile, which stood as a dark square in the
 // ADJ strip and on the white selection: they get the glyph alone, in the theme's states, the first in the place of the icon itself. (An added look's icon stays as it is: it
 // is the user's own picture. iOS Style is without this.)
 if(!options.appleLive){
  const inTheme=new Set(Object.values(c.assets).map(a=>a.id));
  for(const id of addedTileIcons()){
   const at=patch.word(c.catalogAddress+id*4);if(!at||inTheme.has(id))continue;
   const d=new DataView(patch.read(at,12).buffer),w=d.getUint16(2,true),h=d.getUint16(4,true),from=d.getUint32(8,true)*4;
   const images=modernTileImages(id,w,h,iconbin.slice(from,from+w*h*4),ADJ_FUNCTION_ICONS.includes(id));if(!images)throw new Error('theme: not a tile, icon '+id);
   for(const a of images){if(a.name===`icon-${id}-light`){iconbin.set(a.pixels,from);c.aliasNative(a.name,id,a.ink);}else c.register(a.name,c.allocate(),a.width,a.height,a.pixels,'addition '+a.name,a.ink,false,false);}
  }
 }
 // iOS Style: its images (apple-data.ts: the live view; apple-data2.ts: the side panels, buttons, vertical fonts; apple-data3.ts: the
 // mode button, the left column's readings, the exposure panel's titles, the quick grid)
 const apple=!!options.appleLive;
 if(apple)for(const [tag,set] of [['apple',APPLE_IMAGES],['apple2',APPLE2_IMAGES],['apple3',APPLE3_IMAGES],...(options.movie3k?[['apple3',APPLE3K_IMAGES] as const]:[])] as const)for(const a of set){
  if(c.assets[a.n])throw new Error('theme: duplicate asset '+a.n);
  const rgba=unzlibSync(Uint8Array.from(atob(a.z),ch=>ch.charCodeAt(0)));if(rgba.length!==a.w*a.h*4)throw new Error('theme: apple image size '+a.n);
  c.register(a.n,c.allocate(),a.w,a.h,rgba,tag+' '+a.n,[0,0,a.w,a.h]);
 }
 // iOS Style: the added looks' tiles, drawn at build time from each look's own parameters (apple-tiles.ts), one per added look
 const addedTiles:Record<number,string>={};
 if(apple)(options.appleAddedTiles??[]).forEach((rgba,k)=>{
  const n='apple-s-tile-added-'+k;
  if(c.assets[n])throw new Error('theme: duplicate asset '+n);
  if(rgba.length!==APPLE_TILE_SOURCE*APPLE_TILE_SOURCE*4)throw new Error('theme: added look tile size '+k);
  c.register(n,c.allocate(),APPLE_TILE_SOURCE,APPLE_TILE_SOURCE,rgba,'apple2 '+n,[0,0,APPLE_TILE_SOURCE,APPLE_TILE_SOURCE]);
  addedTiles[extraIconId(k)]=n;
 });
 // iOS Style keeps the camera's MENU: its icons draw the camera's own pictures (their numbers here, the code at the end), and
 // the theme's menu code is not called (runtime.ts)
 const stockIcons=apple?prepareStockMenu(patch,c,before):null;
 // The added ratios' icons in the states of the camera's own ratios (transparent, dark on the white bar, the wheel's steps).
 for(const {icon,label} of options.ratios??[]){
  if(!patch.word(c.catalogAddress+icon*4))throw new Error('theme: missing ratio icon '+icon);
  for(const a of modernRatioImages(icon,label)){const own=a.name===`icon-${icon}-light`;c.register(a.name,own?icon:c.allocate(),a.width,a.height,a.pixels,'ratio '+a.name,a.ink,own,false);}
 }
 const done=c.finish();UI_SKIN_LAST_CATALOG_REPORT=done.report;UI_SKIN_LAST_ASSETS=done.assets;
 if(done.iconbin.length>128*1024*1024)throw new Error('theme: ICONBIN exceeds the native memory budget');
 installUiSkinRuntime(patch,done.assets,done.options,{stockMenu:apple,captions:!apple,adjSlots:options.adjSlots});
installUiSkinPlayback(patch,done.options);
 // iOS Style: the drawing primitives first (the live view and the side panels call them), then the live view, then the panels
 const blit=apple?installAppleBlit(patch,done.assets):null;
 installUiSkinLiveView(patch,done.assets,done.options,{apple});
 if(blit){
  if(!UI_SKIN_LAST_RUNTIME_REPORT)throw new Error('theme: the iOS Style panels need the theme runtime report');
  const r=installApplePanels(patch,done.assets,blit,UI_SKIN_LAST_RUNTIME_REPORT,addedTiles);
  // the primitives' entries and every panel descriptor made so far (the live view's and the panels'), then the panels'
  UI_SKIN_LAST_RUNTIME_REPORT.hooks.push(...r.hooks);Object.assign(UI_SKIN_LAST_RUNTIME_REPORT.symbols,blit.symbols,r.symbols);
  UI_SKIN_LAST_RUNTIME_REPORT.regions=[...(UI_SKIN_LAST_RUNTIME_REPORT.regions??[]),...blit.regions,...(r.regions??[])];
 }
 // iOS Style: the MENU's own icons; its code last, so that everything before it keeps the addresses it has without it
 UI_SKIN_LAST_STOCK_MENU_REPORT=null;
 if(stockIcons){
  if(!UI_SKIN_LAST_RUNTIME_REPORT)throw new Error('theme: the MENU icons need the theme runtime report');
  // the setting pages opened away from the MENU (Fn, ADJ, the live view) keep the theme's SubMenu / SelectMenu
  const rs=UI_SKIN_LAST_RUNTIME_REPORT.symbols,need=(n:string)=>{const v=rs[n];if(!v)throw new Error('theme: the Fn pages need '+n);return v;};
  const stockMenu=installStockMenu(patch,stockIcons,{submenuBind:need('direct_bind_3'),selectBind:need('bind_select'),submenuVtable:need('direct_submenu_controller'),selectVtable:need('select_controller_vtable')});UI_SKIN_LAST_STOCK_MENU_REPORT=stockMenu;
  UI_SKIN_LAST_RUNTIME_REPORT.hooks.push(...stockMenu.hooks);Object.assign(UI_SKIN_LAST_RUNTIME_REPORT.symbols,stockMenu.symbols);
 }
 return done.iconbin;
}
