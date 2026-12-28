import {infer,referencePressure,referenceUnits} from "../lab/methods";
import type {Release} from "./admission";
import type {Goal} from "./filter";

const side=17;
type Compact=Readonly<{engine:"RE2";nodes:readonly number[]}>;
type Grid=readonly number[];
const validated=new WeakMap<Compact,Grid>();

// Q8 already compares every input in the serving domain. Keep the exact
// outputs privately, without ever serializing a cache or its authority.
export function admitPressure(values:number[]){
  if(!values.length||values.length%4||values.length>=referenceUnits*4)return;
  const grid:number[]=[];
  for(let x=0;x<side;x++)for(let y=0;y<side;y++){
    const value=infer(values,x,y);
    if(!Number.isSafeInteger(value)||value!==referencePressure(x,y))return;
    grid.push(value);
  }
  const method=Object.freeze({engine:"RE2" as const,nodes:Object.freeze(values)});
  validated.set(method,Object.freeze(grid));
  return method;
}

export type PressurePreference=Readonly<{
  version:number;mode:"conditional"|"compact";checked:number;passes:number;
  units:number;referenceUnits:number;denseReads:number;compactReads:number;preparedReads:number;
}>;
type Plan={goal:Goal;grid:Grid;proof:PressurePreference;claimed:boolean};
const plans=new WeakMap<Release,Plan>();

// Use the same implementation for the isolated challenge and the live
// consumer. No cache is primed with simulated traffic. A serving cell always
// gets an independent compact evaluation before its first reuse.
function scorer(nodes:readonly number[],grid:Grid){
  const seen=new Uint8Array(grid.length);
  return (x:number,y:number)=>{
    const cell=x*side+y;
    const prior=seen[cell]===1,prepared=grid[cell];
    if(prior)return {output:prepared,reused:true,reads:2};
    const output=infer(nodes,x,y);
    if(output!==prepared)return;
    seen[cell]=1;
    return {output,reused:false,reads:nodes.length+2};
  };
}

// X3 → X12 → X19. Two disjoint challenges cover all 289 cells. Compare
// identical cold and repeated requests. Count coefficient, occupancy and
// table reads, not milliseconds. A tie keeps the compact implementation.
export function competePressure(release:Release,goal:Goal,live:()=>boolean){
  const {method,version}=release;
  if(method.engine!=="RE2"||!Number.isSafeInteger(version)||version<1||!Object.isFrozen(release))return;
  const grid=validated.get(method);
  if(!grid)return;
  validated.delete(method);
  const nodes=method.nodes,units=nodes.length/4;
  let passes=0,checked=0,denseReads=0,compactReads=0,preparedReads=0;
  for(let half=0;half<2;half++){
    if(!live())return;
    const estimate=scorer(nodes,grid);
    let dense=0,direct=0,prepared=0;
    for(let i=half;i<grid.length;i+=2){
      const x=Math.floor(i/side),y=i%side;
      for(let run=0;run<2;run++){
        const base=referencePressure(x,y);
        const result=estimate(x,y);
        if(!result||result.reused!==(run===1)||base!==infer(nodes,x,y)||result.output!==base)return;
        dense+=4*referenceUnits;
        direct+=nodes.length;
        prepared+=result.reads;
      }
      checked++;
    }
    if(prepared<direct&&direct<dense)passes++;
    denseReads+=dense;compactReads+=direct;preparedReads+=prepared;
  }
  if(!live())return;
  const proof=Object.freeze({version,mode:passes===2?"conditional" as const:"compact" as const,
    checked,passes,units,referenceUnits,denseReads,compactReads,preparedReads});
  plans.set(release,{goal,grid,proof,claimed:false});
  return proof;
}

export function pressurePreference(release:Release){return plans.get(release)?.proof}
export function discardPressure(release:Release){plans.delete(release)}

// A release is transferred once by claimStudy to the exact owning task,
// goal and consent window. A copy, a reused release or different scene has
// no right to the table, even when the numerical version happens to match.
export function claimPressure(release:Release,goal:Goal){
  const plan=plans.get(release),method=release.method;
  if(!plan||plan.goal!==goal||plan.claimed||method.engine!=="RE2")return;
  plan.claimed=true;
  const nodes=method.nodes;
  const estimate=plan.proof.mode==="conditional"?scorer(nodes,plan.grid):
    (x:number,y:number)=>{
      const output=infer(nodes,x,y);
      if(output===plan.grid[x*side+y])return {output,reused:false};
    };
  const current=()=>plans.get(release)===plan;
  return {current,estimate:(x:number,y:number)=>{
    if(!current()||!Number.isInteger(x)||x<0||x>=side||!Number.isInteger(y)||y<0||y>=side)return;
    return estimate(x,y);
  }};
}
