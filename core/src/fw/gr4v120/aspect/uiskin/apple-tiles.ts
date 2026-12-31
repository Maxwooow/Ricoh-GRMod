// SPDX-License-Identifier: GPL-2.0-only
/**
 * iOS 27 Camera Style: the style tile of each added look, drawn when the firmware is built from the look's own parameters (the ones
 * slots.ts writes for it), so a look anyone adds gets a tile in its own colours.
 *
 * The same picture as the factory looks' tiles (apple-data2.ts): a soft gradient (warm light at the top left, sky at the top
 * right, foliage at the bottom left, shadows at the bottom right) put through the look as the camera applies it to its
 * Standard picture (color/camera.ts: Standard's base curve undone, the look's matrix relative to Standard, its hue sectors,
 * the curve, its tone curves, the post-curve matrix). At 55 px a look's change is small, so it is made larger in its own
 * direction (Oklab: the change blurred, scaled to a target size, the lightness kept off the ends, the colour kept from
 * flipping to its complement), then fitted to the 28 x 28 the panel enlarges to 55 x 55 (APPLE2_TILE_RUNTIME).
 *
 * The result depends on the look's numbers only: no file, name or picture of the look goes in.
 */
import {S,Sinv,undoHue} from '../../../../color/camera';
import {hueFromQ10,hueSector} from '../../../../color/hue';
import {APPLE2_TILE_RUNTIME as T} from './apple-data2';

export const APPLE_TILE_SOURCE=28;
const N=220,FINAL=55;

/** The numbers of an added look the tile is drawn from (slots.ts ExtraSlotSpec). */
export interface AppleTileLook{matrixQ13:ArrayLike<number>;curves:readonly [ArrayLike<number>,ArrayLike<number>,ArrayLike<number>];postQ9?:ArrayLike<number>;hueQ10?:ArrayLike<number>}

const inv3=(m:readonly number[]):number[]=>{
 const [a,b,c,d,e,f,g,h,i]=m;const A=e*i-f*h,B=-(d*i-f*g),C=d*h-e*g,det=a*A+b*B+c*C;
 if(!Number.isFinite(det)||Math.abs(det)<1e-12)throw new Error('apple tiles: Standard matrix is singular');
 return [A/det,-(b*i-c*h)/det,(b*f-c*e)/det,B/det,(a*i-c*g)/det,-(a*f-c*d)/det,C/det,-(a*h-b*g)/det,(a*e-b*d)/det];
};
const mul3=(x:readonly number[],y:readonly number[]):number[]=>Array.from({length:9},(_,k)=>{const r=Math.floor(k/3),c=k%3;return x[r*3]*y[c]+x[r*3+1]*y[3+c]+x[r*3+2]*y[6+c];});

// ---- the picture (display sRGB 0..1), N x N, row-major RGB
function base():Float64Array{
 const o=new Float64Array(N*N*3);
 const blobs:[number,number,number,number[]][]=[[0,0,0.38,[0.14,0.03,-0.10]],[1,0,0.38,[-0.14,0,0.16]],[0,1,0.42,[-0.06,0.08,-0.05]],[1,1,0.42,[0.02,-0.01,0.05]]];
 for(let j=0;j<N;j++)for(let i=0;i<N;i++){
  const x=i/(N-1),y=j/(N-1),L=0.90-0.72*(x*0.45+y*0.55),p=(j*N+i)*3;
  for(let c=0;c<3;c++){let v=L;for(const [cx,cy,r,col] of blobs)v+=Math.exp(-((x-cx)**2+(y-cy)**2)/(2*r*r))*col[c];o[p+c]=v<0?0:v>1?1:v;}
 }
 return o;
}

// ---- the look on the Standard picture
function applyLook(look:AppleTileLook,mStdQ13:ArrayLike<number>,hueStd:number[][]|null,rgb:Float64Array):Float64Array{
 const mSlot=Array.from(look.matrixQ13,v=>v/8192),mStd=Array.from(mStdQ13,v=>v/8192);
 if(mSlot.length!==9||mStd.length!==9)throw new Error('apple tiles: a matrix needs 9 values');
 const M=mul3(mSlot,inv3(mStd));      // the slot's matrix is M1 . M_STD (color/camera.ts quantizeSlot): M1 acts on Standard's linear signal
 const hue=look.hueQ10&&hueStd?hueFromQ10(look.hueQ10):null;
 const post=look.postQ9?Array.from(look.postQ9,v=>v/512):null;
 const curves=look.curves.map(c=>Float64Array.from(c,v=>v/16383));
 if(curves.some(c=>c.length!==256))throw new Error('apple tiles: a tone curve needs 256 values');
 const out=new Float64Array(rgb.length),lin=[0,0,0],pre=[0,0,0],b=[0,0,0];
 for(let p=0;p<rgb.length;p+=3){
  for(let c=0;c<3;c++)lin[c]=Sinv(rgb[p+c]);
  let v0:number,v1:number,v2:number;
  if(hue){
   undoHue(hueStd!,lin[0],lin[1],lin[2],pre);
   const a0=M[0]*pre[0]+M[1]*pre[1]+M[2]*pre[2],a1=M[3]*pre[0]+M[4]*pre[1]+M[5]*pre[2],a2=M[6]*pre[0]+M[7]*pre[1]+M[8]*pre[2];
   const h=hue[hueSector(a0,a1,a2)];
   v0=h[0]*a0+h[1]*a1+h[2]*a2;v1=h[3]*a0+h[4]*a1+h[5]*a2;v2=h[6]*a0+h[7]*a1+h[8]*a2;
  }else{
   v0=M[0]*lin[0]+M[1]*lin[1]+M[2]*lin[2];v1=M[3]*lin[0]+M[4]*lin[1]+M[5]*lin[2];v2=M[6]*lin[0]+M[7]*lin[1]+M[8]*lin[2];
  }
  const v=[v0,v1,v2];
  for(let c=0;c<3;c++){
   // S, then the look's curve: 256 entries for inputs i * 64 / 16383
   const d=S(v[c]),x=d*16383/64,i=Math.floor(x);
   const y=i>=255?curves[c][255]:i<0?curves[c][0]:curves[c][i]+(curves[c][i+1]-curves[c][i])*(x-i);
   b[c]=y<0?0:y>1?1:y;
  }
  if(post)for(let r=0;r<3;r++){const t=post[r*3]*b[0]+post[r*3+1]*b[1]+post[r*3+2]*b[2];out[p+r]=t<0?0:t>1?1:t;}
  else{out[p]=b[0];out[p+1]=b[1];out[p+2]=b[2];}
 }
 return out;
}

// ---- Oklab
const s2l=(c:number)=>c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4;
const l2s=(c:number)=>{c=c<0?0:c>1?1:c;return c<=0.0031308?c*12.92:1.055*c**(1/2.4)-0.055;};
const K1=[0.4122214708,0.5363325363,0.0514459929,0.2119034982,0.6806995451,0.1073969566,0.0883024619,0.2817188376,0.6299787005];
const K2=[0.2104542553,0.7936177850,-0.0040720468,1.9779984951,-2.4285922050,0.4505937099,0.0259040371,0.7827717662,-0.8086757660];
const K1i=inv3(K1),K2i=inv3(K2);
const mv=(m:readonly number[],a:number,b:number,c:number,o:number[])=>{o[0]=m[0]*a+m[1]*b+m[2]*c;o[1]=m[3]*a+m[4]*b+m[5]*c;o[2]=m[6]*a+m[7]*b+m[8]*c;};
function toOk(rgb:Float64Array):Float64Array{
 const o=new Float64Array(rgb.length),t=[0,0,0];
 for(let p=0;p<rgb.length;p+=3){mv(K1,s2l(rgb[p]),s2l(rgb[p+1]),s2l(rgb[p+2]),t);mv(K2,Math.cbrt(t[0]),Math.cbrt(t[1]),Math.cbrt(t[2]),t);o[p]=t[0];o[p+1]=t[1];o[p+2]=t[2];}
 return o;
}
/** Oklab -> linear sRGB (may be out of range). */
function fromOk(L:number,a:number,b:number,o:number[]):void{mv(K2i,L,a,b,o);mv(K1i,o[0]**3,o[1]**3,o[2]**3,o);}
const inside=(o:number[])=>o.every(v=>v>=-1e-4&&v<=1+1e-4);
/** Keep L and hue, take chroma back where needed until the colour is in sRGB. */
function gamut(ok:Float64Array):Float64Array{
 const out=new Float64Array(ok.length),t=[0,0,0];
 for(let p=0;p<ok.length;p+=3){
  const L=ok[p],a=ok[p+1],b=ok[p+2];let k=1;
  fromOk(L,a,b,t);
  if(!inside(t)){let lo=0,hi=1;for(let it=0;it<18;it++){const mid=(lo+hi)/2;fromOk(L,a*mid,b*mid,t);if(inside(t))lo=mid;else hi=mid;}k=lo;}
  fromOk(L,a*k,b*k,t);out[p]=l2s(t[0]);out[p+1]=l2s(t[1]);out[p+2]=l2s(t[2]);
 }
 return out;
}

// ---- the change, blurred (separable Gaussian, edges reflected)
function blur(src:Float64Array,sigma:number):Float64Array{
 const r=Math.floor(3*sigma),k:number[]=[];let s=0;
 for(let t=-r;t<=r;t++){const w=Math.exp(-t*t/(2*sigma*sigma));k.push(w);s+=w;}
 for(let i=0;i<k.length;i++)k[i]/=s;
 const refl=(i:number)=>{while(i<0||i>=N)i=i<0?-i:2*(N-1)-i;return i;};
 const tmp=new Float64Array(N*N),out=new Float64Array(N*N);
 for(let y=0;y<N;y++)for(let x=0;x<N;x++){let v=0;for(let t=-r;t<=r;t++)v+=k[t+r]*src[y*N+refl(x+t)];tmp[y*N+x]=v;}
 for(let y=0;y<N;y++)for(let x=0;x<N;x++){let v=0;for(let t=-r;t<=r;t++)v+=k[t+r]*tmp[refl(y+t)*N+x];out[y*N+x]=v;}
 return out;
}
interface Fields{dL:Float64Array;da:Float64Array;db:Float64Array;w:Float64Array;Cb:Float64Array}
function fields(b:Float64Array,f:Float64Array):Fields{
 const n=N*N,dL=new Float64Array(n),da=new Float64Array(n),db=new Float64Array(n),w=new Float64Array(n),Cb=new Float64Array(n);
 for(let i=0;i<n;i++){
  dL[i]=f[i*3]-b[i*3];da[i]=f[i*3+1]-b[i*3+1];db[i]=f[i*3+2]-b[i*3+2];
  Cb[i]=Math.hypot(b[i*3+1],b[i*3+2]);let t=(Cb[i]-0.01)/0.04;t=t<0?0:t>1?1:t;w[i]=t*t*(3-2*t);
 }
 const sg=N/10;
 return {dL:blur(dL,sg),da:blur(da,sg),db:blur(db,sg),w:blur(w,sg),Cb};
}
function softL(x:number,lo=0.16,hi=0.90):number{
 if(x>hi)x=hi+(0.975-hi)*Math.tanh((x-hi)/(0.975-hi));
 if(x<lo)x=lo-(lo-0.08)*Math.tanh((lo-x)/(lo-0.08));
 return x;
}
function model(b:Float64Array,F:Fields,k=1,kl=1,cmax=0.19):Float64Array{
 const o=new Float64Array(b.length);
 for(let i=0;i<N*N;i++){
  const a0=b[i*3+1],b0=b[i*3+2],Cb=F.Cb[i],ua=a0/Math.max(Cb,1e-9),ub=b0/Math.max(Cb,1e-9);
  const da=F.da[i]*k,db=F.db[i]*k,rad=da*ua+db*ub,lim=-0.6*Cb;
  const rad2=rad<lim?rad+(lim-rad)*F.w[i]:rad;
  let a=a0+da+(rad2-rad)*ua,bb=b0+db+(rad2-rad)*ub;
  const Cn=Math.hypot(a,bb),s=cmax*Math.tanh(Cn/cmax)/Math.max(Cn,1e-9);a*=s;bb*=s;
  o[i*3]=softL(b[i*3]+F.dL[i]*kl);o[i*3+1]=a;o[i*3+2]=bb;
 }
 return o;
}
function gains(b:Float64Array,F:Fields,abTarget=0.06,lTarget=0.06):[number,number]{
 const d=model(b,F);let sab=0,sl=0;
 for(let i=0;i<N*N;i++){const x=d[i*3]-b[i*3],y=d[i*3+1]-b[i*3+1],z=d[i*3+2]-b[i*3+2];sl+=x*x;sab+=y*y+z*z;}
 const rab=Math.sqrt(sab/(N*N)),rl=Math.sqrt(sl/(N*N)),clip=(v:number,a:number,c:number)=>v<a?a:v>c?c:v;
 return [clip(abTarget/Math.max(rab,1e-6),1.8,5.0),clip(lTarget/Math.max(rl,1e-6),1.3,3.0)];
}

// ---- 220 -> 55 (mean of 4 x 4), then the 28 x 28 that the panel's enlargement (i0, i1, w) brings closest to it
let fitCache:number[][]|null=null;
function fitMatrix():number[][]{
 if(fitCache)return fitCache;
 const n=FINAL,m=APPLE_TILE_SOURCE;
 if(T.i0.length!==n||T.i1.length!==n||T.w.length!==n)throw new Error('apple tiles: the enlargement table is not 55 long');
 const U=Array.from({length:n},()=>new Array<number>(m).fill(0));
 for(let x=0;x<n;x++){U[x][T.i0[x]]+=(256-T.w[x])/256;U[x][T.i1[x]]+=T.w[x]/256;}
 // pinv = (U^T U)^-1 U^T (U has full column rank: every source column is sampled)
 const A=Array.from({length:m},(_,i)=>Array.from({length:m},(_,j)=>{let s=0;for(let x=0;x<n;x++)s+=U[x][i]*U[x][j];return s;}));
 const I=Array.from({length:m},(_,i)=>Array.from({length:m},(_,j)=>i===j?1:0));
 for(let c=0;c<m;c++){
  let p=c;for(let r=c+1;r<m;r++)if(Math.abs(A[r][c])>Math.abs(A[p][c]))p=r;
  if(Math.abs(A[p][c])<1e-12)throw new Error('apple tiles: the enlargement cannot be inverted');
  [A[c],A[p]]=[A[p],A[c]];[I[c],I[p]]=[I[p],I[c]];
  const d=A[c][c];for(let j=0;j<m;j++){A[c][j]/=d;I[c][j]/=d;}
  for(let r=0;r<m;r++)if(r!==c&&A[r][c]!==0){const f=A[r][c];for(let j=0;j<m;j++){A[r][j]-=f*A[c][j];I[r][j]-=f*I[c][j];}}
 }
 fitCache=Array.from({length:m},(_,i)=>Array.from({length:n},(_,x)=>{let s=0;for(let j=0;j<m;j++)s+=I[i][j]*U[x][j];return s;}));
 return fitCache;
}
function to28(img:Float64Array):Uint8Array{
 const f=N/FINAL,t55=new Float64Array(FINAL*FINAL*3);
 for(let y=0;y<FINAL;y++)for(let x=0;x<FINAL;x++)for(let c=0;c<3;c++){
  let s=0;for(let j=0;j<f;j++)for(let i=0;i<f;i++)s+=img[((y*f+j)*N+x*f+i)*3+c];t55[(y*FINAL+x)*3+c]=s/(f*f)*255;
 }
 const P=fitMatrix(),m=APPLE_TILE_SOURCE,rows=new Float64Array(m*FINAL*3),out=new Uint8Array(m*m*4);
 // rows first (the panel enlarges rows, then columns, with the same table)
 for(let i=0;i<m;i++)for(let x=0;x<FINAL;x++)for(let c=0;c<3;c++){let s=0;for(let y=0;y<FINAL;y++)s+=P[i][y]*t55[(y*FINAL+x)*3+c];rows[(i*FINAL+x)*3+c]=s;}
 for(let i=0;i<m;i++)for(let j=0;j<m;j++){
  for(let c=0;c<3;c++){let s=0;for(let x=0;x<FINAL;x++)s+=P[j][x]*rows[(i*FINAL+x)*3+c];const v=Math.round(s);out[(i*m+j)*4+c]=v<0?0:v>255?255:v;}
  out[(i*m+j)*4+3]=255;
 }
 return out;
}

let baseCache:{rgb:Float64Array;ok:Float64Array}|null=null;
/**
 * The tile of one added look: 28 x 28 RGBA (alpha 255; the panel adds the corners, the inner line and the fade).
 * `mStdQ13`: Standard's matrix in this firmware (the slot's matrix is relative to it); `hueStdQ10`: Standard's hue sectors
 * (copy 0), needed only for a look with hue sectors of its own.
 */
export function appleAddedTile(look:AppleTileLook,mStdQ13:ArrayLike<number>,hueStdQ10?:ArrayLike<number>):Uint8Array{
 if(look.hueQ10&&!hueStdQ10)throw new Error('apple tiles: a look with hue sectors needs Standard\'s');
 baseCache??=(()=>{const rgb=base();return {rgb,ok:toOk(rgb)};})();
 const {rgb,ok}=baseCache;
 const real=applyLook(look,mStdQ13,hueStdQ10?hueFromQ10(hueStdQ10):null,rgb);
 const F=fields(ok,toOk(real));
 const [k,kl]=gains(ok,F);
 return to28(gamut(model(ok,F,k,kl)));
}
