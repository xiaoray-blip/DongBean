import {shapes,validateBoard,verifyBoard,type BoardSpec,type Part} from "../../lib/service/adaptive/geometry";

export type Shape=Part["shape"];
export type Operation=
  | {op:"paint";index:number;color:string}
  | {op:"turn"|"mirror"}
  | {op:"attach";index:number;shape:Shape;width:number;height:number;offset:number;color:string}
  | {op:"repeat";count:number;gap:number;rise:number;layout:"row"|"ring"};

// Store base geometry together with the declarative edits so imported recipes
// replay exactly even after the configured model or its recommendations change.
export type Recipe={version:1;spec:BoardSpec;seed:Part[];steps:Operation[]};
export type Composition={recipe:Recipe;parts:Part[]};
export const limit=32;
export const maxFile=32768;
const color=(value:unknown)=>typeof value==="string"&&/^#[A-Fa-f0-9]{6}$/.test(value);
const inRange=(x:number,min:number,max:number)=>Number.isFinite(x)&&x>=min&&x<=max;
function requireValue(valid:unknown,message="请检查布景文件中的部件与参数。"):asserts valid{
  if(!valid)throw Error(message);
}
function fields(value:unknown,keys:string){
  const allowed=keys.split(" ");
  requireValue(value&&typeof value==="object"&&!Array.isArray(value)&&
    Object.keys(value).length===allowed.length&&allowed.every(key=>Object.hasOwn(value,key)));
}
function checkAssembly(parts:Part[]){
  requireValue(parts.length>0&&parts.length<=limit,"布景最多可有 32 个部件。请减少重复次数。");
  const epsilon=1e-6;
  for(const [i,p] of parts.entries()){
    const [x,y,z]=p.position,[w,h,d]=p.size;
    requireValue(color(p.color)&&shapes.includes(p.shape)&&p.position.every(n=>inRange(n,-128,128))&&
      p.size.every(n=>inRange(n,.025,24))&&y-h/2>=-epsilon,"部件超出了可用尺寸或位置。");
    let supported=Math.abs(y-h/2)<epsilon;
    for(const q of parts.slice(0,i)){
      const dx=Math.abs(x-q.position[0])-(w+q.size[0])/2;
      const dz=Math.abs(z-q.position[2])-(d+q.size[2])/2;
      if(dx>=-epsilon||dz>=-epsilon)continue;
      requireValue(Math.abs(y-q.position[1])>=(h+q.size[1])/2-epsilon,"部件重叠了，请换一个支点或调整间距。");
      if(Math.abs(y-h/2-q.position[1]-q.size[1]/2)<epsilon)supported=true;
    }
    requireValue(supported,"部件缺少支撑，请靠近支点。");
  }
}

function repeated(parts:Part[],step:Extract<Operation,{op:"repeat"}>){
  fields(step,"op count gap rise layout");
  const {count,gap,rise,layout}=step;
  requireValue(Number.isInteger(count)&&inRange(count,2,8)&&inRange(gap,.1,3)&&
    inRange(rise,-.6,.8)&&(layout==="row"||layout==="ring"));
  requireValue(count*parts.length<=limit,"布景最多可有 32 个部件。请减少重复次数。");
  function bounds(axis:0|2){
    const low=Math.min(...parts.map(p=>p.position[axis]-p.size[axis]/2));
    const high=Math.max(...parts.map(p=>p.position[axis]+p.size[axis]/2));
    return [(high+low)/2,high-low];
  }
  const [cx,w]=bounds(0),[cz,d]=bounds(2);
  // A circumscribed footprint gives a safe minimum chord length for a ring.
  const radius=(Math.hypot(w,d)+gap)/(2*Math.sin(Math.PI/count));
  const next:Part[]=[];
  for(let i=0;i<count;i++){
    const angle=2*Math.PI*i/count;
    const dx=layout==="row"?(i-(count-1)/2)*(w+gap):radius*Math.cos(angle);
    const dz=layout==="row"?0:radius*Math.sin(angle);
    const k=1+rise*i/(count-1);
    for(const p of parts)next.push({...p,
      position:[dx+p.position[0]-cx,p.position[1]*k,dz+p.position[2]-cz],
      size:[p.size[0],p.size[1]*k,p.size[2]]});
  }
  return next;
}

function run(parts:Part[],step:Operation):Part[]{
  if(step.op==="repeat")return repeated(parts,step);
  if(step.op==="turn"||step.op==="mirror"){
    fields(step,"op");
    return parts.map(p=>{
      const [x,y,z]=p.position,[w,h,d]=p.size;
      return step.op==="turn"?{...p,position:[z,y,-x],size:[d,h,w]}:{...p,position:[-x,y,z]};
    });
  }
  requireValue(step.op==="attach"||step.op==="paint");
  const p=parts[step.index];
  requireValue(Number.isInteger(step.index)&&p&&color(step.color));
  if(step.op==="paint"){
    fields(step,"op index color");
    return parts.map((point,i)=>i===step.index?{...point,color:step.color}:point);
  }
  fields(step,"op index shape width height offset color");
  const {shape,width,height,offset}=step;
  requireValue(shapes.includes(shape)&&inRange(width,.1,6)&&inRange(height,.1,6)&&inRange(offset,-1,1));
  return [...parts,{shape,color:step.color,size:[width,height,width],
    position:[p.position[0]+offset*p.size[0]/2,p.position[1]+(p.size[1]+height)/2,p.position[2]]}];
}

export function compile(recipe:Recipe):Composition{
  fields(recipe,"version spec seed steps");
  requireValue(recipe.version===1&&Array.isArray(recipe.steps)&&recipe.steps.length<=24,"请使用第 1 版布景文件，每次最多编辑 24 步。");
  fields(recipe.spec,recipe.spec?.preset==="custom"?"preset recipe":"preset");
  validateBoard(recipe.spec);
  verifyBoard(recipe.seed,recipe.spec);
  for(const p of recipe.seed)fields(p,"position size shape color");
  let parts=recipe.seed;
  checkAssembly(parts);
  for(const step of recipe.steps){
    requireValue(step);
    parts=run(parts,step);
    checkAssembly(parts);
  }
  return {parts,recipe};
}

export function change(scene:Composition,step:Operation){
  return compile({...scene.recipe,steps:[...scene.recipe.steps,step]});
}

export function parseScene(data:string){
  requireValue(data.length<=maxFile,"布景文件不能超过 32 KB。");
  try{return compile(JSON.parse(data))}
  catch{throw Error("无法核验这份布景。请检查文件格式、尺寸和支撑关系。")}
}
