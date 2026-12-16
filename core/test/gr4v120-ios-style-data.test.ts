// SPDX-License-Identifier: GPL-2.0-only
import {describe,it,expect} from 'vitest';
import {inflateSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {APPLE_IMAGES} from '../src/fw/gr4v120/aspect/uiskin/apple-data';
import {APPLE2_IMAGES} from '../src/fw/gr4v120/aspect/uiskin/apple-data2';
import {APPLE3_IMAGES} from '../src/fw/gr4v120/aspect/uiskin/apple-data3';
describe('iOS Style image data',()=>{
 it.each([['apple-data',APPLE_IMAGES],['apple-data2',APPLE2_IMAGES],['apple-data3',APPLE3_IMAGES]] as const)('%s: every image inflates to its size and its sha256',(_,images)=>{
  for(const im of images){
   const px=inflateSync(Buffer.from(im.z,'base64'));
   expect(px.length,im.n).toBe(im.w*im.h*4);
   expect(createHash('sha256').update(px).digest('hex'),im.n).toBe(im.sha256);
  }
 });
});
