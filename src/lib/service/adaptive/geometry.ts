import {measuredTrial,type Program,type Recipe,type Sample} from "./assessment";
import { check } from "../protocol";

export const shapes=["box","sphere","cylinder","cone"] as const;
type Shape=typeof shapes[number];
type Vec=[number,number,number];
export type Part={shape:Shape;position:Vec;size:Vec;color:string};
type Preset="house"|"tree"|"rocket"|"bridge"|"tower"|"chair";
export type BoardSpec={preset:Preset|"custom";recipe?:{shapes:Shape[];style:"row"|"ring"|"stack"}};
type Unit=[Shape,number,number,number,number,number,number];
// width, height, depth, x, z, supporting part (-1 for ground).
const structures:Record<Preset,Unit[]>={
  house:[["box",3,2,2.6,0,0,-1],["cone",4.2,1.6,4.2,0,0,0]],
  tree:[["cylinder",0.6,1.7,0.6,0,0,-1],["cone",2.6,3,2.6,0,0,0]],
  rocket:[["cylinder",1,0.6,1,0,0,-1],["cylinder",1.3,2.8,1.3,0,0,0],["cone",1.3,1.25,1.3,0,0,1]],
  tower:[["box",2.8,0.5,2.8,0,0,-1],["box",1.5,3.6,1.5,0,0,0],["box",2,0.55,2,0,0,1],["cone",2.8,1.2,2.8,0,0,2]],
  bridge:[["box",0.7,1.7,1,-2,0,-1],["box",0.7,1.7,1,2,0,-1],["box",5.5,0.4,1.6,0,0,0]],
  chair:[["box",0.25,1.5,0.25,-0.8,-0.8,-1],["box",0.25,1.5,0.25,0.8,-0.8,-1],
    ["box",0.25,1.5,0.25,-0.8,0.8,-1],["box",0.25,1.5,0.25,0.8,0.8,-1],["box",2,0.25,2,0,0,0],["box",2,2,0.25,0,-0.85,4]]
};
const valid=(n:unknown,min:number,max:number):n is number=>typeof n==="number"&&Number.isFinite(n)&&n>=min&&n<=max;
const color=(s:unknown):s is string=>typeof s==="string"&&/^#[a-f0-9]{6}$/i.test(s);
const fail="请检查组件的形状、数量、尺寸和支撑关系。";
export function validateBoard(spec:BoardSpec){
  const config=spec.recipe;
  if(spec.preset!=="custom"){
    check(typeof spec.preset==="string"&&Object.hasOwn(structures,spec.preset)&&config===undefined,fail);
    return;
  }
  check(config&&Object.keys(config).every(k=>k==="shapes"||k==="style")&&
    ["stack","row","ring"].includes(config.style)&&Array.isArray(config.shapes)&&
    config.shapes.length>=2&&config.shapes.length<=8&&config.shapes.every(s=>shapes.includes(s)),fail);
}
function units(spec:BoardSpec):Unit[]{
  validateBoard(spec);
  if(spec.preset!=="custom")return structures[spec.preset];
  const {style,shapes:list}=spec.recipe!;
  return list.map((shape,i)=>{
    const angle=2*Math.PI*i/list.length;
    const x=style==="ring"?2.4*Math.cos(angle):style==="row"?1.5*(i-(list.length-1)/2):0;
    return [shape,1,1,1,x,style==="ring"?2.4*Math.sin(angle):0,style==="stack"?i-1:-1];
  });
}
export function verifyBoard(parts:Part[],spec:BoardSpec){
  const expected=units(spec);
  check(Array.isArray(parts)&&parts.length===expected.length&&parts.length<=32,fail);
  for(const [i,p] of parts.entries()){
    check(p&&p.shape===expected[i][0]&&color(p.color)&&Array.isArray(p.position)&&p.position.length===3&&
      Array.isArray(p.size)&&p.size.length===3&&p.size.every(n=>valid(n,0.05,10)),fail);
    const [x,y,z]=p.position,[w,h,d]=p.size;
    check(valid(x,-8,8)&&valid(y,0,12)&&valid(z,-8,8)&&y-h/2>=-1e-6&&y+h/2<=12.000001,fail);
    const anchor=expected[i][6];
    if(anchor===-1)check(Math.abs(y-h/2)<1e-6,fail);
    else{
      const parent=parts[anchor];
      check(Math.abs(x-parent.position[0])<(w+parent.size[0])/2&&Math.abs(z-parent.position[2])<(d+parent.size[2])/2&&
        Math.abs(y-h/2-parent.position[1]-parent.size[1]/2)<1e-6,fail);
    }
    for(const q of parts.slice(0,i)){
      check(p.position.some((n,j)=>Math.abs(n-q.position[j])>=(p.size[j]+q.size[j])/2-1e-6),fail);
    }
  }
}
type Design={palette:string[]; heights:number[]};
type Layout={scale:number;mirror:boolean;offset:number[]};
function design(input:unknown):Design {
  if(input===undefined)return {palette:["#6C9AD1","#F0AE6C","#72B393","#C9889D"],heights:[1]};
  const p=input as Design;
  check(p&&Object.keys(p).length===2&&Array.isArray(p.palette)&&p.palette.length>=2&&p.palette.length<=8&&p.palette.every(color)&&
    Array.isArray(p.heights)&&p.heights.length>=1&&p.heights.length<=8&&p.heights.every(h=>valid(h,0.8,1.2)),fail);
  return p;
}
function layout(input:unknown):Layout{
  if(input===undefined)return {scale:1,mirror:false,offset:[0]};
  const f=input as Layout;
  check(f&&Object.keys(f).length===3&&valid(f.scale,0.8,1.2)&&typeof f.mirror==="boolean"&&
    Array.isArray(f.offset)&&f.offset.length>=1&&f.offset.length<=8&&f.offset.every(n=>valid(n,-0.12,0.12)),fail);
  return f;
}
export function buildBoard(spec:BoardSpec,program:Program={}):Part[]{
  const list=units(spec);
  const {palette,heights}=design(program.prepare);
  const {scale,offset,mirror}=layout(program.finish);
  const result:Part[]=[];
  for(const [i,[shape,w,h,d,x,z,parent]] of list.entries()){
    const height=h*scale*heights[(spec.preset==="bridge"||spec.preset==="chair"?0:i)%heights.length];
    const base=parent<0?0:result[parent].position[1]+result[parent].size[1]/2;
    // Never perturb the explicitly requested custom topology.
    const dx=spec.preset==="custom"?0:offset[i%offset.length];
    result.push({shape,color:palette[i%palette.length],size:[w*scale,height,d*scale],
      position:[(x+dx)*scale*(mirror?-1:1),base+height/2,z*scale]});
  }
  verifyBoard(result,spec);
  return result;
}

// Test solids in a common, fixed 16 x 12 front/side inspection frame.
// This is a geometry and legibility proxy, not a prediction of aesthetic taste.
function light(rgb:string) {
  function channel(start:number){
    const n=parseInt(rgb.slice(start,start+2),16)/255;
    return n<=0.04045?n/12.92:((n+0.055)/1.055)**2.4;
  }
  return 0.2126*channel(1)+0.7152*channel(3)+0.0722*channel(5);
}

function sceneQuality(parts:Part[]){
  let separation=0,coherence=0,pairs=0;
  const lightness=parts.map(p=>light(p.color));
  for(const [i,p] of parts.entries()){
    // The two bridge supports both touch the deck, even though they are not
    // consecutive in the part array. Use closest surface boxes, including ties.
    const gaps=parts.map(q=>p===q?Infinity:Math.hypot(...p.position.map((n,k)=>
      Math.max(0,Math.abs(n-q.position[k])-(p.size[k]+q.size[k])/2))));
    const nearest=Math.min(...gaps);
    let contrast=0,neighbors=0;
    for(const [j,q] of parts.entries()){
      if(gaps[j]<=nearest+1e-6){
        const ratio=(Math.max(lightness[i],lightness[j])+0.05)/(Math.min(lightness[i],lightness[j])+0.05);
        contrast+=Math.min(1,(ratio-1)/2);
        neighbors++;
      }
      // Matching parallel supports receive credit for consistent materials.
      if(j<i&&p.shape===q.shape&&Math.abs(p.position[1]-q.position[1])<1e-6&&
        p.size.every((length,k)=>Math.abs(length-q.size[k])<1e-6)){
        coherence+=1-Math.abs(lightness[i]-lightness[j]);
        pairs++;
      }
    }
    separation+=contrast/neighbors;
  }
  const span=(axis:number)=>Math.max(...parts.map(p=>p.position[axis]+p.size[axis]/2))-
    Math.min(...parts.map(p=>p.position[axis]-p.size[axis]/2));
  const framing=Math.min(1,Math.max(span(0)/16,span(1)/12,span(2)/16));
  return 60*separation/parts.length+25*framing+15*(pairs?coherence/pairs:1);
}

// Keep the exact score already computed for each fixed public preset.
// No second rendering, custom recipe or user material enters comparison.
const scores=new WeakMap<Sample,Map<Preset,number>>();
export function standard(sample:Sample,preset:BoardSpec["preset"]){
  if(preset==="custom")return;
  const quality=scores.get(sample)?.get(preset);
  if(quality!==undefined)return {quality,expected:structures[preset].length};
}

function measureGeometry(program:Program){
  const cases:BoardSpec[]=[
    ...Object.keys(structures).map(preset=>({preset:preset as Preset})),
    {preset:"custom",recipe:{style:"stack",shapes:Array(8).fill("box")}},
    {preset:"custom",recipe:{style:"ring",shapes:["sphere","cylinder","box"]}},
    {preset:"custom",recipe:{style:"row",shapes:["box","cone","sphere","box","cylinder"]}}
  ];
  let work=0,quality=0;
  const measured=new Map<Preset,number>();
  for(const c of cases){
    const parts=buildBoard(c,program);
    const score=sceneQuality(parts);
    quality+=score;
    if(c.preset!=="custom")measured.set(c.preset,score);
    work+=parts.length;
  }
  const result={checks:cases.length,quality:quality/cases.length,work};
  scores.set(result,measured);
  return result;
}

function compilePresets(program:Program){
  return {kind:"board" as const,presets:new Map((Object.keys(structures) as Preset[]).map(preset=>
    [preset,buildBoard({preset},program)]))};
}

export function makeBoardRecipe(spec:BoardSpec):Recipe<Part[]>{
  validateBoard(spec);
  return {
    key:"solid-v2",
    capability:{revision:"solid-framing-1",steps:[
      {stage:"finish",value:{scale:1.15,mirror:false,offset:[0]}},
      {stage:"finish",value:{scale:1.2,mirror:false,offset:[0]}}
    ]},
    instructions:"为不确定数量的积木设计通用配色与布局程序。prepare 是 {palette:2至8个#RRGGBB颜色组成的数组,heights:1至8个0.8到1.2的高度比例数组}。finish 是 {scale:0.8到1.2的缩放倍数,mirror:是否镜像的布尔值,offset:1至8个-0.12到0.12的水平偏移数组}。数组循环应用，需适合多种形状。保持相接部件易区分、平行支撑颜色协调，充分利用固定观察框。",
    benchmark:measureGeometry,
    trial:measuredTrial(measureGeometry),
    compile:spec.preset==="custom"?undefined:compilePresets,
    execute(program,_packAt,prepared){
      const prior=prepared?.kind==="board"&&prepared.presets.get(spec.preset);
      if(!prior)return buildBoard(spec,program);
      const parts=structuredClone(prior);
      verifyBoard(parts,spec);
      return parts;
    }
  };
}
