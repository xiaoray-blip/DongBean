import {measure,type Axis,type Suite} from "./labBench";
import {control} from "./labRoutes";

// Different row counts, Unicode boundaries, ordering, malformed or incomplete
// first answers and bursts of mandatory reviews. Search never sees this set.
function holdout():Suite{
  return {
    lines:[[],["  ","\t","　"],[" 挪　 动 ","挪\t动","挪 动","挪 动 "],
      ["ω9","ω11","ω09","Ω9","é","e\u0301","  🐾  "],
      Array.from({length:73},(_,i)=>" 行\t"+(i%17)+" ")],
    masks:[1,2,3,4,5,6,7,13,15,19,20,22,23,27,31],
    requests:[{finish:["sort","number"]},{prepare:[["trim"],["compact","unique"]]},
      {finish:["invalid"]},{finish:["sort","index"]},{prepare:[["trim","compact","unique"]]},
      {prepare:[["trim","compact","unique"]],finish:["sort","number"]}],
    traces:[Array.from({length:43},(_,i)=>i===13||i===27?1:i===36?-1:0),
      Array.from({length:27},(_,i)=>i<3?1:0)]
  };
}

// Recompute both sides; the verifier accepts no reported score or executable.
export function verify(axis:Axis,value:number){
  const legal=axis==="packAt"?[1,4,16]:axis==="completion"?[1,2]:axis==="cadence"?[4,5,6]:[];
  if(!legal.includes(value))return;
  const before=measure(axis,control[axis],holdout());
  const after=measure(axis,value,holdout());
  return {before,after,admitted:before.failures===0&&after.failures===0&&after.checks>=before.checks&&
    after.cost<before.cost&&(after.maxGap??0)<=6};
}
