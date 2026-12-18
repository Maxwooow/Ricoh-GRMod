// SPDX-License-Identifier: GPL-2.0-only
import {describe,it,expect} from 'vitest';
import {appleAddedTile,APPLE_TILE_SOURCE} from '../src/fw/gr4v120/aspect/uiskin/apple-tiles';

// Standard's matrix on GR IV 1.20 / 1.21 (slots.ts standardColour reads it from the firmware).
const STD=[8736,32,-576,224,8288,-320,-192,448,7936];
const lin=Array.from({length:256},(_,i)=>Math.round(i*16383/255));
const look=(m:number[],curves:number[][]=[lin,lin,lin])=>({matrixQ13:m,curves:curves as [number[],number[],number[]]});
// A look's matrix as slots.ts stores it: the change M1 times Standard (Q13).
const rel=(m1:number[])=>Array.from({length:9},(_,k)=>{const r=Math.floor(k/3),c=k%3;let s=0;for(let j=0;j<3;j++)s+=m1[r*3+j]*STD[j*3+c];return Math.round(s/8192);});
const mean=(t:Uint8Array)=>{const s=[0,0,0];for(let i=0;i<t.length;i+=4)for(let c=0;c<3;c++)s[c]+=t[i+c];return s.map(v=>v/(t.length/4));};

describe('iOS 27 Camera Style: an added look\'s tile is drawn from its own numbers',()=>{
 it('is 28 x 28, opaque and the same every time',()=>{
  const l=look(rel([9000,-400,-408,0,8192,0,-200,-400,8792]));
  const a=appleAddedTile(l,STD),b=appleAddedTile(l,STD);
  expect(a.length).toBe(APPLE_TILE_SOURCE*APPLE_TILE_SOURCE*4);
  expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  for(let i=3;i<a.length;i+=4)expect(a[i]).toBe(255);
 });
 it('follows the look: a warmer look is warmer than a cooler one, a black and white one is muted',()=>{
  const warm=mean(appleAddedTile(look(rel([9000,-400,-408,0,8192,0,-200,-400,8792].map((v,k)=>k<3?v:k>=6?Math.round(v*0.85):v))),STD));
  const cool=mean(appleAddedTile(look(rel([7400,400,392,0,8192,0,200,400,7592].map((v,k)=>k>=6?Math.round(v*1.15):v))),STD));
  const g=[2458,5571,163];const mono=appleAddedTile(look(rel([...g,...g,...g])),STD);
  expect(warm[0]-warm[2]).toBeGreaterThan(cool[0]-cool[2]);
  // A black and white look's tile is muted: the drawing keeps 40 % of the picture's own colour (so it never turns grey).
  const chroma=(t:Uint8Array)=>{let s=0;for(let i=0;i<t.length;i+=4)s+=Math.max(t[i],t[i+1],t[i+2])-Math.min(t[i],t[i+1],t[i+2]);return s/(t.length/4);};
  expect(chroma(mono)).toBeLessThan(0.6*chroma(appleAddedTile(look(STD),STD)));
 });
});
